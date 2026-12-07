import { Chess } from "chess.js";
import { useEffect, useMemo, useState } from "react";
import { Board } from "../features/chess/Board";
import { parseUci } from "../features/chess/rules";
import { buildMemory, type Memory } from "../features/statistics/memory";
import { dailyPuzzle, loadPuzzles, loadState, type Puzzle, type PuzzleState } from "../features/puzzles/puzzles";
import { api, type Account, type GameRow } from "../services/tauri";
import { useNav } from "../stores/nav";
import { usePrefs } from "../stores/prefs";
import { Card, Empty, LineChart } from "../components/ui";
import { fmtAgo, fmtDate } from "../utils/misc";

export default function Dashboard() {
  const go = useNav((s) => s.go);
  const prefs = usePrefs();
  const [rows, setRows] = useState<GameRow[]>([]);
  const [accts, setAccts] = useState<Account[]>([]);
  const [pz, setPz] = useState<Puzzle | null>(null);
  const [ps, setPs] = useState<PuzzleState | null>(null);
  const [mem, setMem] = useState<Memory | null>(null);
  useEffect(() => {
    api.listGames({ with_analysis: true, limit: 400 }).then((r) => { setRows(r); setMem(buildMemory(r.filter((x) => x.analysis_json))); });
    api.accounts().then(setAccts);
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
  const next = mem?.recs[0];

  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-6xl mx-auto grid gap-4">
        <div><h1 className="h1">ROOKWISE</h1><p className="muted">Think smarter. Play better.</p></div>
        <div className="grid grid-cols-3 gap-4">
          <Card title="Quick play">
            <div className="grid grid-cols-3 gap-2">{([[3, 2], [5, 0], [10, 0]] as const).map(([b, i]) => <button key={b} className="btn btn-primary py-3" onClick={() => quick(b, i)}>{b}+{i}</button>)}</div>
            <div className="grid grid-cols-2 gap-2 mt-2"><button className="btn" onClick={() => go("play", { mode: "engine" })}>Play against AI</button><button className="btn" onClick={() => go("play", { mode: "local" })}>Two players</button></div>
          </Card>
          <Card title="Daily puzzle" right={ps && <span className="muted text-xs">your rating {ps.rating}</span>}>
            {dailyFen ? <div className="flex gap-3 items-center"><div className="w-32 shrink-0"><Board fen={dailyFen.fen} orientation={dailyFen.orient} movable={null} /></div><div className="grid gap-2"><span className="text-[13px]">{dailyFen.orient === "w" ? "White" : "Black"} to move · {pz!.rating}</span><button className="btn btn-primary" onClick={() => go("puzzles", { mode: "daily" })}>Solve</button></div></div> : <Empty>Puzzle pack missing. See README.</Empty>}
          </Card>
          <Card title="Continue training">
            {next ? <><div className="font-medium">{next.title}</div><p className="muted text-[13px] my-1.5">{next.detail}</p><button className="btn btn-primary" onClick={() => go(next.page, next.params)}>Continue</button></> :
              <><p className="muted text-[13px] mb-2">Practise endgames, or analyse a few games to get personal recommendations.</p><button className="btn btn-primary" onClick={() => go("training")}>Open training</button></>}
          </Card>
        </div>
        <div className="grid grid-cols-3 gap-4">
          <Card title="Recent games" right={<button className="btn btn-ghost px-2 py-0.5" onClick={() => go("history")}>All</button>} className="col-span-2">
            {rows.length ? rows.slice(0, 6).map((r) => <button key={r.id} className="w-full flex justify-between gap-3 py-1.5 border-t border-line first:border-0 hover:bg-raised/60 text-left" onClick={() => go("analysis", { gameId: r.id })}><span className="truncate">{r.white} - {r.black}</span><span className="muted shrink-0">{r.result} · {fmtDate(r.played_at)}</span></button>) : <Empty>No games yet. Play one or link an account in Settings.</Empty>}
          </Card>
          <Card title="Accounts">
            {accts.length ? accts.map((a) => <div key={a.platform} className="flex justify-between py-1"><span>{a.platform === "lichess" ? "Lichess" : "Chess.com"}: {a.username}</span><span className="muted">{fmtAgo(a.last_sync)}</span></div>) : <><p className="muted text-[13px] mb-2">No accounts linked.</p><button className="btn" onClick={() => go("settings")}>Link accounts</button></>}
          </Card>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Card title={series ? `Rating progress (${series.tc})` : "Rating progress"}>{series ? <LineChart data={series.data} /> : <Empty>Sync an account to see your rating history.</Empty>}</Card>
          <Card title="Chess Memory">
            {mem && mem.recs.length ? mem.recs.slice(0, 3).map((r, i) => <div key={i} className="py-1.5 border-t border-line first:border-0"><div className="font-medium">{r.title}</div><div className="muted text-[13px]">{r.detail}</div></div>) : <Empty>Analyse 3 or more of your games in Game History to unlock recommendations.</Empty>}
          </Card>
        </div>
      </div>
    </div>
  );
}
