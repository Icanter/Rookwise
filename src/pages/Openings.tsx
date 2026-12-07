import { Chess } from "chess.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { Board } from "../features/chess/Board";
import { MoveList } from "../features/chess/MoveList";
import { START_FEN, useGame } from "../features/chess/rules";
import { continuations, identify, loadOpenings, type Opening } from "../features/openings/openings";
import { api, type GameRow } from "../services/tauri";
import { usePrefs } from "../stores/prefs";
import { BoardBox, Card, Empty, Split, Tabs, useToast } from "../components/ui";
import { sound } from "../utils/sound";

interface Rep { name: string; color: "w" | "b"; sans: string[] }
type Tab = "explore" | "train";

export default function Openings() {
  const prefs = usePrefs();
  const toast = useToast();
  const [list, setList] = useState<Opening[] | null>(null);
  const [tab, setTab] = useState<Tab>("explore");
  const [rep, setRep] = useState<Rep[]>([]);
  const [games, setGames] = useState<GameRow[]>([]);
  useEffect(() => { loadOpenings().then(setList); api.kvGet<Rep[]>("repertoire", []).then(setRep); api.listGames({ limit: 5000 }).then(setGames); }, []);
  const saveRep = (r: Rep[]) => { setRep(r); void api.kvSet("repertoire", r); };

  if (!list) return <Empty>Loading...</Empty>;
  if (!list.length) return <div className="p-6 max-w-xl"><h1 className="h1 mb-3">Openings</h1><Card><p className="leading-relaxed">The opening database is not in this build. It is generated from the open Lichess chess-openings dataset by <code>npm run build:data</code>, which the GitHub workflow runs for you. See the README.</p></Card></div>;
  return (
    <div className="h-full flex flex-col">
      <div className="px-4 pt-3"><Tabs value={tab} onChange={setTab} items={[{ id: "explore", label: "Explorer and repertoire" }, { id: "train", label: "Practice and test" }]} /></div>
      <div className="flex-1 min-h-0">
        {tab === "explore" ? <Explorer list={list} rep={rep} saveRep={saveRep} games={games} prefsSize={prefs.boardSize} /> : <Trainer list={list} rep={rep} toast={toast.show} />}
      </div>
    </div>
  );
}

function Explorer({ list, rep, saveRep, games, prefsSize }: { list: Opening[]; rep: Rep[]; saveRep: (r: Rep[]) => void; games: GameRow[]; prefsSize: number }) {
  const g = useGame(START_FEN);
  const [color, setColor] = useState<"w" | "b">("w");
  const sans = g.sans.slice(0, g.cursor);
  const cur = identify(list, sans);
  const conts = useMemo(() => continuations(list, sans), [list, g.cursor, g.sans]);
  const stats = useMemo(() => {
    const m = new Map<string, { n: number; w: number; d: number; l: number }>();
    for (const r of games) if (r.opening && r.user_color) {
      const s = m.get(r.opening) ?? { n: 0, w: 0, d: 0, l: 0 };
      s.n++; const won = r.user_color === "white" ? r.result === "1-0" : r.result === "0-1";
      if (r.result === "1/2-1/2") s.d++; else if (won) s.w++; else if (r.result !== "*") s.l++;
      m.set(r.opening, s);
    }
    return m;
  }, [games]);
  const mine = cur ? stats.get(cur.name) : undefined;
  return (
    <Split storeKey="openings" side={<>
      <Card title={cur ? `${cur.eco} ${cur.name}` : sans.length ? "Out of book" : "Starting position"}>
        {mine ? <p className="text-[13px]">Your record here: {mine.w}W {mine.d}D {mine.l}L in {mine.n} games ({((mine.w + mine.d / 2) / mine.n * 100).toFixed(0)}% score).</p> : <p className="muted text-[13px]">No games of yours in this line yet.</p>}
        <div className="grid gap-1 mt-3">{conts.slice(0, 12).map((c) => { const s = stats.get(c.example); return (
          <button key={c.san} className="flex justify-between items-center rounded px-2 py-1.5 hover:bg-raised" onClick={() => g.playSan(c.san)}>
            <span className="font-semibold w-14 text-left">{c.san}</span><span className="muted text-xs truncate flex-1 text-left">{c.example}</span><span className="muted text-xs">{c.lines}{s ? ` · you ${s.n}` : ""}</span></button>); })}
          {!conts.length && <span className="muted">No further named lines.</span>}</div>
      </Card>
      <Card title="Moves"><MoveList sans={g.sans} cursor={g.cursor} onGo={g.goTo} /><div className="flex gap-1.5 mt-2"><button className="btn" onClick={() => g.reset()}>Reset</button><button className="btn" onClick={g.undo}>Back</button></div></Card>
      <Card title="Personal repertoire">
        <div className="flex gap-1.5 items-center mb-2"><span className="muted">Add this line as</span>
          <button className={`btn ${color === "w" ? "btn-primary" : ""}`} onClick={() => setColor("w")}>White</button><button className={`btn ${color === "b" ? "btn-primary" : ""}`} onClick={() => setColor("b")}>Black</button>
          <button className="btn" disabled={sans.length < 2} onClick={() => saveRep([...rep, { name: cur?.name ?? sans.slice(0, 6).join(" "), color, sans }])}>Add</button></div>
        {rep.length ? rep.map((r, i) => <div key={i} className="flex items-center gap-2 py-0.5"><span className="flex-1 truncate">{r.name} <span className="muted">({r.color === "w" ? "White" : "Black"}, {r.sans.length} plies)</span></span><button className="btn px-2 py-0.5" onClick={() => saveRep(rep.filter((_, j) => j !== i))} aria-label={`Remove ${r.name}`}>×</button></div>) : <span className="muted">Nothing saved yet. Play a line on the board, then add it.</span>}
      </Card>
    </>}>
      <BoardBox size={prefsSize}><div className="aspect-square"><Board fen={g.fen} lastMove={g.last} onMove={(f, t, p) => { const m = g.play(f, t, p); if (m) sound.move(); return !!m; }} /></div></BoardBox>
    </Split>
  );
}

