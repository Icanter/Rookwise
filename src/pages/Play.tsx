import { useEffect, useRef, useState } from "react";
import { Board } from "../features/chess/Board";
import { MoveList } from "../features/chess/MoveList";
import { START_FEN, buildPgn, parseUci, useGame, validFen } from "../features/chess/rules";
import { go, stopEngine } from "../features/engine/engine";
import { identify, loadOpenings } from "../features/openings/openings";
import { LEVELS, levelById, usePrefs } from "../stores/prefs";
import { useNav } from "../stores/nav";
import { api, errText } from "../services/tauri";
import { BoardBox, Card, Split, useHotkeys, useToast } from "../components/ui";
import { clamp, copy, fmtClock } from "../utils/misc";
import { sound } from "../utils/sound";

interface Cfg { mode: "local" | "engine"; human: "w" | "b"; levelId: string; base: number; inc: number; fen?: string; goal?: string }
const PRESETS: [string, number, number][] = [["Bullet", 1, 0], ["Bullet", 2, 1], ["Blitz", 3, 0], ["Blitz", 3, 2], ["Blitz", 5, 0], ["Rapid", 10, 0], ["Rapid", 15, 10], ["Classical", 30, 0], ["Classical", 60, 0]];
const timeClass = (base: number, inc: number) => { const e = base * 60 + 40 * inc; return e < 180 ? "bullet" : e < 480 ? "blitz" : e < 1500 ? "rapid" : "classical"; };

export default function Play() {
  const params = useNav((s) => s.params);
  const prefs = usePrefs();
  const [cfg, setCfg] = useState<Cfg | null>(params?.autostart ? { mode: params.mode ?? "engine", human: params.human ?? "w", levelId: params.levelId ?? prefs.engineLevel, base: params.base ?? 0, inc: params.inc ?? 0, fen: params.fen, goal: params.goal } : null);
  return cfg ? <GameScreen cfg={cfg} onExit={() => setCfg(null)} /> : <Setup initial={params} onStart={setCfg} />;
}

function Setup({ initial, onStart }: { initial: any; onStart: (c: Cfg) => void }) {
  const prefs = usePrefs();
  const [mode, setMode] = useState<"local" | "engine">(initial?.mode ?? "engine");
  const [color, setColor] = useState<"w" | "b" | "r">("w");
  const [levelId, setLevelId] = useState(prefs.engineLevel);
  const [tc, setTc] = useState<[number, number]>([0, 0]);
  const [custom, setCustom] = useState({ m: "10", i: "0" });
  const [fen, setFen] = useState(initial?.fen ?? "");
  const err = fen.trim() ? validFen(fen) : null;
  const seg = (on: boolean) => `btn ${on ? "btn-primary" : ""}`;
  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-3xl mx-auto grid gap-4">
        <h1 className="h1">New game</h1>
        <Card title="Opponent">
          <div className="flex gap-2 flex-wrap">
            <button className={seg(mode === "engine")} onClick={() => setMode("engine")}>Stockfish</button>
            <button className={seg(mode === "local")} onClick={() => setMode("local")}>Two players, one screen</button>
          </div>
          {mode === "engine" && (
            <div className="mt-4 grid gap-3">
              <div className="flex gap-2 items-center"><span className="muted w-20">You play</span>
                {([["w", "White"], ["b", "Black"], ["r", "Random"]] as const).map(([v, l]) => <button key={v} className={seg(color === v)} onClick={() => setColor(v)}>{l}</button>)}
              </div>
              <div className="flex gap-2 items-center flex-wrap"><span className="muted w-20">Strength</span>
                {LEVELS.map((l) => <button key={l.id} className={seg(levelId === l.id)} onClick={() => setLevelId(l.id)}>{l.name}</button>)}
              </div>
            </div>
          )}
        </Card>
        <Card title="Time control">
          <div className="flex gap-2 flex-wrap">
            <button className={seg(tc[0] === 0)} onClick={() => setTc([0, 0])}>Unlimited</button>
            {PRESETS.map(([n, m, i]) => <button key={n + m + i} className={seg(tc[0] === m && tc[1] === i)} onClick={() => setTc([m, i])}>{m}+{i} <span className="muted text-xs">{n}</span></button>)}
          </div>
          <div className="flex gap-2 items-center mt-3"><span className="muted">Custom</span>
            <input aria-label="Minutes" className="input w-20" value={custom.m} onChange={(e) => setCustom({ ...custom, m: e.target.value })} /> min +
            <input aria-label="Increment seconds" className="input w-20" value={custom.i} onChange={(e) => setCustom({ ...custom, i: e.target.value })} /> sec
            <button className="btn" onClick={() => setTc([clamp(parseFloat(custom.m) || 1, 0.25, 600), clamp(parseInt(custom.i) || 0, 0, 600)])}>Use</button>
          </div>
        </Card>
        <Card title="Start position (optional)">
          <input className="input font-mono" placeholder="Paste a FEN to start from a custom position" value={fen} onChange={(e) => setFen(e.target.value)} />
          {err && <div className="text-bad text-xs mt-1">{err}</div>}
        </Card>
        <Card title="Online play">
          <p className="muted leading-relaxed">Chess.com does not offer live play to third-party apps, so ROOKWISE links accounts for game import and statistics only. Online games on Lichess and Chess.com are played on their own sites; ROOKWISE has no multiplayer servers of its own. Link accounts in Settings.</p>
        </Card>
        <div><button className="btn btn-primary px-6 py-2" disabled={!!err} onClick={() => onStart({ mode, human: color === "r" ? (Math.random() < 0.5 ? "w" : "b") : color, levelId, base: tc[0], inc: tc[1], fen: fen.trim() || undefined, goal: initial?.goal })}>Start game</button></div>
      </div>
    </div>
  );
}

