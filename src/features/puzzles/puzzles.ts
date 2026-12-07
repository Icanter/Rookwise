import { api } from "../../services/tauri";
import { dayNumber } from "../../utils/misc";

export interface Puzzle { id: string; fen: string; moves: string[]; rating: number; themes: string[] }
let cache: Puzzle[] | null = null;

/** Loads public/puzzles.json (Lichess puzzle database subset built by scripts/build-data.mjs). */
export async function loadPuzzles(): Promise<Puzzle[]> {
  if (cache) return cache;
  try {
    const r = await fetch("/puzzles.json");
    if (!r.ok) throw new Error("missing");
    const raw = (await r.json()) as [string, string, string, number, string][];
    cache = raw.map(([id, fen, mv, rating, th]) => ({ id, fen, moves: mv.split(" "), rating, themes: th.split(" ") }));
  } catch { cache = []; }
  return cache;
}

export interface PuzzleState {
  rating: number; peak: number; solved: number; failed: number; streak: number; bestStreak: number;
  saved: string[]; seen: string[]; rushBest: number; survivalBest: number; history: { t: number; r: number }[];
}
export const DEFAULT_STATE: PuzzleState = { rating: 1200, peak: 1200, solved: 0, failed: 0, streak: 0, bestStreak: 0, saved: [], seen: [], rushBest: 0, survivalBest: 0, history: [] };
export const loadState = () => api.kvGet<PuzzleState>("puzzle.state", DEFAULT_STATE).then((s) => ({ ...DEFAULT_STATE, ...s }));
export const saveState = (s: PuzzleState) => api.kvSet("puzzle.state", s);

export function applyResult(s: PuzzleState, puzzleRating: number, ok: boolean): PuzzleState {
  const exp = 1 / (1 + Math.pow(10, (puzzleRating - s.rating) / 400));
  const rating = Math.round(s.rating + 24 * ((ok ? 1 : 0) - exp));
  const streak = ok ? s.streak + 1 : 0;
  return {
    ...s, rating, peak: Math.max(s.peak, rating), solved: s.solved + (ok ? 1 : 0), failed: s.failed + (ok ? 0 : 1),
    streak, bestStreak: Math.max(s.bestStreak, streak), history: [...s.history.slice(-199), { t: Date.now(), r: rating }],
  };
}

export function pick(list: Puzzle[], opts: { rating: number; spread?: number; theme?: string; seen?: string[]; saved?: string[]; onlySaved?: boolean }): Puzzle | null {
  const spread = opts.spread ?? 150;
  let pool = list;
  if (opts.onlySaved) pool = list.filter((p) => opts.saved?.includes(p.id));
  if (opts.theme && opts.theme !== "any") pool = pool.filter((p) => p.themes.includes(opts.theme!));
  let near = pool.filter((p) => Math.abs(p.rating - opts.rating) <= spread && !opts.seen?.includes(p.id));
  if (!near.length) near = pool.filter((p) => Math.abs(p.rating - opts.rating) <= spread * 3);
  if (!near.length) near = pool;
  return near.length ? near[Math.floor(Math.random() * near.length)] : null;
}

export const dailyPuzzle = (list: Puzzle[]) => (list.length ? list[(dayNumber() * 2654435761) % list.length >>> 0] ?? list[0] : null);

export const THEMES = ["any", "mateIn1", "mateIn2", "mateIn3", "fork", "pin", "skewer", "discoveredAttack", "hangingPiece", "backRankMate", "endgame", "middlegame", "opening", "sacrifice", "deflection", "trappedPiece", "advantage"];
