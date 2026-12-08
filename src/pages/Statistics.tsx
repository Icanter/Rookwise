import { useEffect, useMemo, useState } from "react";
import { api, errText, type Account, type GameRow } from "../services/tauri";
import { Card, Empty, LineChart, Stat, useToast } from "../components/ui";
import { downloadText } from "../utils/misc";

const won = (r: GameRow) => (r.user_color === "white" ? r.result === "1-0" : r.result === "0-1");
const lost = (r: GameRow) => (r.user_color === "white" ? r.result === "0-1" : r.result === "1-0");
const userElo = (r: GameRow) => (r.user_color === "white" ? r.white_elo : r.black_elo);

export default function Statistics() {
  const toast = useToast();
  const [rows, setRows] = useState<GameRow[]>([]);
  const [accts, setAccts] = useState<Account[]>([]);
  const [remote, setRemote] = useState<Record<string, any>>({});
  const [tc, setTc] = useState("blitz");
  const [src, setSrc] = useState("");

  useEffect(() => { api.listGames({ limit: 50000 }).then((r) => setRows(r.filter((x) => x.user_color))); api.accounts().then(setAccts); }, []);
  const loadRemote = async () => {
    const out: Record<string, any> = {};
    for (const a of accts) { try { out[a.platform] = a.platform === "lichess" ? await api.lichessProfile(a.username) : await api.chesscomProfile(a.username); } catch (e) { toast.show(`${a.platform}: ${errText(e)}`, "err"); } }
    setRemote(out);
  };

  const s = useMemo(() => {
    const w = rows.filter(won).length, l = rows.filter(lost).length;
    const byTc = new Map<string, { n: number; w: number }>();
    const op = new Map<string, { n: number; w: number; d: number }>();
    for (const r of rows) {
      const t = byTc.get(r.time_class || "other") ?? { n: 0, w: 0 }; t.n++; if (won(r)) t.w++; else if (r.result === "1/2-1/2") t.w += 0.5; byTc.set(r.time_class || "other", t);
      if (r.opening) { const o = op.get(r.opening) ?? { n: 0, w: 0, d: 0 }; o.n++; if (won(r)) o.w++; if (r.result === "1/2-1/2") o.d++; op.set(r.opening, o); }
    }
    const acc = rows.filter((r) => r.has_analysis).map((r) => (r.user_color === "white" ? r.acc_white : r.acc_black) ?? 0);
    return { w, l, d: rows.length - w - l, byTc: [...byTc.entries()].filter(([, v]) => v.n >= 3).sort((a, b) => b[1].w / b[1].n - a[1].w / a[1].n), op: [...op.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8), acc: acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : null };
  }, [rows]);
  const series = rows.filter((r) => (!src || r.source === src) && r.time_class === tc && userElo(r)).sort((a, b) => a.played_at - b.played_at).map((r) => ({ x: r.played_at, y: userElo(r)! }));
  const exportCsv = () => downloadText("rookwise-games.csv", ["date,source,white,black,result,time_class,opening,white_elo,black_elo", ...rows.map((r) => [new Date(r.played_at * 1000).toISOString().slice(0, 10), r.source, r.white, r.black, r.result, r.time_class, `"${r.opening.replace(/"/g, "'")}"`, r.white_elo ?? "", r.black_elo ?? ""].join(","))].join("\n"));

  const cc = remote.chesscom?.stats, li = remote.lichess?.perfs;
  const rating = (k: string) => ({ chesscom: cc?.[`chess_${k}`]?.last?.rating, lichess: li?.[k]?.rating });
  return (
    <div className="h-full overflow-auto p-5">
      <div className="max-w-6xl mx-auto grid gap-4">
        <div className="flex items-center justify-between"><h1 className="h1">Statistics</h1><button className="btn" onClick={exportCsv} disabled={!rows.length}>Export CSV</button></div>
        {!rows.length ? <Card><Empty>No games with a linked username yet. Link accounts in Settings and sync, or play games here.</Empty></Card> : <>
          <Card><div className="grid grid-cols-5 gap-4"><Stat label="Games" value={rows.length} /><Stat label="Wins" value={s.w} /><Stat label="Draws" value={s.d} /><Stat label="Losses" value={s.l} /><Stat label="Win rate" value={`${((s.w / rows.length) * 100).toFixed(0)}%`} sub={s.acc != null ? `accuracy ${s.acc.toFixed(0)}%` : undefined} /></div></Card>
          <div className="grid grid-cols-2 gap-4">
            <Card title="Rating history" right={<span className="flex gap-1"><select aria-label="Time control" className="input w-auto py-0.5" value={tc} onChange={(e) => setTc(e.target.value)}>{["bullet", "blitz", "rapid", "classical", "daily"].map((t) => <option key={t}>{t}</option>)}</select><select aria-label="Source" className="input w-auto py-0.5" value={src} onChange={(e) => setSrc(e.target.value)}><option value="">All</option><option value="lichess">Lichess</option><option value="chesscom">Chess.com</option></select></span>}><LineChart data={series} /></Card>
            <Card title="Score by time control">{s.byTc.length ? s.byTc.map(([k, v], i) => <div key={k} className="flex items-center gap-3 py-1"><span className="w-20">{k}</span><div className="flex-1 h-2 bg-raised rounded"><div className="h-full bg-accent rounded" style={{ width: `${(v.w / v.n) * 100}%` }} /></div><span className="tabular-nums w-24 text-right">{((v.w / v.n) * 100).toFixed(0)}% · {v.n}</span>{i === 0 && <span className="text-good text-xs">best</span>}{i === s.byTc.length - 1 && s.byTc.length > 1 && <span className="text-bad text-xs">weakest</span>}</div>) : <span className="muted">Needs 3+ games per time control.</span>}</Card>
          </div>
          <Card title="Favourite openings"><table className="w-full text-[13px]"><tbody>{s.op.map(([k, v]) => <tr key={k} className="border-t border-line first:border-0"><td className="py-1.5">{k}</td><td className="muted text-right">{v.n} {v.n === 1 ? "game" : "games"}</td><td className="text-right w-32">{v.w}W {v.d}D {v.n - v.w - v.d}L</td></tr>)}</tbody></table></Card>
        </>}
        <Card title="Platform ratings" right={<button className="btn" onClick={loadRemote} disabled={!accts.length}>Load from linked accounts</button>}>
          {!accts.length ? <span className="muted">Link Chess.com or Lichess in Settings to compare ratings.</span> : !Object.keys(remote).length ? <span className="muted">Press the button to fetch current ratings (uses the network).</span> :
            <table className="w-full"><thead className="muted text-left"><tr><th>Rating</th><th>Chess.com</th><th>Lichess</th></tr></thead><tbody>
              {["bullet", "blitz", "rapid"].map((k) => <tr key={k} className="border-t border-line"><td className="py-1.5">{k}</td><td>{rating(k).chesscom ?? "-"}</td><td>{rating(k).lichess ?? "-"}</td></tr>)}
              <tr className="border-t border-line"><td className="py-1.5">puzzles</td><td>{cc?.tactics?.highest?.rating ?? "-"}</td><td>{li?.puzzle?.rating ?? "-"}</td></tr></tbody></table>}
        </Card>
      </div>
    </div>
  );
}
