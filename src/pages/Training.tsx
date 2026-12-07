import { Chess } from "chess.js";
import { useEffect, useRef, useState } from "react";
import { Board } from "../features/chess/Board";
import { parsePgn } from "../features/chess/rules";
import { go, lineEval } from "../features/engine/engine";
import { evalToCp, winPct } from "../features/analysis/scoring";
import { buildMemory, trainingPlan, weeklyReport, type Memory } from "../features/statistics/memory";
import { useNav } from "../stores/nav";
import { usePrefs } from "../stores/prefs";
import { api, errText, type GameRow } from "../services/tauri";
import { BoardBox, Card, Empty, LineChart, Tabs, useToast } from "../components/ui";
import { sound } from "../utils/sound";

type Tab = "endgames" | "guess" | "replay" | "memory";
const ENDGAMES: { name: string; fen: string; goal: string; human: "w" | "b" }[] = [
  { name: "King + Queen vs King", fen: "4k3/8/8/8/8/8/8/4KQ2 w - - 0 1", goal: "Checkmate", human: "w" },
  { name: "King + Rook vs King", fen: "4k3/8/8/8/8/8/8/R3K3 w - - 0 1", goal: "Checkmate", human: "w" },
  { name: "Two Rooks vs King", fen: "4k3/8/8/8/8/8/8/R3K2R w - - 0 1", goal: "Checkmate (ladder mate)", human: "w" },
  { name: "Two Bishops vs King", fen: "4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1", goal: "Checkmate", human: "w" },
  { name: "Bishop + Knight vs King", fen: "4k3/8/8/8/8/8/8/2B1K1N1 w - - 0 1", goal: "Checkmate (hard)", human: "w" },
  { name: "King + Pawn: promote", fen: "8/8/4K3/4P3/8/8/1k6/8 b - - 0 1", goal: "Play Black's side: try to stop the pawn", human: "b" },
  { name: "Rook endgame: Lucena", fen: "1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1", goal: "White wins: build the bridge", human: "w" },
];
const FAMOUS = [
  { name: "The Opera Game (Morphy vs Duke of Brunswick & Count Isouard, 1858)", sans: "e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#" },
  { name: "The Immortal Game (Anderssen vs Kieseritzky, 1851)", sans: "e4 e5 f4 exf4 Bc4 Qh4+ Kf1 b5 Bxb5 Nf6 Nf3 Qh6 d3 Nh5 Nh4 Qg5 Nf5 c6 g4 Nf6 Rg1 cxb5 h4 Qg6 h5 Qg5 Qf3 Ng8 Bxf4 Qf6 Nc3 Bc5 Nd5 Qxb2 Bd6 Bxg1 e5 Qxa1+ Ke2 Na6 Nxg7+ Kd8 Qf6+ Nxf6 Be7#" },
];

export default function Training() {
  const p = useNav((s) => s.params);
  const [tab, setTab] = useState<Tab>(p?.tab ?? "endgames");
  return (
    <div className="h-full overflow-auto p-5">
      <div className="max-w-6xl mx-auto grid gap-4">
        <div className="flex items-center justify-between"><h1 className="h1">Training</h1>
          <Tabs value={tab} onChange={setTab} items={[{ id: "endgames", label: "Endgames" }, { id: "guess", label: "Guess the Move" }, { id: "replay", label: "Replay Battle" }, { id: "memory", label: "Chess Memory" }]} /></div>
        {tab === "endgames" && <Endgames />}
        {tab === "guess" && <Replayer mode="guess" />}
        {tab === "replay" && <Replayer mode="battle" />}
        {tab === "memory" && <MemoryView />}
      </div>
    </div>
  );
}

function Endgames() {
  const go_ = useNav((s) => s.go);
  return (
    <div className="grid grid-cols-2 gap-3">
      {ENDGAMES.map((e) => (
        <Card key={e.name} title={e.name}>
          <p className="muted mb-3">{e.goal}. Stockfish defends at full strength.</p>
          <button className="btn btn-primary" onClick={() => go_("play", { autostart: true, mode: "engine", human: e.human, levelId: "max", fen: e.fen, goal: e.goal })}>Practise</button>
        </Card>
      ))}
    </div>
  );
}