function GameScreen({ cfg, onExit }: { cfg: Cfg; onExit: () => void }) {
  const prefs = usePrefs();
  const toast = useToast();
  const g = useGame(cfg.fen ?? START_FEN);
  const [orient, setOrient] = useState<"w" | "b">(cfg.mode === "engine" ? cfg.human : "w");
  const timed = cfg.base > 0;
  const [clocks, setClocks] = useState({ w: cfg.base * 60000, b: cfg.base * 60000 });
  const [end, setEnd] = useState<{ result: string; reason: string; final: boolean } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [engineErr, setEngineErr] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const saved = useRef(false);
  const fenRef = useRef(g.fen); fenRef.current = g.fen;
  const turn = g.chess.turn();
  const level = levelById(cfg.levelId);
  const t0 = (cfg.fen ?? START_FEN).split(" ")[1] === "b" ? "b" : "w";
  const turnAt = (c: number) => (c % 2 === 0 ? t0 : t0 === "w" ? "b" : "w");
  const names = { w: cfg.mode === "engine" ? (cfg.human === "w" ? "You" : `Stockfish (${level.name})`) : "White", b: cfg.mode === "engine" ? (cfg.human === "b" ? "You" : `Stockfish (${level.name})`) : "Black" };

  // game end by rules
  useEffect(() => { if (g.status.over && !end) { setEnd({ result: g.status.result, reason: g.status.reason, final: true }); sound.end(); } }, [g.status.over]);
  useEffect(() => { if (end && g.cursor < g.sans.length && end.reason === "Checkmate") return; }, []);

  // clock
  useEffect(() => {
    if (!timed || end || g.cursor < 2 || g.cursor !== g.sans.length) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now(), dt = now - last; last = now;
      setClocks((c) => {
        const n = { ...c, [turn]: c[turn] - dt };
        if (n[turn] <= 0) {
          n[turn] = 0;
          const draw = g.chess.isInsufficientMaterial();
          setEnd({ result: draw ? "1/2-1/2" : turn === "w" ? "0-1" : "1-0", reason: draw ? "Timeout vs insufficient material" : "Timeout", final: true });
        }
        return n;
      });
    }, 100);
    return () => clearInterval(id);
  }, [timed, end, turn, g.cursor, g.sans.length]);

  // engine replies
  useEffect(() => {
    if (cfg.mode !== "engine" || end || g.cursor !== g.sans.length || turn === cfg.human) return;
    let dead = false;
    const fen = g.fen;
    (async () => {
      const think = timed ? clamp(clocks[turn] / 40 + cfg.inc * 500, 150, level.ms * 2) : level.ms;
      const r = await go(fen, { levelId: cfg.levelId, movetimeMs: Math.round(think) });
      if (dead || !r.best || fenRef.current !== fen) return;
      const u = parseUci(r.best);
      const mv = g.play(u.from, u.to, u.promotion);
      if (mv) moved(mv);
    })().catch((e) => { if (!dead) setEngineErr(errText(e)); });
    return () => { dead = true; stopEngine(); };
  }, [g.fen, end, cfg]);

  const moved = (mv: { color: string; captured?: string; san: string }) => {
    setHint(null);
    if (timed) setClocks((c) => ({ ...c, [mv.color]: c[mv.color as "w" | "b"] + cfg.inc * 1000 }));
    mv.san.includes("#") ? sound.end() : mv.san.includes("+") ? sound.check() : mv.captured ? sound.capture() : sound.move();
  };
  const onMove = (from: string, to: string, promo?: string) => {
    if (end || g.cursor !== g.sans.length) return false;
    const mv = g.play(from, to, promo);
    if (mv) moved(mv);
    return !!mv;
  };

  // save when the game ends, or when leaving an unfinished game with moves
  const persist = async (final: boolean) => {
    if (saved.current || g.sans.length < 2) return;
    saved.current = true;
    const result = end?.result ?? "*";
    try {
      const name = (await loadOpenings().then((l) => identify(l, g.sans)))?.name ?? "";
      const tcs = timed ? `${Math.round(cfg.base * 60)}${cfg.inc ? "+" + cfg.inc : ""}` : "";
      await api.saveGame({
        source: "local", external_id: null, pgn: buildPgn(g.startFen, g.sans, { white: names.w, black: names.b, result, timeControl: tcs || undefined }),
        white: names.w, black: names.b, result, played_at: Math.floor(Date.now() / 1000), time_class: timed ? timeClass(cfg.base, cfg.inc) : "", time_control: tcs,
        opening: name, eco: "", white_elo: null, black_elo: null, user_color: cfg.mode === "engine" ? (cfg.human === "w" ? "white" : "black") : null,
      });
      if (final) toast.show("Game saved to Game History");
    } catch (e) { saved.current = false; toast.show(errText(e), "err"); }
  };
  useEffect(() => { if (end) void persist(true); }, [end]);
  const stateRef = useRef({ persist, end }); stateRef.current = { persist, end };
  useEffect(() => () => { if (!stateRef.current.end) void stateRef.current.persist(false); }, []);

  const undo = () => {
    if (end && end.reason !== "Checkmate" && !["Stalemate", "Threefold repetition", "Fifty-move rule", "Insufficient material"].includes(end.reason)) return;
    if (end) { setEnd(null); saved.current = false; }
    let c = g.cursor - 1;
    if (cfg.mode === "engine" && c >= 1 && turnAt(c) !== cfg.human) c -= 1;
    g.goTo(Math.max(0, c));
    g.truncate();
  };
  const redo = () => g.redo();
  const askHint = async () => {
    try { const r = await go(g.fen, { depth: 14 }); if (r.best) setHint(r.best); } catch (e) { setEngineErr(errText(e)); }
  };
  useHotkeys({ arrowleft: () => g.goTo(g.cursor - 1), arrowright: redo, f: () => setOrient((o) => (o === "w" ? "b" : "w")) }, [g.cursor, g.sans.length]);

  const bar = (c: "w" | "b") => (
    <div className={`flex items-center justify-between px-3 py-2 rounded-md border ${turn === c && !end ? "border-accent bg-raised" : "border-line bg-panel"}`}>
      <span className="font-medium">{names[c]}</span>
      {timed && <span className={`font-mono text-lg tabular-nums ${clocks[c] < 10000 ? "text-bad" : ""}`}>{fmtClock(clocks[c])}</span>}
    </div>
  );
  const top = orient === "w" ? "b" : "w", bottom = orient;
  const arrows = hint ? [{ from: hint.slice(0, 2), to: hint.slice(2, 4), color: "rgb(var(--good))" }] : [];
  const resultText = end ? (end.result === "1-0" ? "White wins" : end.result === "0-1" ? "Black wins" : "Draw") + ` - ${end.reason}` : "";

  return (
    <Split storeKey="play" swap={prefs.boardSide === "right"} side={<>
      <Card title="Game" right={<span className="muted text-xs">{timed ? `${cfg.base}+${cfg.inc}` : "Unlimited"}</span>}>
        {end ? <div className="font-semibold text-accent mb-2">{resultText}</div> : <div className="muted mb-2">{turn === "w" ? "White" : "Black"} to move{g.chess.inCheck() ? " (check)" : ""}</div>}
        {cfg.goal && <div className="text-xs muted mb-2">Goal: {cfg.goal}</div>}
        <MoveList sans={g.sans} cursor={g.cursor} onGo={g.goTo} startFen={g.startFen} />
        <div className="flex gap-1.5 flex-wrap mt-3">
          <button className="btn" onClick={undo} disabled={g.cursor === 0}>Undo</button>
          <button className="btn" onClick={redo} disabled={g.cursor >= g.sans.length}>Redo</button>
          <button className="btn" onClick={() => setOrient(orient === "w" ? "b" : "w")}>Flip</button>
          {cfg.mode === "engine" && <button className="btn" onClick={askHint} disabled={!!end || turn !== cfg.human}>Hint</button>}
        </div>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); const ok = g.playSan(typed.trim()); if (ok) { setTyped(""); const h = g.current(); void h; sound.move(); } else toast.show(`"${typed}" is not a legal move here`, "err"); }}>
          <input className="input" aria-label="Type a move" placeholder="Type a move, e.g. Nf3" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={!!end || (cfg.mode === "engine" && turn !== cfg.human)} />
          <button className="btn" type="submit">Play</button>
        </form>
      </Card>
      <Card title="Game actions">
        <div className="flex gap-1.5 flex-wrap">
          {!end && <button className="btn" onClick={() => setEnd({ result: cfg.mode === "engine" ? (cfg.human === "w" ? "0-1" : "1-0") : turn === "w" ? "0-1" : "1-0", reason: "Resignation", final: true })}>Resign</button>}
          {!end && cfg.mode === "local" && <button className="btn" onClick={() => setEnd({ result: "1/2-1/2", reason: "Draw by agreement", final: true })}>Draw</button>}
          <button className="btn" onClick={() => { copy(g.fen); toast.show("FEN copied"); }}>Copy FEN</button>
          <button className="btn" onClick={() => { copy(buildPgn(g.startFen, g.sans, { white: names.w, black: names.b, result: end?.result ?? "*" })); toast.show("PGN copied"); }}>Copy PGN</button>
          <button className="btn" onClick={() => useNav.getState().go("analysis", { fen: g.startFen, sans: g.sans })}>Analyse</button>
          <button className="btn btn-primary" onClick={onExit}>New game</button>
        </div>
        {engineErr && <p className="text-bad text-xs mt-3 leading-relaxed">Engine problem: {engineErr}. Set a custom Stockfish path in Settings, or reinstall ROOKWISE.</p>}
      </Card>
    </>}>
      <div className="grid gap-2">
        <BoardBox size={prefs.boardSize}>
          {bar(top)}
          <div className="aspect-square"><Board fen={g.fen} orientation={orient} movable={end || g.cursor !== g.sans.length ? null : cfg.mode === "engine" ? cfg.human : "both"} lastMove={g.last} arrows={arrows} onMove={onMove} /></div>
          {bar(bottom)}
        </BoardBox>
        {end && <div className="text-center font-semibold">{resultText}</div>}
      </div>
    </Split>
  );
}
