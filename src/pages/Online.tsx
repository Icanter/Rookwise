import { useEffect, useMemo, useState } from "react";
import { Board } from "../features/chess/Board";
import { MoveList } from "../features/chess/MoveList";
import { replay as replayMoves } from "../features/online/model";
import { canAbort, clockNow, drawState, fmtMinutes, isLive, boardAllowed, BOARD_LIMIT_NOTE, PRESETS, resultText, snapIncrement, shownFen, shownLast, snapMinutes, SPEED_LABEL, speedOf, turnOf, type LiveGame, type Side } from "../features/online/model";
import { useOnline } from "../features/online/online";
import { usePrefs } from "../stores/prefs";
import { useNav } from "../stores/nav";
import { api, errText } from "../services/tauri";
import { BoardBox, Card, Split, useHotkeys, useToast } from "../components/ui";
import { fmtClock } from "../utils/misc";
import { ChessComPanel } from "../features/chesscom/ChessComPanel";

type Platform = "lichess" | "chesscom";
const PLATFORM_KEY = "online.platform";

function PlatformSwitch({ value, onChange }: { value: Platform; onChange: (p: Platform) => void }) {
  const items: [Platform, string, string][] = [["lichess", "Lichess", "Play inside ROOKWISE"], ["chesscom", "Chess.com", "Plays on chess.com"]];
  return (
    <div role="radiogroup" aria-label="Platform" className="grid grid-cols-2 gap-2 max-w-md">
      {items.map(([id, label, sub]) => (
        <button key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)}
          className={`tile !py-2.5 !items-start !gap-0 px-3 text-left ${value === id ? "tile-on" : ""}`}>
          <span className="font-semibold">{label}</span><span className="muted text-xs">{sub}</span>
        </button>
      ))}
    </div>
  );
}

export default function Online() {
  const game = useOnline((s) => s.game);
  const live = useOnline((s) => !!s.game && isLive(s.game.status));
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [platform, setPlatform] = useState<Platform>(() => { try { return localStorage.getItem(PLATFORM_KEY) === "chesscom" ? "chesscom" : "lichess"; } catch { return "lichess"; } });
  const pick = (p: Platform) => { setPlatform(p); try { localStorage.setItem(PLATFORM_KEY, p); } catch { /* ignore */ } };
  useEffect(() => { api.lichessTokenPresent().then(setSignedIn).catch(() => setSignedIn(false)); }, []);
  useEffect(() => { if (signedIn) void useOnline.getState().start(); }, [signedIn]);

  const sw = <PlatformSwitch value={platform} onChange={pick} />;
  if (platform === "chesscom") {
    return (
      <div className="h-full overflow-auto p-6">
        <div className="max-w-3xl mx-auto grid gap-4">
          <h1 className="h1">Online play</h1>
          {sw}
          {live && <div className="card !p-4 flex items-center justify-between gap-3"><span className="text-[13px]">A Lichess game is in progress.</span><button className="btn" onClick={() => pick("lichess")}>Back to game</button></div>}
          <ChessComPanel />
        </div>
      </div>
    );
  }
  if (signedIn === null) return <div className="p-6 muted">Loading...</div>;
  if (!signedIn) return <NeedLogin sw={sw} />;
  return game ? <GameScreen g={game} /> : <Lobby sw={sw} />;
}

function NeedLogin({ sw }: { sw: React.ReactNode }) {
  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-3xl mx-auto grid gap-4">
        <h1 className="h1">Online play</h1>
        {sw}
        <Card title="Sign in with Lichess">
          <p className="help">Live play needs a Lichess sign-in (a username link is not enough). Sign in from Settings, then come back.</p>
          <div className="mt-4"><button className="btn" onClick={() => useNav.getState().go("settings")}>Open Settings</button></div>
        </Card>
      </div>
    </div>
  );
}

