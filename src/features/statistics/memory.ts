import type { GameRow } from "../../services/tauri";
import type { GameReview, Phase } from "../analysis/review";
import type { Page } from "../../stores/nav";

export interface Rec { title: string; detail: string; page: Page; params?: any }
export interface Memory {
  analyzedGames: number;
  accuracy: { t: number; acc: number }[];
  phases: Record<Phase, { moves: number; errors: number; blunders: number }>;
  openings: { name: string; games: number; errors: number; moves: number }[];
  pieces: Record<string, { moves: number; errors: number }>;
  lowClock: { moves: number; errors: number };
  mostPlayed: { name: string; games: number }[];
  recs: Rec[];
}

const isErr = (loss: number) => loss > 10;
export function buildMemory(rows: GameRow[]): Memory {
  const m: Memory = {
    analyzedGames: 0, accuracy: [], phases: { opening: { moves: 0, errors: 0, blunders: 0 }, middlegame: { moves: 0, errors: 0, blunders: 0 }, endgame: { moves: 0, errors: 0, blunders: 0 } },
    openings: [], pieces: {}, lowClock: { moves: 0, errors: 0 }, mostPlayed: [], recs: [],
  };
  const op = new Map<string, { games: number; errors: number; moves: number }>();
  const played = new Map<string, number>();
  for (const g of rows) {
    if (g.opening && g.user_color) played.set(g.opening, (played.get(g.opening) ?? 0) + 1);
    if (!g.analysis_json || !g.user_color) continue;
    let rv: GameReview;
    try { rv = JSON.parse(g.analysis_json); } catch { continue; }
    const c = g.user_color === "white" ? "w" : "b";
    m.analyzedGames++;
    m.accuracy.push({ t: g.played_at, acc: c === "w" ? rv.accWhite : rv.accBlack });
    const o = op.get(g.opening || "Unknown") ?? { games: 0, errors: 0, moves: 0 };
    o.games++;
    for (const p of rv.plies) {
      if (p.color !== c) continue;
      const ph = m.phases[p.phase];
      ph.moves++;
      const piece = /^[NBRQK]/.test(p.san) ? p.san[0] : p.san.startsWith("O") ? "K" : "P";
      (m.pieces[piece] ??= { moves: 0, errors: 0 }).moves++;
      o.moves++;
      if (p.clock != null && p.clock < 30) m.lowClock.moves++;
      if (isErr(p.loss)) {
        ph.errors++; o.errors++; m.pieces[piece].errors++;
        if (p.cls === "blunder") ph.blunders++;
        if (p.clock != null && p.clock < 30) m.lowClock.errors++;
      }
    }
    op.set(g.opening || "Unknown", o);
  }
  m.accuracy.sort((a, b) => a.t - b.t);
  m.openings = [...op.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.games - a.games);
  m.mostPlayed = [...played.entries()].map(([name, games]) => ({ name, games })).sort((a, b) => b.games - a.games).slice(0, 5);

  if (m.analyzedGames >= 3) {
    const rate = (p: Phase) => (m.phases[p].moves ? m.phases[p].errors / m.phases[p].moves : 0);
    const worst = (["opening", "middlegame", "endgame"] as Phase[]).sort((a, b) => rate(b) - rate(a))[0];
    m.recs.push({ title: `Most errors come in the ${worst}`, detail: `${(rate(worst) * 100).toFixed(0)}% of your ${worst} moves lose over 10% winning chances.`, page: "puzzles", params: { theme: worst === "endgame" ? "endgame" : worst } });
    const lo = m.lowClock;
    if (lo.moves >= 10 && lo.errors / lo.moves > 0.25) m.recs.push({ title: "Time trouble costs you points", detail: `${lo.errors} of ${lo.moves} moves played under 30 seconds were errors. Try 5+3 or 10+0 to practise pacing.`, page: "play" });
    const hangs = m.pieces["N"] && m.pieces["N"].moves > 20 && m.pieces["N"].errors / m.pieces["N"].moves > 0.18;
    if (hangs) m.recs.push({ title: "Knight moves are error-prone", detail: "Over 18% of your knight moves are errors. Fork and trapped-piece puzzles help.", page: "puzzles", params: { theme: "fork" } });
    const badOp = m.openings.filter((o) => o.games >= 2 && o.moves > 0).sort((a, b) => b.errors / b.moves - a.errors / a.moves)[0];
    if (badOp && badOp.errors / badOp.moves > 0.12) m.recs.push({ title: `Review your ${badOp.name}`, detail: `You played it ${badOp.games} times with a high error rate. Build a repertoire line for it.`, page: "openings" });
    m.recs.push({ title: "Replay a recent loss", detail: "Replay Battle hides the moves of a game you lost so you can search for better ones.", page: "training", params: { tab: "replay" } });
  }
  return m;
}

export function weeklyReport(rows: GameRow[]): string[] {
  const since = Date.now() / 1000 - 7 * 86400;
  const w = rows.filter((r) => r.played_at >= since && r.user_color);
  if (!w.length) return ["No games with a linked username in the last 7 days. Sync your accounts or play a game."];
  const won = (r: GameRow) => (r.user_color === "white" ? r.result === "1-0" : r.result === "0-1");
  const lost = (r: GameRow) => (r.user_color === "white" ? r.result === "0-1" : r.result === "1-0");
  const wins = w.filter(won).length, losses = w.filter(lost).length;
  const an = w.filter((r) => r.analysis_json);
  const accs = an.map((r) => (r.user_color === "white" ? r.acc_white : r.acc_black) ?? 0);
  const out = [`${w.length} games: ${wins} won, ${losses} lost, ${w.length - wins - losses} drawn.`];
  out.push(accs.length ? `Average accuracy over ${accs.length} analysed games: ${(accs.reduce((a, b) => a + b, 0) / accs.length).toFixed(1)}%.` : "None of this week's games are analysed yet. Run batch analysis from Game History.");
  const mem = buildMemory(an);
  out.push(...mem.recs.slice(0, 2).map((r) => `${r.title}. ${r.detail}`));
  return out;
}

export function trainingPlan(mem: Memory): string[] {
  if (mem.analyzedGames < 3) return ["Analyse at least 3 of your games (Game History > Analyse) to unlock a personalised plan.", "Meanwhile: 10 rated puzzles a day and one slow game against the engine."];
  const plan = mem.recs.filter((r) => r.page !== "training").map((r, i) => `${i + 1}. ${r.title} - ${r.detail}`);
  plan.push("Daily: 10 puzzles near your rating, then review one game you lost.");
  plan.push("Weekly: run batch analysis on new games and check this plan again.");
  return plan;
}
