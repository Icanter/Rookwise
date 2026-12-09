import { Chess } from "chess.js";
import { START_FEN } from "../chess/rules";

/** Pure model of a live Lichess game. No Tauri or React imports, so it is unit-testable. */
export type Side = "w" | "b";
export interface Player { name: string; title?: string; rating?: number; provisional?: boolean; ai?: boolean }
export interface Pending { fen: string; last: { from: string; to: string }; san: string }

export interface LiveGame {
  id: string;
  white: Player;
  black: Player;
  me: Side;
  startFen: string;
  moves: string[]; // UCI, from the server
  sans: string[];
  fen: string; // authoritative position
  last: { from: string; to: string } | null;
  wtime: number; btime: number; winc: number; binc: number; // ms, as of `stamp`
  stamp: number; // performance.now() when the clock values arrived
  status: string;
  winner: Side | null;
  wdraw: boolean; bdraw: boolean;
  rated: boolean;
  speed: string;
  createdAt: number | null; // ms since epoch
  gone: boolean; // opponent has disconnected
  pending: Pending | null; // our own move, shown before the server confirms it
}

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
const sideOf = (s: unknown): Side | null => (s === "white" ? "w" : s === "black" ? "b" : null);

function player(p: any): Player {
  if (p?.aiLevel) return { name: `Stockfish level ${p.aiLevel}`, ai: true };
  return {
    name: String(p?.name ?? p?.id ?? "Anonymous"),
    title: typeof p?.title === "string" ? p.title : undefined,
    rating: typeof p?.rating === "number" ? p.rating : undefined,
    provisional: !!p?.provisional,
  };
}

export const isLive = (status: string) => status === "created" || status === "started";

export function replay(startFen: string, moves: string[]) {
  const c = new Chess(startFen);
  const sans: string[] = [];
  let last: { from: string; to: string } | null = null;
  for (const u of moves) {
    const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });
    sans.push(m.san);
    last = { from: m.from, to: m.to };
  }
  return { fen: c.fen(), sans, last };
}

/** Applies a `gameState` line (also the `state` inside `gameFull`). Unknown or unreplayable input leaves the game as is. */
export function applyState(g: LiveGame, st: any, now: number): LiveGame {
  if (!st || st.type !== "gameState") return g;
  const moves: string[] = typeof st.moves === "string" && st.moves.trim() ? st.moves.trim().split(/\s+/) : [];
  let r: ReturnType<typeof replay>;
  try { r = replay(g.startFen, moves); } catch { return g; }
  return {
    ...g, moves, sans: r.sans, fen: r.fen, last: r.last,
    wtime: num(st.wtime), btime: num(st.btime), winc: num(st.winc), binc: num(st.binc), stamp: now,
    status: typeof st.status === "string" ? st.status : g.status,
    winner: sideOf(st.winner), wdraw: !!st.wdraw, bdraw: !!st.bdraw, pending: null,
  };
}

/** Builds the game from the first line of the game stream. `me` comes from the gameStart event. */
export function fromFull(ev: any, me: Side, now: number): LiveGame | null {
  if (!ev || ev.type !== "gameFull" || typeof ev.id !== "string") return null;
  const startFen = !ev.initialFen || ev.initialFen === "startpos" ? START_FEN : String(ev.initialFen);
  const base: LiveGame = {
    id: ev.id, white: player(ev.white), black: player(ev.black), me, startFen,
    moves: [], sans: [], fen: startFen, last: null, wtime: 0, btime: 0, winc: 0, binc: 0, stamp: now,
    status: "created", winner: null, wdraw: false, bdraw: false, rated: !!ev.rated,
    speed: typeof ev.speed === "string" ? ev.speed : "", createdAt: typeof ev.createdAt === "number" ? ev.createdAt : null,
    gone: false, pending: null,
  };
  return applyState(base, ev.state, now);
}

export const turnOf = (g: Pick<LiveGame, "fen">): Side => (g.fen.split(" ")[1] === "b" ? "b" : "w");

/** Remaining time for both sides at `now`. The clock only runs once both players have moved. */
export function clockNow(g: LiveGame, now: number): { w: number; b: number } {
  const running = isLive(g.status) && g.moves.length >= 2 ? turnOf(g) : null;
  const dt = Math.max(0, now - g.stamp);
  return { w: Math.max(0, g.wtime - (running === "w" ? dt : 0)), b: Math.max(0, g.btime - (running === "b" ? dt : 0)) };
}

