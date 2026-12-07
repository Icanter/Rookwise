import { useEffect, useRef, useState } from "react";
import { reviewPgn } from "../features/analysis/review";
import { api, errText, type Account, type GameRow } from "../services/tauri";
import { useNav } from "../stores/nav";
import { Card, Empty, useToast } from "../components/ui";
import { copy, fmtDate } from "../utils/misc";

const outcome = (r: GameRow) => (r.result === "1/2-1/2" ? "Draw" : !r.user_color ? r.result : (r.user_color === "white") === (r.result === "1-0") ? "Win" : "Loss");

export default function History() {
  const go = useNav((s) => s.go);
  const toast = useToast();
  const [rows, setRows] = useState<GameRow[]>([]);
  const [f, setF] = useState({ q: "", source: "", time_class: "", outcome: "" });
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [paste, setPaste] = useState("");
  const [accts, setAccts] = useState<Account[]>([]);
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  const stop = useRef(false);

  const load = () => api.listGames({ ...f, limit: 1000 }).then(setRows).catch((e) => toast.show(errText(e), "err"));
  useEffect(() => { load(); }, [f]);
  useEffect(() => { api.accounts().then(setAccts); }, []);

  const importText = async (text: string) => {
    try {
      const me = accts.map((a) => a.username)[0];
      const r = await api.importPgn(text, me);
      toast.show(`${r.added} imported, ${r.duplicates} duplicates skipped (${r.games} games found)`);
      setPaste(""); load();
    } catch (e) { toast.show(errText(e), "err"); }
  };
  const batch = async (targets: GameRow[]) => {
    stop.current = false;
    const todo = targets.filter((r) => !r.has_analysis);
    if (!todo.length) return toast.show("Everything selected is already analysed");
    const full = await api.listGames({ with_pgn: true, limit: 50000 });
    const byId = new Map(full.map((r) => [r.id, r]));
    setProg({ done: 0, total: todo.length });
    let n = 0;
    for (const t of todo) {
      if (stop.current) break;
      const pgn = byId.get(t.id)?.pgn;
      if (pgn) try { const rv = await reviewPgn(pgn, { depth: 12, signal: { get cancelled() { return stop.current; } } as any }); await api.saveAnalysis(t.id, JSON.stringify(rv), rv.accWhite, rv.accBlack); } catch (e) { if (errText(e) === "cancelled") break; }
      setProg({ done: ++n, total: todo.length });
    }
    setProg(null); load(); toast.show(`Analysed ${n} game${n === 1 ? "" : "s"}`);
  };
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="h-full overflow-auto p-5">
      <div className="max-w-6xl mx-auto grid gap-4">
        <div className="flex items-center justify-between"><h1 className="h1">Game History</h1><span className="muted">{rows.length} games shown</span></div>
        <Card>
          <div className="grid grid-cols-5 gap-2">
            <input className="input col-span-2" placeholder="Search player, opening, ECO" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Search" />
            <select className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} aria-label="Source"><option value="">All sources</option><option value="local">Played here</option><option value="lichess">Lichess</option><option value="chesscom">Chess.com</option><option value="pgn">Imported PGN</option></select>
            <select className="input" value={f.time_class} onChange={(e) => setF({ ...f, time_class: e.target.value })} aria-label="Time control"><option value="">Any time control</option>{["bullet", "blitz", "rapid", "classical", "daily"].map((t) => <option key={t}>{t}</option>)}</select>
            <select className="input" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })} aria-label="Outcome"><option value="">Any result</option><option value="win">Wins</option><option value="loss">Losses</option><option value="draw">Draws</option></select>
          </div>
        </Card>
        <Card title="Import and analyse">
          <div className="flex gap-2 items-start">
            <textarea className="input h-16 font-mono text-xs flex-1" placeholder="Paste one or many games in PGN format" value={paste} onChange={(e) => setPaste(e.target.value)} />
            <div className="grid gap-1.5">
              <button className="btn" disabled={!paste.trim()} onClick={() => importText(paste)}>Import pasted</button>
              <label className="btn cursor-pointer">Import file<input type="file" accept=".pgn,.txt" multiple className="hidden" onChange={async (e) => { for (const file of Array.from(e.target.files ?? [])) await importText(await file.text()); e.target.value = ""; }} /></label>
            </div>
            <div className="grid gap-1.5 w-52">
              {prog ? <><div className="h-2 bg-raised rounded overflow-hidden"><div className="h-full bg-accent" style={{ width: `${(prog.done / prog.total) * 100}%` }} /></div><button className="btn" onClick={() => { stop.current = true; }}>Cancel ({prog.done}/{prog.total})</button></> :
                <><button className="btn btn-primary" onClick={() => batch(rows.filter((r) => sel.has(r.id)))} disabled={!sel.size}>Analyse selected</button><button className="btn" onClick={() => batch(rows)}>Analyse all shown</button></>}
            </div>
          </div>
        </Card>
        <Card className="overflow-hidden">
          {!rows.length ? <Empty>No games yet. Play one, import a PGN, or link Chess.com / Lichess in Settings.</Empty> :
            <table className="w-full text-[13px]"><thead className="muted text-left"><tr><th className="w-8" /><th>Date</th><th>White</th><th>Black</th><th>Result</th><th>Opening</th><th>Acc.</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id} className="border-t border-line hover:bg-raised/60">
                  <td><input type="checkbox" aria-label={`Select game ${r.id}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td className="py-1.5">{fmtDate(r.played_at)}</td>
                  <td>{r.white}{r.white_elo ? <span className="muted"> ({r.white_elo})</span> : ""}</td>
                  <td>{r.black}{r.black_elo ? <span className="muted"> ({r.black_elo})</span> : ""}</td>
                  <td className={outcome(r) === "Win" ? "text-good" : outcome(r) === "Loss" ? "text-bad" : ""}>{outcome(r)} <span className="muted">{r.source}</span></td>
                  <td className="truncate max-w-[220px]">{r.opening || r.eco}</td>
                  <td>{r.has_analysis ? ((r.user_color === "black" ? r.acc_black : r.acc_white) ?? r.acc_white ?? 0).toFixed(0) + "%" : <span className="muted">-</span>}</td>
                  <td className="text-right whitespace-nowrap">
                    <button className="btn px-2 py-0.5" onClick={() => go("analysis", { gameId: r.id })}>{r.has_analysis ? "Open" : "Analyse"}</button>{" "}
                    <button className="btn px-2 py-0.5" onClick={async () => { const x = (await api.listGames({ with_pgn: true, q: "", limit: 50000 })).find((g) => g.id === r.id); if (x?.pgn) { copy(x.pgn); toast.show("PGN copied"); } }}>PGN</button>{" "}
                    <button className="btn px-2 py-0.5" aria-label="Delete game" onClick={async () => { await api.deleteGame(r.id); load(); }}>×</button></td>
                </tr>))}</tbody></table>}
        </Card>
      </div>
    </div>
  );
}
