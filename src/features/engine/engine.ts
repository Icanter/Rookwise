import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { levelById, usePrefs } from "../../stores/prefs";
import type { Eval } from "../analysis/scoring";

export interface Line { multipv: number; depth: number; cp?: number; mate?: number; nodes: number; nps: number; pv: string[] }
export interface SearchResult { id: number; lines: Line[]; best: string | null }

interface Acc { lines: Map<number, Line>; best?: string | null; done: boolean; resolve?: (r: SearchResult) => void; onInfo?: (l: Line[]) => void }
const searches = new Map<number, Acc>();
let ready: Promise<void> | null = null;

const entry = (id: number): Acc => {
  let a = searches.get(id);
  if (!a) searches.set(id, (a = { lines: new Map(), done: false }));
  return a;
};
const sorted = (a: Acc) => [...a.lines.values()].sort((x, y) => x.multipv - y.multipv);

let listening: Promise<void> | null = null;

/** Registered once for the app's lifetime; a restart must not stack duplicate listeners. */
function attachListeners(): Promise<void> {
  listening ??= (async () => {
    await listen<Line & { id: number }>("engine-info", (e) => {
      const { id, ...line } = e.payload;
      const a = entry(id);
      a.lines.set(line.multipv, line);
      a.onInfo?.(sorted(a));
    });
    await listen<{ id: number; best: string | null }>("engine-best", (e) => {
      const a = entry(e.payload.id);
      a.best = e.payload.best;
      a.done = true;
      a.resolve?.({ id: e.payload.id, lines: sorted(a), best: a.best ?? null });
    });
    await listen("engine-exit", () => {
      ready = null;
      // The process is gone: release anyone still waiting on a search so the UI cannot hang.
      for (const [id, a] of searches) {
        if (a.done) continue;
        a.done = true;
        a.resolve?.({ id, lines: sorted(a), best: null });
      }
    });
  })().catch((e) => { listening = null; throw e; });
  return listening;
}

export function ensureEngine(): Promise<void> {
  ready ??= (async () => {
    await attachListeners();
    await invoke("engine_start", { path: usePrefs.getState().enginePath || null });
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export interface GoOpts { multipv?: number; depth?: number; movetimeMs?: number; levelId?: string; onInfo?: (lines: Line[]) => void }

/** Runs one search; resolves when the engine reports bestmove (also when superseded by a newer search). */
export async function go(fen: string, o: GoOpts = {}): Promise<SearchResult> {
  await ensureEngine();
  const level = levelById(o.levelId ?? "max");
  const options = o.levelId ? level.opts.map((p) => [p[0], p[1]]) : [["UCI_LimitStrength", "false"], ["Skill Level", "20"]];
  const id = await invoke<number>("engine_go", { fen, multipv: o.multipv ?? 1, depth: o.depth, movetimeMs: o.movetimeMs, options });
  const a = entry(id);
  a.onInfo = o.onInfo;
  if (a.lines.size) o.onInfo?.(sorted(a));
  const res = await new Promise<SearchResult>((resolve) => {
    if (a.done) resolve({ id, lines: sorted(a), best: a.best ?? null });
    else a.resolve = resolve;
  });
  searches.delete(id);
  return res;
}

export const stopEngine = () => invoke("engine_stop").catch(() => {});

/** UCI scores are from the side to move; convert to White's point of view. */
export function lineEval(line: Pick<Line, "cp" | "mate">, fen: string): Eval {
  const s = fen.split(" ")[1] === "b" ? -1 : 1;
  return line.mate != null ? { mate: line.mate * s } : { cp: (line.cp ?? 0) * s };
}