const REASONS: Record<string, string> = {
  mate: "Checkmate", resign: "Resignation", stalemate: "Stalemate", timeout: "Player left the game", draw: "Draw",
  outoftime: "Out of time", aborted: "Game aborted", noStart: "Game never started", cheat: "Cheat detected",
  variantEnd: "Variant ending", unknownFinish: "Game finished",
};

export function outcome(g: Pick<LiveGame, "status" | "winner" | "me">) {
  const over = !isLive(g.status);
  const result: "1-0" | "0-1" | "1/2-1/2" | "*" =
    !over ? "*" : g.winner === "w" ? "1-0" : g.winner === "b" ? "0-1" : g.status === "draw" || g.status === "stalemate" ? "1/2-1/2" : "*";
  return { over, result, reason: REASONS[g.status] ?? g.status, youWon: g.winner ? g.winner === g.me : null };
}

export function resultText(g: Pick<LiveGame, "status" | "winner" | "me">): string {
  const o = outcome(g);
  if (!o.over) return "";
  if (g.status === "aborted" || g.status === "noStart") return o.reason;
  return `${o.youWon === null ? "Draw" : o.youWon ? "You won" : "You lost"} - ${o.reason}`;
}

export const drawState = (g: Pick<LiveGame, "me" | "wdraw" | "bdraw">) => ({
  offeredByMe: g.me === "w" ? g.wdraw : g.bdraw,
  offeredToMe: g.me === "w" ? g.bdraw : g.wdraw,
});

/** Lichess only allows aborting before both players have moved. */
export const canAbort = (g: Pick<LiveGame, "status" | "moves">) => isLive(g.status) && g.moves.length < 2;

/** Our own move, applied locally so the board does not snap back while the request is in flight. */
export function withPending(g: LiveGame, uci: string): LiveGame | null {
  try {
    const c = new Chess(g.fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
    return { ...g, pending: { fen: c.fen(), last: { from: m.from, to: m.to }, san: m.san } };
  } catch { return null; }
}
export const shownFen = (g: LiveGame) => g.pending?.fen ?? g.fen;
export const shownLast = (g: LiveGame) => g.pending?.last ?? g.last;

// ---------------------------------------------------------------- seek presets

/** Lichess groups games by estimated duration: initial time + 40 x increment, in seconds. */
export function speedOf(minutes: number, inc: number): string {
  const est = minutes * 60 + 40 * inc;
  return est < 30 ? "ultraBullet" : est < 180 ? "bullet" : est < 480 ? "blitz" : est < 1500 ? "rapid" : "classical";
}
export const SPEED_LABEL: Record<string, string> = { ultraBullet: "UltraBullet", bullet: "Bullet", blitz: "Blitz", rapid: "Rapid", classical: "Classical" };

export function fmtMinutes(m: number): string {
  return m === 0.25 ? "¼" : m === 0.5 ? "½" : m === 0.75 ? "¾" : String(m);
}
export const PRESETS: [number, number][] = [[3, 0], [3, 2], [5, 0], [5, 3], [10, 0], [10, 5], [15, 10], [30, 0]];

/** Increments (seconds) Lichess accepts. Anything else is rejected by the server. */
export const ALLOWED_INCREMENTS = [...Array.from({ length: 21 }, (_, i) => i), 25, 30, 35, 40, 45, 60, 90, 120, 150, 180];
export function snapIncrement(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  return ALLOWED_INCREMENTS.reduce((best, x) => (Math.abs(x - n) < Math.abs(best - n) ? x : best), 0);
}
/** Lichess's Board API (third-party boards) only allows Blitz and slower: estimated duration (minutes*60 + 40*increment) of at least 180 s. */
export const boardAllowed = (minutes: number, increment: number) => minutes * 60 + 40 * increment >= 180;
export const BOARD_LIMIT_NOTE = "Lichess does not allow Bullet in third-party apps. Choose 3+0 or slower.";

/** Initial times Lichess accepts for real-time games (minutes). Anything else is rejected by the server. */
export const ALLOWED_MINUTES = [0, 0.25, 0.5, 0.75, 1, 1.5, ...Array.from({ length: 178 }, (_, i) => i + 2)];
export function snapMinutes(m: number): number {
  if (!Number.isFinite(m) || m < 0) return 0;
  return ALLOWED_MINUTES.reduce((best, x) => (Math.abs(x - m) < Math.abs(best - m) ? x : best), 0);
}
