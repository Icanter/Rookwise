import { Chess, type Move } from "chess.js";
import { useMemo, useRef, useState } from "react";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface Status { over: boolean; result: "1-0" | "0-1" | "1/2-1/2" | "*"; reason: string }

export function statusOf(c: Chess): Status {
  if (c.isCheckmate()) return { over: true, result: c.turn() === "w" ? "0-1" : "1-0", reason: "Checkmate" };
  if (c.isStalemate()) return { over: true, result: "1/2-1/2", reason: "Stalemate" };
  if (c.isInsufficientMaterial()) return { over: true, result: "1/2-1/2", reason: "Insufficient material" };
  if (c.isThreefoldRepetition()) return { over: true, result: "1/2-1/2", reason: "Threefold repetition" };
  if (c.isDraw()) return { over: true, result: "1/2-1/2", reason: "Fifty-move rule" };
  return { over: false, result: "*", reason: "" };
}

export function validFen(fen: string): string | null {
  try { new Chess(fen.trim()); return null; } catch (e) { return e instanceof Error ? e.message : "Invalid FEN"; }
}

export const uciOf = (m: Pick<Move, "from" | "to" | "promotion">) => m.from + m.to + (m.promotion ?? "");

export function parseUci(u: string) {
  return { from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined };
}

/** Converts a UCI line to SAN from a FEN (stops at the first illegal move). */
export function pvToSan(fen: string, pv: string[], max = 8): string[] {
  const c = new Chess(fen);
  const out: string[] = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(c.move(parseUci(u)).san); } catch { break; }
  }
  return out;
}

export const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
/** Material from `side`'s point of view. */
export function material(fen: string, side: "w" | "b"): number {
  let t = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = PIECE_VALUE[ch.toLowerCase()];
    if (v == null) continue;
    t += (ch === ch.toUpperCase() ? 1 : -1) * v * (side === "w" ? 1 : -1);
  }
  return t;
}

export function parsePgn(pgn: string): { startFen: string; sans: string[]; headers: Record<string, string> } {
  const c = new Chess();
  c.loadPgn(pgn);
  const headers = ((c as any).getHeaders?.() ?? (c as any).header?.() ?? {}) as Record<string, string>;
  const hist = c.history();
  const startFen = headers.FEN && headers.SetUp === "1" ? headers.FEN : START_FEN;
  return { startFen, sans: hist, headers };
}

export interface GameMeta { white?: string; black?: string; result?: string; event?: string; timeControl?: string; comments?: Record<number, string> }

export function buildPgn(startFen: string, sans: string[], meta: GameMeta = {}): string {
  const now = new Date();
  const tags: [string, string][] = [
    ["Event", meta.event ?? "ROOKWISE game"], ["Site", "ROOKWISE"],
    ["Date", `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`],
    ["Round", "-"], ["White", meta.white ?? "White"], ["Black", meta.black ?? "Black"], ["Result", meta.result ?? "*"],
  ];
  if (meta.timeControl) tags.push(["TimeControl", meta.timeControl]);
  if (startFen !== START_FEN) tags.push(["SetUp", "1"], ["FEN", startFen]);
  const header = tags.map(([k, v]) => `[${k} "${v.replace(/"/g, "'")}"]`).join("\n");
  const f = startFen.split(" ");
  let num = parseInt(f[5] ?? "1", 10) || 1;
  let turn = f[1] === "b" ? "b" : "w";
  const toks: string[] = [];
  sans.forEach((san, i) => {
    if (turn === "w") toks.push(`${num}.`);
    else if (i === 0) toks.push(`${num}...`);
    toks.push(san);
    const cm = meta.comments?.[i + 1];
    if (cm) toks.push(`{${cm.replace(/[{}]/g, "")}}`);
    if (turn === "b") num++;
    turn = turn === "w" ? "b" : "w";
  });
  toks.push(meta.result ?? "*");
  return `${header}\n\n${toks.join(" ")}`;
}

function replay(startFen: string, sans: string[], upTo: number) {
  const c = new Chess(startFen);
  for (const s of sans.slice(0, upTo)) c.move(s);
  return c;
}

/** Editable game with undo/redo. Position = replay of `sans` up to `cursor`. State lives in a ref so
 *  play() is synchronous and always sees the latest position (engine replies, fast clicks). */
export function useGame(initialFen = START_FEN) {
  const init = { startFen: initialFen, sans: [] as string[], cursor: 0 };
  const ref = useRef(init);
  const [st, setSt] = useState(init);
  const commit = (n: typeof init) => { ref.current = n; setSt(n); };

  const { chess, last } = useMemo(() => {
    const c = replay(st.startFen, st.sans, st.cursor);
    const h = c.history({ verbose: true });
    return { chess: c, last: (h[h.length - 1] ?? null) as Move | null };
  }, [st]);

  const tryMove = (arg: string | { from: string; to: string; promotion?: string }): Move | null => {
    const s = ref.current;
    const c = replay(s.startFen, s.sans, s.cursor);
    let mv: Move;
    try { mv = c.move(arg as any); } catch { return null; }
    commit({ ...s, sans: [...s.sans.slice(0, s.cursor), mv.san], cursor: s.cursor + 1 });
    return mv;
  };

  return {
    chess, last, fen: chess.fen(), sans: st.sans, cursor: st.cursor, startFen: st.startFen,
    status: statusOf(chess),
    play: (from: string, to: string, promotion?: string) => tryMove({ from, to, promotion }),
    playSan: (san: string) => tryMove(san),
    undo: () => commit({ ...ref.current, cursor: Math.max(0, ref.current.cursor - 1) }),
    redo: () => commit({ ...ref.current, cursor: Math.min(ref.current.sans.length, ref.current.cursor + 1) }),
    goTo: (i: number) => commit({ ...ref.current, cursor: Math.max(0, Math.min(ref.current.sans.length, i)) }),
    reset: (fen = START_FEN, sans: string[] = [], cursor = 0) => commit({ startFen: fen, sans, cursor }),
    truncate: () => commit({ ...ref.current, sans: ref.current.sans.slice(0, ref.current.cursor) }),
    current: () => ref.current,
  };
}