function Trainer({ list, rep, toast }: { list: Opening[]; rep: Rep[]; toast: (m: string, k?: "ok" | "err") => void }) {
  const prefs = usePrefs();
  const [testMode, setTestMode] = useState(false);
  const [line, setLine] = useState<Rep | null>(null);
  const [fen, setFen] = useState(START_FEN);
  const [i, setI] = useState(0);
  const [msg, setMsg] = useState("");
  const [errors, setErrors] = useState(0);
  const [q, setQ] = useState("");
  const chess = useRef(new Chess());
  const [last, setLast] = useState<{ from: string; to: string } | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const begin = (l: Rep) => { chess.current = new Chess(); setLine(l); setI(0); setErrors(0); setMsg(""); setFen(chess.current.fen()); setLast(null); setHint(null); play(l, 0); };
  const play = (l: Rep, k: number) => {
    // opponent plies are played automatically
    const step = (n: number) => {
      if (n >= l.sans.length) { setI(n); setMsg(`Line complete. ${testMode ? `Mistakes: ${errorsRef.current}.` : ""}`); return; }
      if (chess.current.turn() === l.color) { setI(n); return; }
      const m = chess.current.move(l.sans[n]); setFen(chess.current.fen()); setLast({ from: m.from, to: m.to }); sound.move();
      setTimeout(() => step(n + 1), 400);
    };
    setTimeout(() => step(k), 300);
  };
  const errorsRef = useRef(0); errorsRef.current = errors;

  const onMove = (from: string, to: string, promo?: string) => {
    if (!line || chess.current.turn() !== line.color || i >= line.sans.length) return false;
    const probe = new Chess(chess.current.fen());
    const mine = probe.move({ from, to, promotion: promo });
    const want = new Chess(chess.current.fen()).move(line.sans[i]);
    if (mine.from === want.from && mine.to === want.to && mine.promotion === want.promotion) {
      chess.current.move(line.sans[i]); setFen(chess.current.fen()); setLast({ from, to }); setHint(null); setMsg(""); sound.move(); play(line, i + 1); return true;
    }
    setErrors((e) => e + 1); setMsg(testMode ? "Wrong move. The line restarts." : `Not the repertoire move. Try again (${mine.san} is not in this line).`); sound.check();
    if (testMode) setTimeout(() => begin(line), 900);
    return false;
  };

  const pool: Rep[] = useMemo(() => {
    const extra = q.trim() ? list.filter((o) => o.name.toLowerCase().includes(q.toLowerCase())).slice(0, 15).flatMap((o) => (["w", "b"] as const).map((c) => ({ name: o.name, color: c, sans: o.sans }))) : [];
    return [...rep, ...extra];
  }, [rep, list, q]);

  return (
    <Split storeKey="opentrain" side={<>
      <Card title="Mode"><div className="flex gap-1.5"><button className={`btn ${!testMode ? "btn-primary" : ""}`} onClick={() => setTestMode(false)}>Practice</button><button className={`btn ${testMode ? "btn-primary" : ""}`} onClick={() => setTestMode(true)}>Test</button></div>
        <p className="muted text-xs mt-2">Practice lets you retry and shows hints. Test restarts the line on any mistake.</p></Card>
      <Card title="Choose a line">
        <input className="input mb-2" placeholder="Search any opening, e.g. Sicilian" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="grid gap-1 max-h-72 overflow-auto">{pool.map((r, k) => <button key={k} className="text-left rounded px-2 py-1 hover:bg-raised flex justify-between" onClick={() => begin(r)}><span className="truncate">{r.name}</span><span className="muted text-xs ml-2">{r.color === "w" ? "White" : "Black"}</span></button>)}
          {!pool.length && <span className="muted">Save lines to your repertoire in the Explorer, or search above.</span>}</div>
      </Card>
      {line && <Card title={testMode ? "Test line" : line.name}>
        <p className="text-[13px] min-h-[2.5rem]">{msg || "Your move."}</p>
        <div className="flex gap-1.5 mt-2"><button className="btn" disabled={testMode || i >= line.sans.length} onClick={() => setHint(new Chess(chess.current.fen()).move(line.sans[i]).from)}>Hint</button><button className="btn" onClick={() => begin(line)}>Restart</button></div>
        <p className="muted text-xs mt-2">Mistakes: {errors}</p></Card>}
    </>}>
      <BoardBox size={prefs.boardSize}><div className="aspect-square"><Board fen={fen} orientation={line?.color ?? "w"} movable={line ? line.color : null} lastMove={last} hint={hint} onMove={onMove} /></div></BoardBox>
      {!line && <Empty>Pick a line to start.</Empty>}
    </Split>
  );
}