function Lobby({ sw }: { sw: React.ReactNode }) {
  const { conn, connMsg, seeking, seekMsg } = useOnline();
  const initTc = useNav.getState().params?.tc as [number, number] | undefined;
  const [rated, setRated] = useState(false);
  const [color, setColor] = useState<"random" | "white" | "black">("random");
  const [tc, setTc] = useState<[number, number]>(initTc ?? [5, 3]);
  const [custom, setCustom] = useState({ m: String(initTc?.[0] ?? 5), i: String(initTc?.[1] ?? 3) });
  const seg = (on: boolean) => `btn ${on ? "tile-on" : ""}`;
  const speed = speedOf(tc[0], tc[1]);
  const find = () => void useOnline.getState().seek({ minutes: tc[0], increment: tc[1], rated, color });

  return (
    <div className="h-full overflow-auto p-6">
      <div className="max-w-3xl mx-auto grid gap-4">
        <h1 className="h1">Online play</h1>
        {sw}
        <Card title="Play on Lichess" right={<span className={`text-xs ${conn === "on" ? "text-good" : conn === "error" ? "text-bad" : "muted"}`}>{conn === "on" ? "Connected" : conn === "error" ? "Not connected" : "Connecting..."}</span>}>
          {conn === "error" && (
            <div className="mb-3 text-bad text-[13px] leading-relaxed">
              {connMsg ?? "Could not connect to Lichess."}
              <span className="ml-2"><button className="btn px-2 py-0.5" onClick={() => void useOnline.getState().start()}>Retry</button> <button className="btn px-2 py-0.5" onClick={() => useNav.getState().go("settings")}>Settings</button></span>
            </div>
          )}
          <div className="grid gap-3">
            <div className="flex gap-2 items-center flex-wrap"><span className="muted w-20">Mode</span>
              <button className={seg(!rated)} disabled={seeking} onClick={() => setRated(false)}>Casual</button>
              <button className={seg(rated)} disabled={seeking} onClick={() => setRated(true)}>Rated</button>
            </div>
            <div className="flex gap-2 items-center flex-wrap"><span className="muted w-20">You play</span>
              {([["random", "Random"], ["white", "White"], ["black", "Black"]] as const).map(([v, l]) => <button key={v} className={seg(color === v)} disabled={seeking} onClick={() => setColor(v)}>{l}</button>)}
            </div>
            <div className="flex gap-2 items-center flex-wrap"><span className="muted w-20">Time</span>
              {PRESETS.map(([m, i]) => <button key={`${m}+${i}`} className={seg(tc[0] === m && tc[1] === i)} disabled={seeking} onClick={() => { setTc([m, i]); setCustom({ m: String(m), i: String(i) }); }}>{fmtMinutes(m)}+{i} <span className="muted text-xs">{SPEED_LABEL[speedOf(m, i)]}</span></button>)}
            </div>
            <div className="flex gap-2 items-center flex-wrap"><span className="muted w-20">Custom</span>
              <input aria-label="Minutes" className="input w-20" value={custom.m} disabled={seeking} onChange={(e) => setCustom({ ...custom, m: e.target.value })} /> min +
              <input aria-label="Increment seconds" className="input w-20" value={custom.i} disabled={seeking} onChange={(e) => setCustom({ ...custom, i: e.target.value })} /> sec
              <button className="btn" disabled={seeking} onClick={() => { const m = snapMinutes(parseFloat(custom.m)), i = snapIncrement(parseInt(custom.i) || 0); if (m === 0 && i === 0) return; setTc([m, i]); setCustom({ m: String(m), i: String(i) }); }}>Use</button>
            </div>
          </div>
          <div className="mt-5 flex items-center gap-3 flex-wrap">
            {seeking ? (
              <>
                <span className="font-medium">Looking for an opponent ({fmtMinutes(tc[0])}+{tc[1]}, {rated ? "rated" : "casual"})...</span>
                <button className="btn" onClick={() => void useOnline.getState().cancelSeek()}>Cancel</button>
              </>
            ) : (
              <button className="btn btn-primary px-6 py-2" disabled={conn === "error" || !boardAllowed(tc[0], tc[1])} onClick={find}>Find opponent</button>
            )}
            <span className="muted text-xs">{boardAllowed(tc[0], tc[1]) ? `${SPEED_LABEL[speed]} · standard chess` : BOARD_LIMIT_NOTE}</span>
          </div>
          {seekMsg && <div className="text-bad text-[13px] mt-3 leading-relaxed">{seekMsg}</div>}
        </Card>
        <Card title="Fair play">
          <p className="help">No engine, hints or explorer during live games, as Lichess requires. Finished games are imported automatically.</p>
        </Card>
      </div>
    </div>
  );
}

