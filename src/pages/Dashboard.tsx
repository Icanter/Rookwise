import { Chess } from "chess.js";
import { useEffect, useMemo, useState } from "react";
import { Board } from "../features/chess/Board";
import { parseUci } from "../features/chess/rules";
import { buildMemory, type Memory } from "../features/statistics/memory";
import { dailyPuzzle, loadPuzzles, loadState, type Puzzle, type PuzzleState } from "../features/puzzles/puzzles";
import { api, type Account, type GameRow } from "../services/tauri";
import { useNav } from "../stores/nav";
import { usePrefs } from "../stores/prefs";
import { Card, Empty, LineChart, useToast } from "../components/ui";
import { boardAllowed, BOARD_LIMIT_NOTE } from "../features/online/model";
import { fmtDate } from "../utils/misc";

export default function Dashboard() {
  const go = useNav((s) => s.go);
  const prefs = usePrefs();
  const toast = useToast();
  const [speed, setSpeed] = useState("blitz");
  const [token, setToken] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [rows, setRows] = useState<GameRow[]>([]);
  const [accts, setAccts] = useState<Account[]>([]);
  const [pz, setPz] = useState<Puzzle | null>(null);
  const [ps, setPs] = useState<PuzzleState | null>(null);
  const [mem, setMem] = useState<Memory | null>(null);
  useEffect(() => {
    api.listGames({ with_analysis: true, limit: 400 }).then((r) => { setRows(r); setMem(buildMemory(r.filter((x) => x.analysis_json))); });
    api.accounts().then(setAccts);
    api.lichessTokenPresent().then(setToken).catch(() => setToken(false));
    loadPuzzles().then((l) => setPz(dailyPuzzle(l)));
    loadState().then(setPs);
  }, []);
  const dailyFen = useMemo(() => { if (!pz) return null; const c = new Chess(pz.fen); c.move(parseUci(pz.moves[0])); return { fen: c.fen(), orient: c.turn() }; }, [pz]);
  const series = useMemo(() => {
    const mine = rows.filter((r) => r.user_color && (r.user_color === "white" ? r.white_elo : r.black_elo));
    const by = new Map<string, GameRow[]>();
    mine.forEach((r) => by.set(r.time_class, [...(by.get(r.time_class) ?? []), r]));
    const top = [...by.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    return top ? { tc: top[0], data: top[1].sort((a, b) => a.played_at - b.played_at).slice(-80).map((r) => ({ x: r.played_at, y: (r.user_color === "white" ? r.white_elo : r.black_elo)! })) } : null;
  }, [rows]);
  const quick = (base: number, inc: number) => go("play", { autostart: true, mode: "engine", human: "w", levelId: prefs.engineLevel, base, inc });
  const random = () => {
    const tcs = [[3, 2], [5, 0], [10, 0], [15, 10]] as const; const [b, i] = tcs[Math.floor(Math.random() * tcs.length)];
    go("play", { autostart: true, mode: "engine", human: Math.random() < 0.5 ? "w" : "b", levelId: prefs.engineLevel, base: b, inc: i });
  };
  const next = mem?.recs[0];

  const SPEEDS = [["bullet", "Bullet", [1, 0]], ["blitz", "Blitz", [5, 3]], ["rapid", "Rapid", [10, 0]], ["classical", "Classical", [30, 0]]] as const;
  const mineElo = (r: GameRow) => (r.user_color === "white" ? r.white_elo : r.black_elo);
  const rating = useMemo(() => {
    const m = rows.filter((r) => r.user_color && mineElo(r) && r.time_class === speed).sort((a, b) => a.played_at - b.played_at);
    return m.length ? { now: mineElo(m[m.length - 1])!, peak: Math.max(...m.map((r) => mineElo(r)!)), n: m.length } : null;
  }, [rows, speed]);
  const recent = useMemo(() => {
    const sorted = [...rows].sort((a, b) => b.played_at - a.played_at);
    return sorted.slice(0, 6).map((r) => {
      const me = r.user_color;
      const out: "Win" | "Loss" | "Draw" | null = !me ? null : r.result === "1/2-1/2" ? "Draw" : r.result === "1-0" || r.result === "0-1" ? ((r.result === "1-0") === (me === "white") ? "Win" : "Loss") : null;
      const later = sorted.filter((x) => x.time_class === r.time_class && x.played_at > r.played_at && x.user_color && mineElo(x)).pop();
      const e = mineElo(r);
      const delta = me && e && later ? mineElo(later)! - e : null;
      return { r, out, delta, opp: me === "black" ? r.white : r.black };
    });
  }, [rows]);
  const acct = accts.find((a) => a.platform === "lichess") ?? accts[0];
  const disconnect = async () => {
    if (!confirm) { setConfirm(true); setTimeout(() => setConfirm(false), 4000); return; }
    try { if (acct!.platform === "lichess") await api.lichessLogout(); else await api.unlinkAccount(acct!.platform); setAccts(await api.accounts()); setToken(false); toast.show("Disconnected"); } catch (e) { toast.show(String(e), "err"); }
    setConfirm(false);
  };
  const outCls = { Win: "text-good", Loss: "text-bad", Draw: "text-muted" } as const;
  const Icon = ({ d }: { d: string }) => <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="text-muted"><path d={d} /></svg>;

  return (
    <div className="h-full overflow-auto p-5">
      <div className="max-w-5xl mx-auto grid gap-4">
        <Card title="Quick play">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <button className="tile" onClick={() => quick(5, 3)}><span className="text-2xl font-semibold">5+3</span><span className="muted text-xs">Blitz</span></button>
            <button className="tile" onClick={() => quick(10, 0)}><span className="text-2xl font-semibold">10+0</span><span className="muted text-xs">Rapid</span></button>
            <button className="tile" onClick={() => go("online", { tc: [10, 0] })}><Icon d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-6 1-9z" /><span className="muted text-xs">Casual</span></button>
            <button className="tile" onClick={random}><Icon d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3" /><span className="muted text-xs">Random</span></button>
          </div>
        </Card>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card title="Online play" className="md:col-span-2">
            <div role="radiogroup" aria-label="Time control" className="flex flex-wrap gap-2">
              {SPEEDS.map(([id, label]) => <button key={id} role="radio" aria-checked={speed === id} className={`chip ${speed === id ? "chip-on" : ""}`} onClick={() => setSpeed(id)}>
                <span aria-hidden="true" className={`w-3 h-3 rounded-full border ${speed === id ? "border-[#14201e] bg-[#14201e]" : "border-muted"}`} />{label}</button>)}
            </div>
            <div className="flex items-center justify-between gap-3 mt-4 flex-wrap">
              <div className="muted text-[13px] tabular-nums">{rating ? <>{SPEEDS.find((x) => x[0] === speed)![1]} rating <b className="text-fg">{rating.now}</b> · peak {rating.peak} · {rating.n} games</> : "No rated games in this time control yet. Sync an account in Settings."}</div>
              <button className="btn btn-primary" onClick={() => { const tc = SPEEDS.find((x) => x[0] === speed)![2]; if (!boardAllowed(tc[0], tc[1])) { toast.show(BOARD_LIMIT_NOTE, "err"); return; } go("online", { tc }); }}>Find game</button>
            </div>
          </Card>
          <Card title="Player">
            {acct ? <>
              <div className="flex items-center gap-3">
                <div aria-hidden="true" className="w-10 h-10 rounded-md bg-raised border border-line grid place-items-center text-lg font-semibold uppercase">{acct.username[0]}</div>
                <div className="min-w-0"><div className="font-medium truncate">{acct.username}</div>
                  <div className="text-xs flex items-center gap-1.5"><span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${acct.platform === "chesscom" || token ? "bg-good" : "bg-muted"}`} /><span className={acct.platform === "chesscom" || token ? "text-good" : "muted"}>{acct.platform === "chesscom" ? "Linked · Chess.com" : token ? "Connected · Lichess" : "Linked (no sign-in)"}</span></div></div>
              </div>
              <button className="btn w-full mt-4" onClick={() => void disconnect()}>{confirm ? "Click again to confirm" : "Disconnect"}</button>
            </> : <>
              <p className="help mb-3">No account connected.</p>
              <button className="btn w-full" onClick={() => go("settings")}>Connect account</button>
            </>}
          </Card>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card title={series ? `Rating progress (${series.tc})` : "Rating progress"} className="md:col-span-2">{series ? <LineChart data={series.data} height={130} /> : <Empty>Sync an account to see your rating history.</Empty>}</Card>
          <Card title="Recent games" right={<button className="muted text-xs hover:text-fg" onClick={() => go("history")}>View all</button>}>
            {recent.length ? <div className="grid gap-0.5">{recent.map(({ r, out, delta, opp }) => (
              <button key={r.id} title={`vs ${opp}`} className="grid grid-cols-[3rem_2.5rem_1fr_auto] items-center gap-2 py-1.5 rounded hover:bg-raised text-left text-[13px] tabular-nums" onClick={() => go("analysis", { gameId: r.id })}>
                <span className={out ? outCls[out] : "muted"}>{out ?? "—"}</span><span className="muted">{r.result === "1/2-1/2" ? "½-½" : r.result}</span>
                <span className="truncate muted">{opp}</span>
                <span className={delta == null ? "muted" : delta > 0 ? "text-good" : delta < 0 ? "text-bad" : "muted"}>{delta == null ? "" : delta > 0 ? `+${delta}` : delta}</span>
              </button>))}</div> : <Empty>No games yet.</Empty>}
          </Card>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card title="Daily puzzle" right={ps && <span className="muted text-xs tabular-nums">rating {ps.rating}</span>}>
            {dailyFen ? <div className="flex gap-3 items-center"><div className="w-24 shrink-0"><Board fen={dailyFen.fen} orientation={dailyFen.orient} movable={null} /></div><div className="grid gap-2"><span className="text-[13px] muted">{dailyFen.orient === "w" ? "White" : "Black"} to move</span><button className="btn" onClick={() => go("puzzles", { mode: "daily" })}>Solve</button></div></div> : <p className="help">Puzzle pack missing. See README.</p>}
          </Card>
          <Card title="Training">
            {next ? <><div className="font-medium">{next.title}</div><p className="help my-1.5">{next.detail}</p><button className="btn" onClick={() => go(next.page, next.params)}>Continue</button></> :
              <><p className="help mb-3">Endgames, drills and your personal plan.</p><button className="btn" onClick={() => go("training")}>Open training</button></>}
          </Card>
          <Card title="Chess Memory">
            {mem && mem.recs.length ? mem.recs.slice(0, 2).map((r, i) => <div key={i} className="py-1 first:pt-0"><div className="font-medium text-[13px]">{r.title}</div><div className="help">{r.detail}</div></div>) : <p className="help">Analyse 3 or more games in History to unlock recommendations.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
