import { create } from "zustand";
import { api, errText } from "../../services/tauri";
import { useToast } from "../../components/ui";
import { reviewGame, type GameReview } from "./review";

/** Game reviews run here, outside any page, so they keep going when you switch tabs or pages and
 *  the result is waiting when you come back. One review runs at a time (there is one engine). */
export interface Job { status: "running" | "done" | "error"; done: number; total: number; review?: GameReview; error?: string }
interface S { jobs: Record<string, Job>; busy: boolean }
export const useReviewJobs = create<S>(() => ({ jobs: {}, busy: false }));

export const reviewKey = (startFen: string, sans: string[]) => `${startFen}|${sans.join(" ")}`;
let signal = { cancelled: false };

const patch = (key: string, j: Partial<Job>) => useReviewJobs.setState((s) => ({ jobs: { ...s.jobs, [key]: { ...(s.jobs[key] ?? { status: "running", done: 0, total: 1 }), ...j } } }));

export function cancelReview() { signal.cancelled = true; }

export async function startReview(o: { startFen: string; sans: string[]; clocks?: number[]; gameId?: number; notes?: Record<number, string> }): Promise<void> {
  if (useReviewJobs.getState().busy) return;
  const key = reviewKey(o.startFen, o.sans);
  signal = { cancelled: false };
  useReviewJobs.setState({ busy: true });
  patch(key, { status: "running", done: 0, total: o.sans.length + 1, review: undefined, error: undefined });
  try {
    const r = await reviewGame(o.startFen, o.sans, { depth: 14, signal, clocks: o.clocks, onProgress: (d, t) => patch(key, { done: d, total: t }) });
    r.notes = o.notes ?? {};
    if (o.gameId != null) await api.saveAnalysis(o.gameId, JSON.stringify(r), r.accWhite, r.accBlack);
    patch(key, { status: "done", review: r });
    useToast.getState().show("Review complete");
  } catch (e) {
    const msg = errText(e);
    if (msg === "cancelled") useReviewJobs.setState((s) => { const { [key]: _drop, ...rest } = s.jobs; return { jobs: rest }; });
    else { patch(key, { status: "error", error: msg }); useToast.getState().show(msg, "err"); }
  } finally {
    useReviewJobs.setState({ busy: false });
  }
}
