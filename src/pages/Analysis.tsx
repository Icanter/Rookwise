import { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Board, EvalBar, type Arrow } from "../features/chess/Board";
import { MoveList } from "../features/chess/MoveList";
import { START_FEN, buildPgn, parsePgn, pvToSan, useGame, validFen } from "../features/chess/rules";
import { go, lineEval, stopEngine, type Line } from "../features/engine/engine";
import { parseClocks, type GameReview } from "../features/analysis/review";
import { cancelReview, reviewKey, startReview, useReviewJobs } from "../features/analysis/reviewJobs";
import { ClsIcon } from "../features/analysis/ClsIcon";
import { CLS_META, evalToCp, fmtEval, winPct, type Cls } from "../features/analysis/scoring";
import { askAI, explainMoveAI, explainPly, gameReport, type Level } from "../features/ai-coach/coach";
import { continuations, identify, loadOpenings, type Opening } from "../features/openings/openings";
import { usePrefs, type PanelId } from "../stores/prefs";
import { useNav } from "../stores/nav";
import { api, errText } from "../services/tauri";
import { BoardBox, Card, LineChart, Split, useHotkeys, useToast } from "../components/ui";
import { copy } from "../utils/misc";

interface TabDef { id: number; title: string; init: { fen?: string; sans?: string[]; pgn?: string; gameId?: number; white?: string; black?: string } }

export default function Analysis() {
  const params = useNav((s) => s.params);
  const [tabs, setTabs] = useState<TabDef[]>([{ id: 1, title: params?.title ?? (params?.sans || params?.pgn || params?.gameId ? "Game" : "Board"), init: params ?? {} }]);
  const [active, setActive] = useState(1);
  const next = useRef(2);
  return (
    <div className="h-full flex flex-col">
      <div className="flex items-center gap-1 px-3 pt-2 border-b border-line">
        {tabs.map((t) => (
          <div key={t.id} className={`flex items-center rounded-t-md ${active === t.id ? "bg-raised" : ""}`}>
            <button className="tab" onClick={() => setActive(t.id)}>{t.title}</button>
            {tabs.length > 1 && <button className="px-1.5 muted hover:text-fg" aria-label={`Close ${t.title}`} onClick={() => { const r = tabs.filter((x) => x.id !== t.id); setTabs(r); if (active === t.id) setActive(r[0].id); }}>×</button>}
          </div>
        ))}
        <button className="btn btn-ghost px-2" aria-label="New analysis tab" onClick={() => { const id = next.current++; setTabs([...tabs, { id, title: "Board", init: {} }]); setActive(id); }}>+</button>
      </div>
      <div className="flex-1 min-h-0">
        {tabs.map((t) => <div key={t.id} className="h-full" style={{ display: active === t.id ? "block" : "none" }}><Workspace def={t} active={active === t.id} onTitle={(title) => setTabs((p) => p.map((x) => (x.id === t.id ? { ...x, title } : x)))} /></div>)}
      </div>
    </div>
  );
}