interface Src { name: string; startFen: string; sans: string[]; userColor?: "w" | "b" }
function Replayer({ mode }: { mode: "guess" | "battle" }) {
  const prefs = usePrefs();
  const toast = useToast();
  const [sources, setSources] = useState<Src[]>([]);
  const [src, setSrc] = useState<Src | null>(null);
  const [side, setSide] = useState<"w" | "b">("w");
  const [idx, setIdx] = useState(0);
  const [log, setLog] = useState<{ ok: boolean; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const chess = useRef(new Chess());
  const [fen, setFen] = useState("");
  const [last, setLast] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    (async () => {
      const list: Src[] = mode === "guess" ? FAMOUS.map((f) => ({ name: f.name, startFen: new Chess().fen(), sans: f.sans.split(" ") })) : [];
      try {
        const rows: GameRow[] = await api.listGames({ with_pgn: true, limit: 300 });
        for (const r of rows) {
          if (!r.pgn || (mode === "battle" && !r.user_color)) continue;
          try { const q = parsePgn(r.pgn); if (q.sans.length >= 12) list.push({ name: `${r.white} - ${r.black} (${r.result})`, startFen: q.startFen, sans: q.sans, userColor: r.user_color === "black" ? "b" : r.user_color === "white" ? "w" : undefined }); } catch { /* skip unreadable */ }
        }
      } catch (e) { toast.show(errText(e), "err"); }
      setSources(list);
    })();
  }, [mode]);

  const begin = (s: Src, sd: "w" | "b") => { chess.current = new Chess(s.startFen); setSrc(s); setSide(sd); setIdx(0); setLog([]); setFen(chess.current.fen()); setLast(null); advance(s, sd, 0); };
  const advance = (s: Src, sd: "w" | "b", i: number) => {
    // auto-play moves until it is the user's turn
    let k = i;
    const step = () => {
      if (k >= s.sans.length) { setIdx(k); return; }
      if (chess.current.turn() === sd) { setIdx(k); return; }
      const m = chess.current.move(s.sans[k]); k++;
      setFen(chess.current.fen()); setLast({ from: m.from, to: m.to }); sound.move();
      setTimeout(step, 450);
    };
    setTimeout(step, 300);
  };

  const evalWin = async (f: string, mover: "w" | "b") => {
    const c = new Chess(f);
    if (c.isCheckmate()) return c.turn() === mover ? 0 : 100;
    if (c.isGameOver()) return 50;
    const r = await go(f, { depth: 12 });
    const e = r.lines[0] ? lineEval(r.lines[0], f) : { cp: 0 };
    return winPct(evalToCp(e) * (mover === "w" ? 1 : -1));
  };

  const onMove = (from: string, to: string, promo?: string) => {
    if (!src || busy || chess.current.turn() !== side || idx >= src.sans.length) return false;
    const probe = new Chess(chess.current.fen());
    const mine = probe.move({ from, to, promotion: promo });
    const actual = new Chess(chess.current.fen()).move(src.sans[idx]);
    const same = mine.from === actual.from && mine.to === actual.to && mine.promotion === actual.promotion;
    const finish = (ok: boolean, text: string) => {
      setLog((l) => [...l, { ok, text }]);
      const m = chess.current.move(src.sans[idx]);
      setFen(chess.current.fen()); setLast({ from: m.from, to: m.to });
      advance(src, side, idx + 1);
    };
    if (mode === "guess") { setBusy(false); finish(same, same ? `${idx + 1}. ${actual.san}: correct` : `${idx + 1}. You chose ${mine.san}; the game continued ${actual.san}`); return true; }
    setBusy(true);
    (async () => {
      try {
        const origFen = (() => { const c = new Chess(chess.current.fen()); c.move(src.sans[idx]); return c.fen(); })();
        const [a, b] = await Promise.all([evalWin(probe.fen(), side), evalWin(origFen, side)]);
        const d = a - b;
        finish(d >= -3, same ? `${actual.san}: same as the game` : `${mine.san} vs original ${actual.san}: ${d >= 3 ? "better than the game" : d >= -3 ? "about as good" : "worse"} (${d >= 0 ? "+" : ""}${d.toFixed(0)}% winning chances)`);
      } catch (e) { toast.show(errText(e), "err"); }
      setBusy(false);
    })();
    return true;
  };

  if (!src) return (
    <Card title={mode === "guess" ? "Pick a game to guess" : "Pick one of your games to replay"}>
      {!sources.length ? <Empty>{mode === "battle" ? "No games with a linked username yet. Link an account in Settings and sync, or import your PGN in Game History." : "Import games in Game History to add more."}</Empty> :
        <div className="grid gap-1 max-h-[480px] overflow-auto">{sources.map((s, i) => (
          <div key={i} className="flex items-center gap-2 py-1 border-b border-line"><span className="flex-1 truncate">{s.name}</span>
            {(["w", "b"] as const).map((c) => <button key={c} className="btn" onClick={() => begin(s, s.userColor && mode === "battle" ? s.userColor : c)}>{c === "w" ? "As White" : "As Black"}</button>).filter((_, j) => !(mode === "battle" && s.userColor) || j === 0)}
          </div>))}</div>}
    </Card>
  );
  const done = idx >= src.sans.length;
  const score = log.filter((l) => l.ok).length;
  return (
    <div className="grid grid-cols-[1fr_360px] gap-4">
      <BoardBox size={prefs.boardSize}><div className="aspect-square"><Board fen={fen} orientation={side} movable={done || busy ? null : side} lastMove={last} onMove={onMove} /></div></BoardBox>
      <Card title={mode === "guess" ? "Guess the Move" : "Replay Battle"} right={<button className="btn" onClick={() => setSrc(null)}>Close</button>}>
        <p className="text-[13px] mb-2 truncate">{src.name}</p>
        <p className="muted mb-3">{done ? "Game finished." : busy ? "Comparing with the engine..." : chess.current.turn() === side ? "Your move. The original move is hidden." : "Opponent is moving..."}</p>
        <div className="font-semibold mb-2">Score {score} / {log.length}</div>
        <div className="grid gap-1 max-h-72 overflow-auto text-[13px]">{log.map((l, i) => <div key={i} className={l.ok ? "text-good" : "text-warn"}>{l.text}</div>)}</div>
      </Card>
    </div>
  );
}

