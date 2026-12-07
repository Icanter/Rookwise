// Pure scoring helpers (no dependencies) so they are trivially unit-testable.
export interface Eval { cp?: number; mate?: number } // always from White's point of view
export const MATE_CP = 10000;

export type Cls = "brilliant" | "great" | "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder";

export function evalToCp(e: Eval): number {
  if (e.mate != null && e.mate !== 0) return (e.mate > 0 ? 1 : -1) * (MATE_CP - Math.min(Math.abs(e.mate), 100));
  return e.cp ?? 0;
}

/** Lichess' win-probability curve: centipawns -> 0..100 for the side the cp favours. */
export function winPct(cp: number): number {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export const moverWin = (e: Eval, mover: "w" | "b") => winPct(evalToCp(e) * (mover === "w" ? 1 : -1));

/** Per-move accuracy from win% lost (Lichess formula). */
export const moveAccuracy = (loss: number) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

export interface ClassifyInput {
  loss: number;       // win% points lost vs the engine's best move (>= 0)
  isBest: boolean;    // played move == engine's first choice
  onlyMove: boolean;  // 2nd-best line is >= 15 win% worse than the best line
  sacrifice: boolean; // mover gives up >= 2 pawns of material net over the next ply
  winBefore: number;  // mover's win% before the move
  winAfter: number;   // mover's win% after the move
}

/**
 * Single set of criteria used everywhere (win% lost, mover's point of view):
 *  Brilliant : best/within 2%, a real sacrifice, and still not lost / not already crushing
 *  Great     : best move that is the only good move (2nd best >= 15% worse) in a position that is not decided
 *  Best      : engine's first choice (or within 0.5%)
 *  Excellent : <= 2%   Good: <= 5%   Inaccuracy: <= 10%   Mistake: <= 20%   Blunder: > 20%
 */
export function classify(i: ClassifyInput): Cls {
  if (i.isBest || i.loss <= 0.5) {
    if (i.sacrifice && i.loss <= 2 && i.winAfter >= 45 && i.winBefore < 97) return "brilliant";
    if (i.isBest && i.onlyMove && i.winBefore > 10 && i.winBefore < 90) return "great";
    return "best";
  }
  if (i.loss <= 2) return i.sacrifice && i.winAfter >= 45 && i.winBefore < 97 ? "brilliant" : "excellent";
  if (i.loss <= 5) return "good";
  if (i.loss <= 10) return "inaccuracy";
  if (i.loss <= 20) return "mistake";
  return "blunder";
}

export const CLS_META: Record<Cls, { label: string; color: string; sym: string }> = {
  brilliant: { label: "Brilliant", color: "#22d3ee", sym: "!!" },
  great: { label: "Great", color: "#60a5fa", sym: "!" },
  best: { label: "Best", color: "#4ade80", sym: "★" },
  excellent: { label: "Excellent", color: "#86efac", sym: "✓" },
  good: { label: "Good", color: "#a3e635", sym: "" },
  inaccuracy: { label: "Inaccuracy", color: "#facc15", sym: "?!" },
  mistake: { label: "Mistake", color: "#fb923c", sym: "?" },
  blunder: { label: "Blunder", color: "#f87171", sym: "??" },
};

export function fmtEval(e: Eval): string {
  if (e.mate != null && e.mate !== 0) return `${e.mate > 0 ? "" : "-"}M${Math.abs(e.mate)}`;
  const v = (e.cp ?? 0) / 100;
  return (v > 0 ? "+" : "") + v.toFixed(2);
}