function GameScreen({ g }: { g: LiveGame }) {
  const prefs = usePrefs();
  const banner = useOnline((s) => s.banner);
  const [now, setNow] = useState(() => performance.now());
  const [flip, setFlip] = useState(false);
  const [view, setView] = useState<number | null>(null); // null = follow the live position
  const [confirmResign, setConfirmResign] = useState(false);
  useEffect(() => { const id = setInterval(() => setNow(performance.now()), 200); return () => clearInterval(id); }, []);
  useEffect(() => { if (!confirmResign) return; const t = setTimeout(() => setConfirmResign(false), 4000); return () => clearTimeout(t); }, [confirmResign]);

  const live = isLive(g.status);
  const turn = turnOf(g);
  const clocks = clockNow(g, now);
  const atLive = view === null || view >= g.sans.length;
  const shown = useMemo(() => {
    if (atLive) return { fen: shownFen(g), last: shownLast(g) };
    try { const r = replayMoves(g.startFen, g.moves.slice(0, view!)); return { fen: r.fen, last: r.last }; } catch { return { fen: g.fen, last: g.last }; }
  }, [g, view, atLive]);
  const orient: Side = (g.me === "w") !== flip ? "w" : "b";
  const myTurn = live && turn === g.me && !g.pending;
  const draw = drawState(g);
  const done = resultText(g);

  useHotkeys({
    arrowleft: () => setView((v) => Math.max(0, (v ?? g.sans.length) - 1)),
    arrowright: () => setView((v) => (v === null || v + 1 >= g.sans.length ? null : v + 1)),
    f: () => setFlip((x) => !x),
  }, [g.sans.length]);

  const bar = (c: Side) => {
    const p = c === "w" ? g.white : g.black;
    const label = `${p.title ? p.title + " " : ""}${p.name}${p.rating ? ` (${p.rating}${p.provisional ? "?" : ""})` : ""}${c === g.me ? " - you" : ""}`;
    return (
      <div className={`flex items-center justify-between gap-3 px-3 py-2 rounded-md border ${live && turn === c ? "border-accent bg-raised" : "border-line bg-panel"}`}>
        <span className="font-medium truncate">{label}</span>
        <span className={`font-mono text-lg tabular-nums ${live && clocks[c] < 10000 ? "text-bad" : ""}`}>{fmtClock(clocks[c])}</span>
      </div>
    );
  };
  const top: Side = orient === "w" ? "b" : "w";
  const opp = g.me === "w" ? g.black : g.white;
  const me = g.me === "w" ? g.white : g.black;
  const go = useNav.getState().go;

  return (
    <Split storeKey="online" swap={prefs.boardSide === "right"} side={<>
      <Card title="Opponent" right={<span className="muted text-xs border border-line rounded px-1.5 py-0.5">Lichess</span>}>
        <div className="flex items-center gap-3">
          <div aria-hidden="true" className="w-12 h-12 rounded-md bg-raised border border-line grid place-items-center text-xl font-semibold uppercase">{opp.name[0] ?? "?"}</div>
          <div className="min-w-0">
            <div className="font-semibold truncate">{opp.title && <span className="text-accent mr-1.5">{opp.title}</span>}{opp.name}</div>
            <div className="muted text-[13px] tabular-nums">{opp.rating ? <>Rating {opp.rating}{opp.provisional ? "?" : ""}</> : "Unrated"} · plays {g.me === "w" ? "Black" : "White"}</div>
            <div className="text-xs flex items-center gap-1.5 mt-0.5"><span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${!live ? "bg-muted" : g.gone ? "bg-warn" : "bg-good"}`} /><span className={!live ? "muted" : g.gone ? "text-warn" : "text-good"}>{!live ? "Game over" : g.gone ? "Disconnected" : "Connected"}</span></div>
          </div>
        </div>
        <div className="muted text-[13px] mt-3 tabular-nums">You: {me.name}{me.rating ? ` (${me.rating}${me.provisional ? "?" : ""})` : ""}</div>
      </Card>
      <Card title="Game" right={<span className="muted text-xs">{SPEED_LABEL[g.speed] ?? g.speed} · {g.rated ? "Rated" : "Casual"}</span>}>
        {live
          ? <div className={`mb-2 font-medium ${myTurn ? "text-accent" : "muted"}`}>{g.sans.length === 0 && g.me === "w" ? "Your move - the clock starts after both sides have moved" : myTurn ? "Your move" : "Opponent's move"}</div>
          : <div className="font-semibold text-accent mb-2">{done}</div>}
        {live && g.gone && <div className="text-warn text-xs mb-2">Your opponent has disconnected. If they stay away, you can claim the win on lichess.org.</div>}
        {live && draw.offeredToMe && <div className="text-xs mb-2 text-accent">Your opponent offers a draw.</div>}
        {banner && <div className="text-warn text-xs mb-2">{banner}</div>}
        <MoveList sans={g.sans} cursor={view ?? g.sans.length} onGo={(i) => setView(i >= g.sans.length ? null : i)} startFen={g.startFen} />
        {!atLive && <button className="btn mt-2" onClick={() => setView(null)}>Back to the live position</button>}
      </Card>
      <Card title="Game actions">
        <div className="flex gap-1.5 flex-wrap">
          {live && canAbort(g) && <button className="btn" onClick={() => void useOnline.getState().act("abort")}>Abort</button>}
          {live && !canAbort(g) && <button className={`btn ${confirmResign ? "tile-on" : ""}`} onClick={() => { if (confirmResign) { setConfirmResign(false); void useOnline.getState().act("resign"); } else setConfirmResign(true); }}>{confirmResign ? "Confirm resign" : "Resign"}</button>}
          {live && !canAbort(g) && draw.offeredToMe && <>
            <button className="btn btn-primary" onClick={() => void useOnline.getState().act("draw-yes")}>Accept draw</button>
            <button className="btn" onClick={() => void useOnline.getState().act("draw-no")}>Decline</button>
          </>}
          {live && !canAbort(g) && !draw.offeredToMe && <button className="btn" disabled={draw.offeredByMe} onClick={() => void useOnline.getState().act("draw-yes")}>{draw.offeredByMe ? "Draw offered" : "Offer draw"}</button>}
          <button className="btn" onClick={() => setFlip((x) => !x)}>Flip</button>
          {!live && g.sans.length > 0 && <button className="btn" onClick={() => go("analysis", { fen: g.startFen, sans: g.sans })}>Analyse</button>}
          {!live && <button className="btn btn-primary" onClick={() => useOnline.getState().dismiss()}>New game</button>}
        </div>
        <p className="help mt-3">Engine and hints are off. Analysis opens after the game.</p>
      </Card>
    </>}>
      <div className="grid gap-2">
        <BoardBox size={prefs.boardSize}>
          {bar(top)}
          <div className="aspect-square">
            <Board fen={shown.fen} orientation={orient} movable={atLive && myTurn ? g.me : null} lastMove={shown.last}
              onMove={(from, to, promo) => { void useOnline.getState().move(from + to + (promo ?? "")); return true; }} />
          </div>
          {bar(orient)}
        </BoardBox>
        {!live && <div className="text-center font-semibold">{done}</div>}
      </div>
    </Split>
  );
}
