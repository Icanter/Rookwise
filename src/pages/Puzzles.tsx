import { Chess } from "chess.js";
import { useEffect, useRef, useState } from "react";
import { Board } from "../features/chess/Board";
import { parseUci } from "../features/chess/rules";
import { THEMES, applyResult, dailyPuzzle, loadPuzzles, loadState, pick, saveState, type Puzzle, type PuzzleState } from "../features/puzzles/puzzles";
import { useNav } from "../stores/nav";
import { usePrefs } from "../stores/prefs";
import { BoardBox, Card, Empty, Stat, Tabs, useToast } from "../components/ui";
import { fmtClock } from "../utils/misc";
import { sound } from "../utils/sound";

type Mode = "rated" | "daily" | "rush" | "survival" | "saved";

export default function Puzzles() {
  const prefs = usePrefs();
  const toast = useToast();
  const startTheme = useNav((s) => s.params?.theme) as string | undefined;
  const [all, setAll] = useState<Puzzle[] | null>(null);
  const [st, setSt] = useState<PuzzleState | null>(null);
  const startMode = useNav((s) => s.params?.mode) as Mode | undefined;
  const [mode, setMode] = useState<Mode>(startMode ?? "rated");
  const [theme, setTheme] = useState(startTheme && THEMES.includes(startTheme) ? startTheme : "any");
  const [pz, setPz] = useState<Puzzle | null>(null);
  const [fen, setFen] = useState("");
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"play" | "solved" | "failed">("play");
  const [hint, setHint] = useState<string | null>(null);
  const [last, setLast] = useState<{ from: string; to: string } | null>(null);
  const [run, setRun] = useState({ score: 0, strikes: 0, left: 180000, on: false });
  const chess = useRef(new Chess());
  const failedOnce = useRef(false);

  useEffect(() => { Promise.all([loadPuzzles(), loadState()]).then(([a, s]) => { setAll(a); setSt(s); }); }, []);

  const start = (p: Puzzle | null) => {
    if (!p) return;
    chess.current = new Chess(p.fen);
    setPz(p); setFen(p.fen); setIdx(0); setPhase("play"); setHint(null); setLast(null); failedOnce.current = false;
    // opponent's first move is part of the puzzle
    setTimeout(() => { const u = parseUci(p.moves[0]); const m = chess.current.move(u); setFen(chess.current.fen()); setLast({ from: m.from, to: m.to }); setIdx(1); sound.move(); }, 450);
  };
  const nextPuzzle = (s = st!, m = mode) => {
    if (!all) return;
    const rating = m === "survival" ? 800 + run.score * 60 : m === "rush" ? 800 + run.score * 40 : s.rating;
    if (m === "daily") return start(dailyPuzzle(all));
    start(pick(all, { rating, theme, seen: s.seen.slice(-300), saved: s.saved, onlySaved: m === "saved" }));
  };
  useEffect(() => { if (all?.length && st && !pz) nextPuzzle(); }, [all, st]);
  useEffect(() => { if (all?.length && st && mode !== "rush" && mode !== "survival") nextPuzzle(st, mode); }, [mode, theme]);

  // rush timer
  useEffect(() => {
    if (mode !== "rush" || !run.on) return;
    const id = setInterval(() => setRun((r) => (r.left <= 100 ? (clearInterval(id), { ...r, left: 0, on: false }) : { ...r, left: r.left - 100 })), 100);
    return () => clearInterval(id);
  }, [mode, run.on]);
  useEffect(() => {
    if (!st) return;
    if (mode === "rush" && !run.on && run.left === 0 && run.score > st.rushBest) { const n = { ...st, rushBest: run.score }; setSt(n); void saveState(n); toast.show(`New Puzzle Rush record: ${run.score}`); }
  }, [run.on]);

  const finish = (ok: boolean) => {
    if (!st || !pz) return;
    const rated = mode === "rated" || mode === "saved" || mode === "daily";
    let n = { ...st, seen: [...st.seen.slice(-500), pz.id] };
    if (rated && !failedOnce.current) n = applyResult(n, pz.rating, ok);
    if (mode === "survival" && !ok) { if (run.score > n.survivalBest) n.survivalBest = run.score; }
    setSt(n); void saveState(n);
    setPhase(ok ? "solved" : "failed");
    ok ? sound.end() : sound.check();
  };

  const onMove = (from: string, to: string, promo?: string) => {
    if (!pz || phase !== "play" || idx % 2 === 0) return false;
    const expected = pz.moves[idx];
    const mv = chess.current.move({ from, to, promotion: promo });
    const uci = mv.from + mv.to + (mv.promotion ?? "");
    const mates = chess.current.isCheckmate();
    if (uci !== expected && !mates) {
      chess.current.undo();
      failedOnce.current = true;
      setFen(chess.current.fen());
      if (mode === "rush") setRun((r) => ({ ...r, left: Math.max(0, r.left - 10000) }));
      if (mode === "survival") { const strikes = run.strikes + 1; setRun({ ...run, strikes }); if (strikes >= 3) { finish(false); return false; } }
      if (mode !== "rush" && mode !== "survival") finish(false);
      sound.check();
      return false;
    }
    setFen(chess.current.fen()); setLast({ from: mv.from, to: mv.to }); setHint(null); sound.move();
    if (mates || idx + 1 >= pz.moves.length) {
      if (mode === "rush" || mode === "survival") { setRun((r) => ({ ...r, score: r.score + 1 })); finish(true); setTimeout(() => nextPuzzle(), 500); }
      else finish(true);
      return true;
    }
    const reply = parseUci(pz.moves[idx + 1]);
    setIdx(idx + 2);
    setTimeout(() => { const m = chess.current.move(reply); setFen(chess.current.fen()); setLast({ from: m.from, to: m.to }); sound.move(); }, 350);
    return true;
  };

  const solution = () => { if (!pz) return; const c = new Chess(pz.fen); return pz.moves.map((u) => c.move(parseUci(u)).san).join(" "); };
  const toggleSave = () => { if (!st || !pz) return; const saved = st.saved.includes(pz.id) ? st.saved.filter((x) => x !== pz.id) : [...st.saved, pz.id]; const n = { ...st, saved }; setSt(n); void saveState(n); };

  if (!all || !st) return <Empty>Loading puzzles...</Empty>;
  if (!all.length) return <div className="p-6 max-w-xl"><h1 className="h1 mb-3">Puzzles</h1><Card><p className="leading-relaxed">The puzzle pack is not in this build. It is generated from the open Lichess puzzle database by <code>npm run build:data</code> (run automatically by the GitHub workflow). See the README.</p></Card></div>;

  const turn = fen ? new Chess(fen).turn() : "w";
  const orient = pz ? (new Chess(pz.fen).turn() === "w" ? "b" : "w") : "w";
  return (
    <div className="h-full flex gap-4 p-4 overflow-auto">
      <div className="flex-1 min-w-0">
        <BoardBox size={prefs.boardSize}>
          <div className="aspect-square"><Board fen={fen || pz?.fen || ""} orientation={orient} movable={phase === "play" && idx % 2 === 1 ? orient : null} lastMove={last} hint={hint} onMove={onMove} /></div>
          <div className="text-center h-6">{phase === "solved" ? <span className="text-good font-semibold">Solved</span> : phase === "failed" ? <span className="text-bad font-semibold">Not quite. {mode === "survival" ? "Run over." : ""}</span> : <span className="muted">{idx % 2 === 1 ? `${turn === "w" ? "White" : "Black"} to move: find the best move` : "..."}</span>}</div>
        </BoardBox>
      </div>
      <div className="w-[360px] shrink-0 grid gap-3 content-start overflow-auto">
        <Tabs value={mode} onChange={(m) => { setMode(m); if (m === "rush") setRun({ score: 0, strikes: 0, left: 180000, on: false }); if (m === "survival") setRun({ score: 0, strikes: 0, left: 0, on: false }); }} items={[{ id: "rated", label: "Rated" }, { id: "daily", label: "Daily" }, { id: "rush", label: "Rush" }, { id: "survival", label: "Survival" }, { id: "saved", label: "Saved" }]} />
        <Card>
          <div className="grid grid-cols-4 gap-2">
            <Stat label="Rating" value={st.rating} /><Stat label="Streak" value={st.streak} sub={`best ${st.bestStreak}`} /><Stat label="Solved" value={st.solved} /><Stat label="Failed" value={st.failed} />
          </div>
        </Card>
        {mode === "rush" && <Card title="Puzzle Rush" right={<span className="muted text-xs">best {st.rushBest}</span>}>
          <div className="flex items-center justify-between"><span className="text-2xl font-mono">{fmtClock(run.left)}</span><span className="text-xl font-semibold">{run.score}</span></div>
          <button className="btn btn-primary w-full mt-3" onClick={() => { setRun({ score: 0, strikes: 0, left: 180000, on: true }); nextPuzzle(st, "rush"); }}>{run.on ? "Restart" : "Start 3:00 run"}</button>
          <p className="muted text-xs mt-2">A wrong move costs 10 seconds. Puzzles get harder as you score.</p></Card>}
        {mode === "survival" && <Card title="Survival" right={<span className="muted text-xs">best {st.survivalBest}</span>}>
          <div className="flex items-center justify-between"><span>Strikes {run.strikes}/3</span><span className="text-xl font-semibold">{run.score}</span></div>
          <button className="btn btn-primary w-full mt-3" onClick={() => { setRun({ score: 0, strikes: 0, left: 0, on: true }); nextPuzzle(st, "survival"); }}>New run</button></Card>}
        <Card title="Puzzle">
          {pz && <div className="text-[13px] grid gap-1"><div>Rating <b>{pz.rating}</b> · {pz.id}</div><div className="muted">{phase === "play" ? "Themes hidden until solved" : pz.themes.join(", ")}</div></div>}
          <div className="flex gap-1.5 flex-wrap mt-3">
            {(mode === "rated" || mode === "saved" || mode === "daily") && <button className="btn" onClick={() => nextPuzzle()}>{phase === "play" ? "Skip" : "Next puzzle"}</button>}
            <button className="btn" disabled={phase !== "play" || idx % 2 === 0} onClick={() => pz && setHint(pz.moves[idx].slice(0, 2))}>Hint</button>
            <button className="btn" onClick={toggleSave}>{pz && st.saved.includes(pz.id) ? "Unsave" : "Save"}</button>
          </div>
          {phase === "failed" && <p className="mt-3 text-[13px]">Solution: <b>{solution()}</b></p>}
        </Card>
        {(mode === "rated" || mode === "saved") && <Card title="Theme"><select className="input" value={theme} onChange={(e) => setTheme(e.target.value)}>{THEMES.map((t) => <option key={t}>{t}</option>)}</select></Card>}
      </div>
    </div>
  );
}