function Workspace({ def, active, onTitle }: { def: TabDef; active: boolean; onTitle: (t: string) => void }) {
  const prefs = usePrefs();
  const toast = useToast();
  const g = useGame(START_FEN);
  const [orient, setOrient] = useState<"w" | "b">("w");
  const [lines, setLines] = useState<Line[]>([]);
  const [depthInfo, setDepthInfo] = useState(0);
  const [engineOn, setEngineOn] = useState(true);
  const [nLines, setNLines] = useState(3);
  const [openings, setOpenings] = useState<Opening[]>([]);
  const [review, setReview] = useState<GameReview | null>(null);
  const [level, setLevel] = useState<Level>("intermediate");
  const [ai, setAi] = useState<{ q: string; a: string; busy: boolean; src?: string }>({ q: "", a: "", busy: false });
  const [hasKey, setHasKey] = useState(false);
  useEffect(() => { api.coachKeyStatus().then(setHasKey).catch(() => setHasKey(false)); }, []);
  const [text, setText] = useState("");
  const [meta, setMeta] = useState<{ white: string; black: string; gameId?: number; clocks?: number[] }>({ white: "White", black: "Black" });
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [layoutOpen, setLayoutOpen] = useState(false);
  const job = useReviewJobs((s) => s.jobs[reviewKey(g.startFen, g.sans)]);
  const reviewBusy = useReviewJobs((s) => s.busy);
  const progress: [number, number] | null = job?.status === "running" ? [job.done, job.total] : null;
  // pick up a review that finished while this page was closed or in the background
  useEffect(() => { if (job?.status === "done" && job.review && !review) setReview({ ...job.review, notes }); }, [job?.status]);

  useEffect(() => { loadOpenings().then(setOpenings); }, []);

  // initial load (from History, PGN, or a played game)
  useEffect(() => {
    const i = def.init;
    (async () => {
      try {
        if (i.gameId != null) {
          const rows = await api.listGames({ with_pgn: true, with_analysis: true, limit: 50000 });
          const row = rows.find((r) => r.id === i.gameId);
          if (!row?.pgn) return;
          const p = parsePgn(row.pgn);
          g.reset(p.startFen, p.sans, 0);
          setMeta({ white: row.white, black: row.black, gameId: row.id, clocks: parseClocks(row.pgn) });
          if (row.analysis_json) { const r = JSON.parse(row.analysis_json) as GameReview; setReview(r); setNotes(r.notes ?? {}); }
          if (row.user_color === "black") setOrient("b");
          onTitle(`${row.white} - ${row.black}`.slice(0, 28));
        } else if (i.pgn) {
          const p = parsePgn(i.pgn);
          g.reset(p.startFen, p.sans, 0);
          setMeta({ white: p.headers.White ?? "White", black: p.headers.Black ?? "Black", clocks: parseClocks(i.pgn) });
        } else if (i.sans) g.reset(i.fen ?? START_FEN, i.sans, 0);
        else if (i.fen) g.reset(i.fen);
      } catch (e) { toast.show(`Could not open game: ${errText(e)}`, "err"); }
    })();
  }, []);

  // live analysis
  const [engineErr, setEngineErr] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !engineOn || g.status.over || reviewBusy) { setLines([]); return; }
    let dead = false;
    const t = setTimeout(() => {
      go(g.fen, { multipv: nLines, depth: 22, onInfo: (l) => { if (!dead) { setLines(l); setDepthInfo(l[0]?.depth ?? 0); } } }).catch((e) => !dead && setEngineErr(errText(e)));
    }, 120);
    return () => { dead = true; clearTimeout(t); if (!useReviewJobs.getState().busy) stopEngine(); };
  }, [g.fen, active, engineOn, nLines, reviewBusy]);

  const top = lines[0];
  const topEval = top ? lineEval(top, g.fen) : { cp: 0 };
  const whitePct = g.status.over ? (g.status.result === "1-0" ? 100 : g.status.result === "0-1" ? 0 : 50) : winPct(evalToCp(topEval));
  const opening = useMemo(() => identify(openings, g.sans.slice(0, g.cursor)), [openings, g.sans, g.cursor]);
  const conts = useMemo(() => continuations(openings, g.sans.slice(0, g.cursor)).slice(0, 8), [openings, g.sans, g.cursor]);
  const ply = review?.plies[g.cursor - 1];
  const arrows: Arrow[] = top?.pv[0] ? [{ from: top.pv[0].slice(0, 2), to: top.pv[0].slice(2, 4), color: "rgb(var(--good))" }] : [];

  useHotkeys(active ? { arrowleft: () => g.goTo(g.cursor - 1), arrowright: () => g.goTo(g.cursor + 1), arrowup: () => g.goTo(0), arrowdown: () => g.goTo(g.sans.length), f: () => setOrient((o) => (o === "w" ? "b" : "w")) } : {}, [g.cursor, g.sans.length, active]);

  const runReview = () => { stopEngine(); void startReview({ startFen: g.startFen, sans: g.sans, clocks: meta.clocks, gameId: meta.gameId, notes }); };

  const load = () => {
    const t = text.trim();
    if (!t) return;
    try {
      if (t.startsWith("[") || /^\s*1\./.test(t)) { const p = parsePgn(t); g.reset(p.startFen, p.sans, 0); setMeta({ white: p.headers.White ?? "White", black: p.headers.Black ?? "Black", clocks: parseClocks(t) }); setReview(null); }
      else { const e = validFen(t); if (e) throw new Error(e); g.reset(t); setReview(null); }
      setText("");
    } catch (e) { toast.show(`Could not load: ${errText(e)}`, "err"); }
  };
  const exportPgn = () => buildPgn(g.startFen, g.sans, { white: meta.white, black: meta.black, result: g.status.over ? g.status.result : "*", comments: { ...Object.fromEntries((review?.plies ?? []).filter((p) => p.loss > 5).map((p) => [p.ply, `${CLS_META[p.cls].label}. Best: ${p.bestSan}`])), ...notes } });

  const explanation = ply ? explainPly(ply, fenBefore(g.startFen, g.sans, g.cursor), level) : null;
  const context = () => `FEN: ${g.fen}\nMoves: ${g.sans.slice(0, g.cursor).join(" ")}\nEngine lines (side to move first):\n${lines.map((l) => `${fmtEval(lineEval(l, g.fen))} ${pvToSan(g.fen, l.pv, 6).join(" ")}`).join("\n")}\n${ply ? `Last move ${ply.san}: ${CLS_META[ply.cls].label}, best was ${ply.bestSan}, win chance ${ply.winBefore.toFixed(0)}% -> ${ply.winAfter.toFixed(0)}%` : ""}`;
  // Free AI is used for this one thing only: explaining why the selected move got its rating.
  const askWhy = async () => {
    if (!ply) return;
    const q = `Why was ${ply.san} rated ${CLS_META[ply.cls].label}, and what should I look for next time?`;
    setAi({ q, a: "", busy: true });
    const r = await explainMoveAI(level, q, context(), explanation ?? "", hasKey, prefs.freeAi);
    setAi({ q, a: r.text, busy: false, src: r.source === "free" ? "Free AI" : r.source === "key" ? "Your AI key" : "Offline coach (AI unavailable)" });
  };
  const ask = async (q: string) => {
    setAi({ q, a: "", busy: true });
    try { setAi({ q, a: await askAI(level, q, context()), busy: false }); } catch (e) { setAi({ q, a: errText(e), busy: false }); }
  };

  const panels: Record<PanelId, JSX.Element | null> = {
    eval: (
      <Card key="eval" title="Engine" right={<span className="muted text-xs">{engineOn ? `depth ${depthInfo}` : "off"}</span>}>
        <div className="flex gap-2 items-center mb-2">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={engineOn} onChange={(e) => setEngineOn(e.target.checked)} /> Analyse</label>
          <label className="flex items-center gap-1.5 ml-auto muted">Lines <select className="input w-16 py-0.5" value={nLines} onChange={(e) => setNLines(+e.target.value)}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></label>
        </div>
        {engineErr && <p className="text-bad text-xs">{engineErr}</p>}
        <div className="grid gap-1" aria-live="off">
          {lines.map((l) => (
            <button key={l.multipv} className="text-left rounded px-2 py-1.5 hover:bg-raised flex gap-2" onClick={() => { const s = pvToSan(g.fen, l.pv, 1)[0]; if (s) g.playSan(s); }}>
              <span className="font-mono w-14 shrink-0 font-semibold">{fmtEval(lineEval(l, g.fen))}</span>
              <span className="text-[13px] truncate">{pvToSan(g.fen, l.pv, 7).join(" ")}</span>
            </button>
          ))}
          {!lines.length && engineOn && !g.status.over && <span className="muted">Starting engine...</span>}
        </div>
      </Card>
    ),
    lines: null,
    moves: (
      <Card key="moves" title="Moves" right={opening ? <span className="text-xs text-accent truncate max-w-[200px]">{opening.eco} {opening.name}</span> : undefined}>
        <MoveList sans={g.sans} cursor={g.cursor} onGo={g.goTo} startFen={g.startFen} review={review?.plies} />
        {g.cursor > 0 && <textarea className="input mt-2 h-14 text-[13px]" placeholder="Annotation for this move" value={notes[g.cursor] ?? ""} onChange={(e) => setNotes({ ...notes, [g.cursor]: e.target.value })} />}
      </Card>
    ),
    explorer: (
      <Card key="explorer" title="Opening explorer">
        {!openings.length ? <p className="muted">Opening data not found. Run <code>npm run build:data</code> (see README).</p> :
          conts.length ? <div className="grid gap-1">{conts.map((c) => <button key={c.san} className="flex justify-between rounded px-2 py-1 hover:bg-raised" onClick={() => g.playSan(c.san)}><span className="font-medium">{c.san}</span><span className="muted text-xs truncate ml-3">{c.example} · {c.lines}</span></button>)}</div> :
          <p className="muted">Out of book.</p>}
      </Card>
    ),
    coach: (
      <Card key="coach" title="Coach" right={<select aria-label="Explanation level" className="input w-auto py-0.5" value={level} onChange={(e) => setLevel(e.target.value as Level)}><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select>}>
        {explanation ? <p className="leading-relaxed">{explanation}</p> : <p className="muted">{review ? "Select a move to see why it was good or bad." : "Run a game review to get move-by-move explanations. This works fully offline."}</p>}
        <div className="flex gap-1.5 flex-wrap mt-3">
          <button className="btn" onClick={() => ask("Explain this position and the best plan for each side.")} disabled={ai.busy}>Explain position (AI)</button>
          {ply && <button className="btn" onClick={() => void askWhy()} disabled={ai.busy}>Why this move? (AI)</button>}
          {review && <button className="btn" onClick={() => setAi({ q: "Report", a: gameReport(review, meta.white, meta.black), busy: false })}>Game report</button>}
        </div>
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const q = (new FormData(e.currentTarget).get("q") as string) ?? ""; if (q.trim()) ask(q.trim()); }}>
          <input name="q" className="input" placeholder={hasKey ? "Ask about this position" : "Ask about this position (needs your own AI key)"} />
          <button className="btn" type="submit" disabled={ai.busy}>Ask</button>
        </form>
        {(ai.busy || ai.a) && <div className="mt-3 text-[13px] leading-relaxed whitespace-pre-wrap border-t border-line pt-3">{ai.busy ? "Thinking..." : <>{ai.a}{ai.src && <div className="muted text-xs mt-2">{ai.src}</div>}</>}</div>}
      </Card>
    ),
  };

  return (
    <Split storeKey="analysis" swap={prefs.boardSide === "right"} side={<>
      <Card title="Load">
        <textarea className="input h-16 font-mono text-xs" placeholder="Paste PGN or FEN" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex gap-1.5 mt-2 flex-wrap">
          <button className="btn" onClick={load}>Load</button>
          <label className="btn cursor-pointer">Open file<input type="file" accept=".pgn,.txt" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); } e.target.value = ""; }} /></label>
          <button className="btn" onClick={() => g.reset()}>Reset</button>
          <button className="btn" onClick={() => setOrient(orient === "w" ? "b" : "w")}>Flip</button>
          <button className="btn" onClick={() => { copy(g.fen); toast.show("FEN copied"); }}>Copy FEN</button>
          <button className="btn" onClick={() => { copy(exportPgn()); toast.show("PGN copied"); }}>Copy PGN</button>
          <button className="btn" onClick={() => api.kvGet<string[]>("favorites", []).then((f) => api.kvSet("favorites", [...new Set([g.fen, ...f])].slice(0, 200))).then(() => toast.show("Position saved to favourites"))}>Save position</button>
        </div>
      </Card>
      <Card title="Game review" right={review && <span className="muted text-xs">depth {review.depth}</span>}>
        {progress ? (
          <div><div className="h-2 bg-raised rounded overflow-hidden"><div className="h-full bg-accent" style={{ width: `${(progress[0] / progress[1]) * 100}%` }} /></div>
            <div className="flex justify-between mt-2 muted text-xs"><span>Analysing position {progress[0]} of {progress[1]} (you can leave this page)</span><button className="underline" onClick={cancelReview}>Cancel</button></div></div>
        ) : (
          <button className="btn btn-primary w-full" onClick={runReview} disabled={g.sans.length < 1 || reviewBusy}>{reviewBusy ? "Another review is running..." : review ? "Re-run review" : "Review game"}</button>
        )}
        {review && !progress && <ReviewSummary r={review} meta={meta} cursor={g.cursor} goTo={g.goTo} />}
      </Card>
      <div className="flex items-center justify-between"><span className="muted text-xs">Panels</span><button className="underline text-xs muted" onClick={() => setLayoutOpen(!layoutOpen)}>Customise layout</button></div>
      {layoutOpen && <LayoutEditor />}
      {prefs.panels.filter((p) => p.on).map((p) => panels[p.id])}
    </>}>
      <BoardBox size={prefs.boardSize}>
        <div className="flex gap-2 aspect-square">
          <EvalBar whitePct={whitePct} label={g.status.over ? g.status.result : fmtEval(topEval)} orientation={orient} />
          <div className="flex-1"><Board fen={g.fen} orientation={orient} movable="both" lastMove={g.last} badge={ply && g.last ? { square: g.last.to, cls: ply.cls } : null} arrows={arrows} onMove={(f, t, p) => !!g.play(f, t, p)} /></div>
        </div>
        <div className="flex gap-1.5 justify-center">
          <button className="btn" aria-label="First move" onClick={() => g.goTo(0)}>«</button>
          <button className="btn" aria-label="Previous move" onClick={() => g.goTo(g.cursor - 1)}>‹</button>
          <button className="btn" aria-label="Next move" onClick={() => g.goTo(g.cursor + 1)}>›</button>
          <button className="btn" aria-label="Last move" onClick={() => g.goTo(g.sans.length)}>»</button>
        </div>
        {ply && <div className="flex items-center justify-center gap-2 text-sm"><ClsIcon cls={ply.cls} size={22} /><span style={{ color: CLS_META[ply.cls].color }} className="font-semibold">{ply.san} is {CLS_META[ply.cls].label.toLowerCase()}</span>{ply.loss > 5 && <span className="muted"> · best was {ply.bestSan}</span>}</div>}
      </BoardBox>
    </Split>
  );
}

