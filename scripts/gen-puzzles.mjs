// Generates public/puzzles.json: forced-mate puzzles (mate in 1, 2 and 3) found by searching positions
// from semi-random games with chess.js. Every puzzle has exactly one solution move at each of your turns.
// This needs no download. For the much larger Lichess database subset run `node scripts/build-data.mjs`.
//   node scripts/gen-puzzles.mjs [--seed 1] [--m1 260] [--m2 260] [--m3 120] [--limit seconds] [--out file]
import { Chess } from "chess.js";
import { writeFileSync, statSync } from "node:fs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? +process.argv[i + 1] : d; };
let seed = arg("seed", 1) >>> 0;
const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const OUT = process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "public/puzzles.json";
const LIMIT = arg("limit", 420) * 1000;
const want = { 1: arg("m1", 260), 2: arg("m2", 260), 3: arg("m3", 120) };
const got = { 1: 0, 2: 0, 3: 0 };
const uci = (m) => m.from + m.to + (m.promotion ?? "");
const isCheck = (m) => m.san.endsWith("+") || m.san.endsWith("#");

/** Solver moves (side to move) that force checkmate within n of their own moves. */
function mateMoves(ch, n, checksOnly) {
  const out = [];
  for (const m of ch.moves({ verbose: true })) {
    if (checksOnly && !isCheck(m)) continue;
    ch.move(m);
    let ok = false;
    if (ch.isCheckmate()) ok = true;
    else if (n > 1 && !ch.isGameOver()) {
      const replies = ch.moves({ verbose: true });
      ok = replies.length > 0;
      for (const r of replies) {
        if (!ok) break;
        ch.move(r);
        ok = mateMoves(ch, n - 1, true).length > 0;
        ch.undo();
      }
    }
    ch.undo();
    if (ok) out.push(m);
  }
  return out;
}

function themesFor(ch, total) {
  // `ch` is the final position (checkmate). Loser = side to move.
  const t = ["mateIn" + total, "mate", total === 1 ? "oneMove" : total === 2 ? "short" : "long"];
  const last = ch.history({ verbose: true }).at(-1);
  const loser = ch.turn();
  const board = ch.board();
  let kr = 0, kc = 0;
  board.forEach((row, r) => row.forEach((p, c) => { if (p && p.type === "k" && p.color === loser) { kr = r; kc = c; } }));
  let around = 0, own = 0;
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const r = kr + dr, c = kc + dc;
    if (r < 0 || r > 7 || c < 0 || c > 7) continue;
    around++;
    const p = board[r][c];
    if (p && p.color === loser) own++;
  }
  const backRank = loser === "w" ? kr === 7 : kr === 0;
  if (backRank && (last.piece === "r" || last.piece === "q") && last.to[1] === (loser === "w" ? "1" : "8") && own >= around - 3 && own >= 2) t.push("backRankMate");
  if (last.piece === "n" && own === around) t.push("smotheredMate");
  if (last.piece === "q") t.push("queenMate");
  const pieces = board.flat().filter(Boolean).length;
  t.push(pieces <= 8 ? "endgame" : pieces >= 26 ? "opening" : "middlegame");
  return t;
}

/** Builds the solution line for the side to move, or null if any solver step is not unique. */
function solve(ch, n) {
  const c = new Chess(ch.fen());
  const line = [];
  let k = n;
  while (k >= 1) {
    const ms = mateMoves(c, k, k >= 2);
    if (ms.length !== 1) return null;
    // the shortest mate must be exactly k (no faster mate hiding)
    if (k > 1 && mateMoves(c, k - 1, k - 1 >= 2).length) return null;
    line.push(uci(ms[0])); c.move(ms[0]);
    if (c.isCheckmate()) return { line, final: c };
    // opponent defends as long as possible
    let best = null, bestK = -1;
    for (const r of c.moves({ verbose: true })) {
      c.move(r);
      let rem = 1;
      while (rem < k && mateMoves(c, rem, rem >= 2).length === 0) rem++;
      c.undo();
      if (rem > bestK) { bestK = rem; best = r; }
    }
    if (!best) return null;
    line.push(uci(best)); c.move(best);
    k--;
  }
  return null;
}

const seen = new Set();
const puzzles = [];
function tryPosition(ch, prevFen, prevMove, kind) {
  const need = kind;
  if (got[need] >= want[need]) return;
  const ms = mateMoves(ch, need, need >= 2);
  if (ms.length !== 1) return;
  if (need > 1 && mateMoves(ch, need - 1, need - 1 >= 2).length) return;
  const sol = solve(ch, need);
  if (!sol) return;
  if (seen.has(prevFen)) return;
  seen.add(prevFen);
  const base = need === 1 ? 600 : need === 2 ? 1050 : 1500;
  const span = need === 1 ? 350 : need === 2 ? 450 : 450;
  const complexity = Math.min(1, Math.max(0, (ch.board().flat().filter(Boolean).length - 6) / 26));
  const rating = Math.round(base + span * (0.65 * rnd() + 0.35 * complexity));
  const id = "rw" + String(puzzles.length + 1).padStart(4, "0");
  puzzles.push([id, prevFen, [prevMove, ...sol.line].join(" "), rating, themesFor(sol.final, need).join(" ")]);
  got[need]++;
}

const t0 = Date.now();
let games = 0;
while ((got[1] < want[1] || got[2] < want[2] || got[3] < want[3]) && Date.now() - t0 < LIMIT) {
  games++;
  const ch = new Chess();
  for (let ply = 0; ply < 90 && !ch.isGameOver(); ply++) {
    const ms = ch.moves({ verbose: true });
    // prefer captures and checks so that games reach sharp, open positions
    const pool = ms.filter((m) => m.captured || isCheck(m));
    const m = pool.length && rnd() < 0.8 ? pool[Math.floor(rnd() * pool.length)] : ms[Math.floor(rnd() * ms.length)];
    const prevFen = ch.fen();
    ch.move(m);
    if (ply < 14 || ch.isGameOver()) continue;
    const prev = uci(m);
    if (got[1] < want[1]) tryPosition(ch, prevFen, prev, 1);
    if (got[2] < want[2] && rnd() < 0.7) tryPosition(ch, prevFen, prev, 2);
    if (got[3] < want[3] && rnd() < 0.15) tryPosition(ch, prevFen, prev, 3);
  }
}
puzzles.sort((a, b) => a[3] - b[3]);
writeFileSync(OUT, JSON.stringify(puzzles));
console.log(`puzzles.json: ${puzzles.length} puzzles (mate in 1: ${got[1]}, 2: ${got[2]}, 3: ${got[3]}) from ${games} games, ${(statSync(OUT).size / 1024).toFixed(0)} KB, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
