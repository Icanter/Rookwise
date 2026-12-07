import { Chess } from "chess.js";
import { go, lineEval, type Line } from "../engine/engine";
import { material, parsePgn, parseUci, pvToSan } from "../chess/rules";
import { classify, evalToCp, moveAccuracy, moverWin, winPct, type Cls, type Eval, MATE_CP } from "./scoring";

export type Phase = "opening" | "middlegame" | "endgame";
export interface PlyReview {
  ply: number; san: string; uci: string; color: "w" | "b";
  evalBefore: Eval; evalAfter: Eval; bestUci: string; bestSan: string; bestLine: string[];
  replyUci: string; replySan: string; replyCaptured: string | null;
  loss: number; cls: Cls; acc: number; phase: Phase; clock?: number; winBefore: number; winAfter: number;
}
export interface GameReview {
  version: 1; depth: number; plies: PlyReview[]; accWhite: number; accBlack: number;
  counts: { w: Record<Cls, number>; b: Record<Cls, number> }; notes: Record<number, string>;
}

export const phaseOf = (fen: string, ply: number): Phase => {
  const pieces = fen.split(" ")[0].replace(/[^a-zA-Z]/g, "").replace(/[pPkK]/g, "").length;
  if (pieces <= 6) return "endgame";
  return pieces >= 10 && ply <= 24 ? "opening" : "middlegame";
};

interface PosEval { eval: Eval; lines: Line[]; fen: string }
async function analyse(fen: string, depth: number, cache: Map<string, PosEval>): Promise<PosEval> {
  const hit = cache.get(fen);
  if (hit) return hit;
  const c = new Chess(fen);
  let out: PosEval;
  if (c.isCheckmate()) out = { eval: { cp: c.turn() === "w" ? -MATE_CP : MATE_CP }, lines: [], fen };
  else if (c.isGameOver()) out = { eval: { cp: 0 }, lines: [], fen };
  else {
    const r = await go(fen, { multipv: 2, depth });
    out = { eval: r.lines[0] ? lineEval(r.lines[0], fen) : { cp: 0 }, lines: r.lines, fen };
  }
  cache.set(fen, out);
  return out;
}

export function parseClocks(pgn: string): number[] {
  const out: number[] = [];
  for (const m of pgn.matchAll(/\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g)) out.push(+m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]));
  return out;
}

const emptyCounts = (): Record<Cls, number> => ({ brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 });

export interface ReviewOpts { depth?: number; onProgress?: (done: number, total: number) => void; signal?: { cancelled: boolean }; clocks?: number[] }

export async function reviewGame(startFen: string, sans: string[], o: ReviewOpts = {}): Promise<GameReview> {
  const depth = o.depth ?? 14;
  const cache = new Map<string, PosEval>();
  const fens: string[] = [startFen];
  const g = new Chess(startFen);
  const ucis: string[] = [];
  for (const s of sans) { const m = g.move(s); ucis.push(m.from + m.to + (m.promotion ?? "")); fens.push(g.fen()); }

  const A: PosEval[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (o.signal?.cancelled) throw new Error("cancelled");
    A.push(await analyse(fens[i], depth, cache));
    o.onProgress?.(i + 1, fens.length);
  }

  const plies: PlyReview[] = [];
  const counts = { w: emptyCounts(), b: emptyCounts() };
  const accSum = { w: 0, b: 0 }, accN = { w: 0, b: 0 };
  const useClocks = o.clocks && o.clocks.length === sans.length ? o.clocks : undefined;

  for (let i = 0; i < sans.length; i++) {
    const before = A[i], after = A[i + 1];
    const mover = fens[i].split(" ")[1] === "b" ? "b" : "w";
    const bestLine = before.lines[0];
    const bestUci = bestLine?.pv[0] ?? ucis[i];
    const isBest = ucis[i] === bestUci;
    const winBefore = moverWin(before.eval, mover);
    const winAfter = moverWin(after.eval, mover);
    const loss = isBest ? 0 : Math.max(0, winBefore - winAfter);
    const second = before.lines[1];
    const onlyMove = !!second && !!bestLine && winPct(evalToCp(lineEval(bestLine, fens[i])) * (mover === "w" ? 1 : -1)) - winPct(evalToCp(lineEval(second, fens[i])) * (mover === "w" ? 1 : -1)) >= 15;

    const replyUci = after.lines[0]?.pv[0] ?? "";
    let replySan = "", replyCaptured: string | null = null, sacrifice = false;
    if (replyUci) {
      try {
        const c = new Chess(fens[i + 1]);
        const m = c.move(parseUci(replyUci));
        replySan = m.san; replyCaptured = m.captured ?? null;
        sacrifice = material(c.fen(), mover) - material(fens[i], mover) <= -2;
      } catch { /* stale line */ }
    }
    const cls = classify({ loss, isBest, onlyMove, sacrifice, winBefore, winAfter });
    const acc = moveAccuracy(loss);
    counts[mover][cls]++; accSum[mover] += acc; accN[mover]++;
    const bestSan = pvToSan(fens[i], bestLine?.pv ?? [], 1)[0] ?? sans[i];
    plies.push({
      ply: i + 1, san: sans[i], uci: ucis[i], color: mover, evalBefore: before.eval, evalAfter: after.eval,
      bestUci, bestSan, bestLine: pvToSan(fens[i], bestLine?.pv ?? [], 6), replyUci, replySan, replyCaptured,
      loss, cls, acc, phase: phaseOf(fens[i], i + 1), clock: useClocks?.[i], winBefore, winAfter,
    });
  }
  const avg = (c: "w" | "b") => (accN[c] ? accSum[c] / accN[c] : 0);
  return { version: 1, depth, plies, accWhite: avg("w"), accBlack: avg("b"), counts, notes: {} };
}

export async function reviewPgn(pgn: string, o: ReviewOpts = {}) {
  const { startFen, sans } = parsePgn(pgn);
  return reviewGame(startFen, sans, { ...o, clocks: o.clocks ?? parseClocks(pgn) });
}