const fenBefore = (startFen: string, sans: string[], cursor: number) => {
  const c = new Chess(startFen);
  for (const s of sans.slice(0, Math.max(0, cursor - 1))) c.move(s);
  return c.fen();
};

function LayoutEditor() {
  const { panels, set, boardSide } = usePrefs();
  const label: Record<PanelId, string> = { eval: "Engine lines", lines: "", moves: "Move list", explorer: "Opening explorer", coach: "Coach" };
  const move = (i: number, d: number) => { const p = [...panels]; const j = i + d; if (j < 0 || j >= p.length) return; [p[i], p[j]] = [p[j], p[i]]; set({ panels: p }); };
  return (
    <Card title="Layout">
      <div className="grid gap-1">
        {panels.filter((p) => label[p.id]).map((p) => { const i = panels.indexOf(p); return (
          <div key={p.id} className="flex items-center gap-2">
            <label className="flex-1 flex items-center gap-2"><input type="checkbox" checked={p.on} onChange={(e) => set({ panels: panels.map((x) => (x.id === p.id ? { ...x, on: e.target.checked } : x)) })} />{label[p.id]}</label>
            <button className="btn px-2 py-0.5" aria-label={`Move ${label[p.id]} up`} onClick={() => move(i, -1)}>↑</button>
            <button className="btn px-2 py-0.5" aria-label={`Move ${label[p.id]} down`} onClick={() => move(i, 1)}>↓</button>
          </div>); })}
        <button className="btn mt-1" onClick={() => set({ boardSide: boardSide === "left" ? "right" : "left" })}>Board on the {boardSide === "left" ? "right" : "left"}</button>
      </div>
    </Card>
  );
}

