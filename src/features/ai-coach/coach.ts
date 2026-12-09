import { Chess } from "chess.js";
import { api } from "../../services/tauri";
import type { GameReview, PlyReview } from "../analysis/review";
import { CLS_META, fmtEval } from "../analysis/scoring";
import { PIECE_VALUE, parseUci } from "../chess/rules";

export type Level = "beginner" | "intermediate" | "advanced";
const NAME: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

/** Detects simple tactical motifs for the engine's best move (fork / mate / winning capture / check). */
export function motifs(fenBefore: string, bestUci: string): string[] {
  const out: string[] = [];
  try {
    const c = new Chess(fenBefore);
    const m = c.move(parseUci(bestUci));
    if (m.san.endsWith("#")) out.push("checkmate");
    else if (m.san.endsWith("+")) out.push("check");
    if (m.captured && PIECE_VALUE[m.captured] >= 3) out.push(`wins a ${NAME[m.captured]}`);
    // fork: moved piece attacks >= 2 valuable targets (or gives check + attacks a piece)
    const f = c.fen().split(" ");
    f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-";
    const probe = new Chess(f.join(" "));
    const targets = probe.moves({ square: m.to as any, verbose: true }).filter((x) => x.captured && PIECE_VALUE[x.captured] >= 3).length + (m.san.endsWith("+") ? 1 : 0);
    if (targets >= 2) out.push("fork");
  } catch { /* probe position may be illegal; ignore */ }
  return out;
}

export function explainPly(p: PlyReview, fenBefore: string, level: Level): string {
  const meta = CLS_META[p.cls];
  const mover = p.color === "w" ? "White" : "Black";
  const lines: string[] = [];
  const moverEval = (e: PlyReview["evalBefore"]) => fmtEval({ cp: e.cp != null ? e.cp * (p.color === "w" ? 1 : -1) : undefined, mate: e.mate != null ? e.mate * (p.color === "w" ? 1 : -1) : undefined });
  const good = ["brilliant", "great", "best", "excellent", "good"].includes(p.cls);

  if (good) {
    const mo = motifs(fenBefore, p.uci);
    lines.push(`${p.san} is ${meta.label.toLowerCase()}.` + (p.cls === "best" || p.cls === "great" || p.cls === "brilliant" ? " It matches the engine's top choice." : ` The engine slightly prefers ${p.bestSan}.`));
    if (p.cls === "great") lines.push("It was the only move that kept the position healthy.");
    if (p.cls === "brilliant") lines.push("It gives up material but the engine confirms the compensation is real.");
    if (mo.length) lines.push(`Idea: ${mo.join(", ")}.`);
  } else {
    lines.push(`${p.san} is a${/^[aeiou]/.test(meta.label.toLowerCase()) ? "n" : ""} ${meta.label.toLowerCase()}.`);
    const wasMate = p.evalBefore.mate != null && p.evalBefore.mate * (p.color === "w" ? 1 : -1) > 0;
    const allowsMate = p.evalAfter.mate != null && p.evalAfter.mate * (p.color === "w" ? 1 : -1) < 0;
    if (wasMate) lines.push(`You had a forced checkmate (${p.bestSan} started it) and this lets it slip.`);
    else if (allowsMate) lines.push(`It allows a forced checkmate: after ${p.replySan} the attack cannot be stopped.`);
    else if (p.replyCaptured && PIECE_VALUE[p.replyCaptured] >= 3) lines.push(`It leaves a piece hanging: ${p.replySan} wins your ${NAME[p.replyCaptured]}.`);
    else if (p.replyCaptured) lines.push(`${p.replySan} then wins a ${NAME[p.replyCaptured]}.`);
    const mo = motifs(fenBefore, p.bestUci);
    lines.push(`Better was ${p.bestSan}${mo.length ? ` (${mo.join(", ")})` : ""}.`);
    if (level === "beginner") lines.push(`Before you move, ask: what can my opponent capture or attack after this?`);
  }
  if (level !== "beginner") lines.push(`Evaluation for ${mover}: ${moverEval(p.evalBefore)} before, ${moverEval(p.evalAfter)} after (${p.winBefore.toFixed(0)}% to ${p.winAfter.toFixed(0)}% winning chances).`);
  if (level === "advanced" && p.bestLine.length > 1) lines.push(`Engine line: ${p.bestLine.join(" ")}.`);
  return lines.join(" ");
}

export function gameReport(review: GameReview, white: string, black: string): string {
  const w = review.counts.w, b = review.counts.b;
  const errs = (c: typeof w) => c.inaccuracy + c.mistake + c.blunder;
  const worst = [...review.plies].sort((x, y) => y.loss - x.loss).slice(0, 3);
  const phaseErr: Record<string, number> = {};
  review.plies.forEach((p) => { if (p.loss > 10) phaseErr[p.phase] = (phaseErr[p.phase] ?? 0) + 1; });
  const weakest = Object.entries(phaseErr).sort((a, b2) => b2[1] - a[1])[0];
  return [
    `${white} accuracy ${review.accWhite.toFixed(1)}% (${w.blunder} blunders, ${w.mistake} mistakes, ${w.inaccuracy} inaccuracies).`,
    `${black} accuracy ${review.accBlack.toFixed(1)}% (${b.blunder} blunders, ${b.mistake} mistakes, ${b.inaccuracy} inaccuracies).`,
    `Total errors: ${errs(w) + errs(b)}. Biggest swings: ${worst.map((p) => `${Math.ceil(p.ply / 2)}${p.color === "w" ? "." : "..."}${p.san} (-${p.loss.toFixed(0)}%)`).join(", ")}.`,
    weakest ? `Most errors came in the ${weakest[0]} (${weakest[1]}).` : "No phase stood out with errors.",
  ].join("\n");
}

const SYSTEM = (level: Level) =>
  `You are a friendly, precise chess coach for a ${level} player. The engine data you are given (Stockfish evaluations, best moves, classifications) is ground truth: never contradict it or invent evaluations or variations. Explain in plain language, concisely (under 200 words), and name concrete squares and pieces. If something is not in the data, say you cannot tell.`;

export async function askAI(level: Level, question: string, context: string): Promise<string> {
  return api.coachAsk(SYSTEM(level), `Position/game data:\n${context}\n\nQuestion: ${question}`);
}

/** Move explanation only: free keyless AI (or your own key if saved). Falls back to the offline explanation on any failure. */
export async function explainMoveAI(level: Level, question: string, context: string, fallback: string, hasKey: boolean, freeOn: boolean): Promise<{ text: string; source: "key" | "free" | "offline" }> {
  const prompt = `Position/game data:\n${context}\n\nQuestion: ${question}`;
  try {
    if (hasKey) return { text: await api.coachAsk(SYSTEM(level), prompt), source: "key" };
    if (freeOn) return { text: await api.coachFree(SYSTEM(level), prompt), source: "free" };
  } catch { /* use the offline explanation below */ }
  return { text: fallback, source: "offline" };
}