function MemoryView() {
  const go_ = useNav((s) => s.go);
  const [mem, setMem] = useState<Memory | null>(null);
  const [rows, setRows] = useState<GameRow[]>([]);
  useEffect(() => { api.listGames({ with_analysis: true, limit: 2000 }).then((r) => { setRows(r); setMem(buildMemory(r.filter((x) => x.analysis_json))); }); }, []);
  if (!mem) return <Empty>Loading...</Empty>;
  const rate = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(0)}%` : "-");
  return (
    <div className="grid grid-cols-2 gap-4">
      <Card title="Recommendations">
        {mem.recs.length ? <div className="grid gap-2">{mem.recs.map((r, i) => <div key={i} className="border border-line rounded-md p-3"><div className="font-medium">{r.title}</div><div className="muted text-[13px] my-1">{r.detail}</div><button className="btn" onClick={() => go_(r.page, r.params)}>Open</button></div>)}</div> : <Empty>Chess Memory learns from your analysed games. {mem.analyzedGames}/3 analysed so far. Use Game History &gt; Analyse all.</Empty>}
      </Card>
      <div className="grid gap-4 content-start">
        <Card title="Where your errors happen"><div className="grid grid-cols-3 gap-2 text-center">{(["opening", "middlegame", "endgame"] as const).map((p) => <div key={p}><div className="text-xl font-semibold">{rate(mem.phases[p].errors, mem.phases[p].moves)}</div><div className="muted text-xs">{p} error rate</div></div>)}</div>
          <div className="muted text-xs mt-3">An error is a move that loses over 10% winning chances. Based on {mem.analyzedGames} analysed games.</div></Card>
        <Card title="Accuracy over time"><LineChart data={mem.accuracy.map((a, i) => ({ x: i, y: a.acc }))} yDomain={[0, 100]} /></Card>
        <Card title="Most played openings">{mem.mostPlayed.length ? mem.mostPlayed.map((o) => <div key={o.name} className="flex justify-between py-0.5"><span className="truncate">{o.name}</span><span className="muted">{o.games}</span></div>) : <span className="muted">No data yet.</span>}</Card>
      </div>
      <Card title="Weekly improvement report">{weeklyReport(rows).map((l, i) => <p key={i} className="mb-1.5 leading-relaxed">{l}</p>)}</Card>
      <Card title="Personal training plan">{trainingPlan(mem).map((l, i) => <p key={i} className="mb-1.5 leading-relaxed">{l}</p>)}</Card>
    </div>
  );
}