function ReviewSummary({ r, meta, cursor, goTo }: { r: GameReview; meta: { white: string; black: string }; cursor: number; goTo: (i: number) => void }) {
  const data = [{ x: 0, y: 0 }, ...r.plies.map((p, i) => ({ x: i + 1, y: Math.max(-10, Math.min(10, evalToCp(p.evalAfter) / 100)) }))];
  const order: Cls[] = ["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "blunder"];
  return (
    <div className="mt-3 grid gap-3">
      <LineChart data={data} height={110} zeroLine fill yDomain={[-10, 10]} marker={cursor} onPick={(i) => goTo(i)} />
      <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 gap-y-0.5 text-[13px] items-center">
        <span /><span className="font-semibold truncate max-w-[90px]">{meta.white}</span><span className="font-semibold truncate max-w-[90px]">{meta.black}</span>
        <span className="muted">Accuracy</span><span className="tabular-nums">{r.accWhite.toFixed(1)}%</span><span className="tabular-nums">{r.accBlack.toFixed(1)}%</span>
        {order.map((c) => (<div key={c} className="contents"><span className="flex items-center gap-1.5" style={{ color: CLS_META[c].color }}><ClsIcon cls={c} size={16} />{CLS_META[c].label}</span><span className="tabular-nums">{r.counts.w[c]}</span><span className="tabular-nums">{r.counts.b[c]}</span></div>))}
      </div>
    </div>
  );
}
