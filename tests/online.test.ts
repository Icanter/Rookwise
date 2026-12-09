import { describe, expect, it } from "vitest";
import { START_FEN } from "../src/features/chess/rules";
import {
  applyState, canAbort, clockNow, drawState, fromFull, isLive, outcome, resultText, shownFen, snapMinutes, speedOf, turnOf, withPending,
} from "../src/features/online/model";

const full = (state: object = {}, extra: object = {}) => ({
  type: "gameFull", id: "abcd1234", rated: true, speed: "blitz", createdAt: 1700000000000, initialFen: "startpos",
  white: { id: "alice", name: "alice", title: "FM", rating: 2100 }, black: { id: "bob", name: "Bob", rating: 1500, provisional: true },
  state: { type: "gameState", moves: "", wtime: 300000, btime: 300000, winc: 3000, binc: 3000, status: "started", ...state }, ...extra,
});

describe("live game model", () => {
  it("builds a game from gameFull", () => {
    const g = fromFull(full(), "w", 1000)!;
    expect(g.id).toBe("abcd1234");
    expect(g.fen).toBe(START_FEN);
    expect(g.white.title).toBe("FM");
    expect(g.black.provisional).toBe(true);
    expect(g.rated).toBe(true);
    expect(isLive(g.status)).toBe(true);
  });

  it("rejects things that are not a gameFull", () => {
    expect(fromFull({ type: "gameState" }, "w", 0)).toBeNull();
    expect(fromFull(null, "w", 0)).toBeNull();
    expect(fromFull({ type: "gameFull" }, "w", 0)).toBeNull();
  });

  it("replays moves and tracks the turn", () => {
    const g = fromFull(full({ moves: "e2e4 e7e5 g1f3" }), "b", 0)!;
    expect(g.sans).toEqual(["e4", "e5", "Nf3"]);
    expect(g.last).toEqual({ from: "g1", to: "f3" });
    expect(turnOf(g)).toBe("b");
  });

  it("applies later gameState lines and ignores unreplayable ones", () => {
    const g0 = fromFull(full(), "w", 0)!;
    const g1 = applyState(g0, { type: "gameState", moves: "e2e4", wtime: 1, btime: 2, winc: 0, binc: 0, status: "started" }, 5);
    expect(g1.sans).toEqual(["e4"]);
    expect(g1.stamp).toBe(5);
    expect(applyState(g1, { type: "gameState", moves: "e2e5", status: "started" }, 9)).toBe(g1);
    expect(applyState(g1, { type: "chatLine" }, 9)).toBe(g1);
  });

  it("handles castling and promotion in UCI", () => {
    const castle = fromFull(full({ moves: "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1" }), "w", 0)!;
    expect(castle.sans[6]).toBe("O-O");
    const promo = fromFull(full({ moves: "" }, { initialFen: "8/P7/8/8/8/8/k6K/8 w - - 0 1" }), "w", 0)!;
    expect(applyState(promo, { type: "gameState", moves: "a7a8q", status: "started" }, 0).sans[0]).toBe("a8=Q+");
  });

  it("runs the clock only after both sides have moved", () => {
    const early = fromFull(full({ moves: "e2e4" }), "w", 1000)!;
    expect(clockNow(early, 6000)).toEqual({ w: 300000, b: 300000 });
    const running = fromFull(full({ moves: "e2e4 e7e5" }), "w", 1000)!;
    expect(clockNow(running, 3000)).toEqual({ w: 298000, b: 300000 }); // white to move
    const afterThree = fromFull(full({ moves: "e2e4 e7e5 g1f3" }), "w", 1000)!;
    expect(clockNow(afterThree, 3000)).toEqual({ w: 300000, b: 298000 });
    expect(clockNow(running, 10_000_000).w).toBe(0);
    const over = fromFull(full({ moves: "e2e4 e7e5", status: "resign", winner: "white" }), "w", 1000)!;
    expect(clockNow(over, 9000)).toEqual({ w: 300000, b: 300000 });
  });

  it("reports outcomes from your point of view", () => {
    const won = fromFull(full({ moves: "f2f3 e7e5 g2g4 d8h4", status: "mate", winner: "black" }), "b", 0)!;
    expect(outcome(won)).toMatchObject({ over: true, result: "0-1", reason: "Checkmate", youWon: true });
    expect(resultText(won)).toBe("You won - Checkmate");
    const lost = { ...won, me: "w" as const };
    expect(resultText(lost)).toBe("You lost - Checkmate");
    const draw = fromFull(full({ status: "draw" }), "w", 0)!;
    expect(outcome(draw).result).toBe("1/2-1/2");
    expect(resultText(draw)).toBe("Draw - Draw");
    const aborted = fromFull(full({ status: "aborted" }), "w", 0)!;
    expect(outcome(aborted).result).toBe("*");
    expect(resultText(aborted)).toBe("Game aborted");
    expect(resultText(fromFull(full(), "w", 0)!)).toBe("");
  });

  it("reads draw offers and abort rules", () => {
    const g = fromFull(full({ moves: "e2e4 e7e5", wdraw: false, bdraw: true }), "w", 0)!;
    expect(drawState(g)).toEqual({ offeredByMe: false, offeredToMe: true });
    expect(drawState({ ...g, me: "b" })).toEqual({ offeredByMe: true, offeredToMe: false });
    expect(canAbort(fromFull(full({ moves: "e2e4" }), "w", 0)!)).toBe(true);
    expect(canAbort(g)).toBe(false);
  });

  it("shows our move immediately and clears it when the server confirms", () => {
    const g = fromFull(full(), "w", 0)!;
    const p = withPending(g, "e2e4")!;
    expect(p.pending?.san).toBe("e4");
    expect(shownFen(p)).not.toBe(g.fen);
    expect(shownFen(g)).toBe(g.fen);
    expect(withPending(g, "e2e5")).toBeNull();
    const confirmed = applyState(p, { type: "gameState", moves: "e2e4", status: "started" }, 1);
    expect(confirmed.pending).toBeNull();
    expect(confirmed.sans).toEqual(["e4"]);
  });

  it("classifies speeds like Lichess and snaps custom times", () => {
    expect(speedOf(1, 0)).toBe("bullet");
    expect(speedOf(3, 0)).toBe("blitz");
    expect(speedOf(5, 3)).toBe("blitz");
    expect(speedOf(10, 0)).toBe("rapid");
    expect(speedOf(15, 10)).toBe("rapid");
    expect(speedOf(30, 0)).toBe("classical");
    expect(snapMinutes(0.3)).toBe(0.25);
    expect(snapMinutes(1.4)).toBe(1.5);
    expect(snapMinutes(7.2)).toBe(7);
    expect(snapMinutes(-3)).toBe(0);
    expect(snapMinutes(NaN)).toBe(0);
    expect(snapMinutes(999)).toBe(179);
  });
});

import { boardAllowed, snapIncrement } from "../src/features/online/model";
describe("Lichess board limits", () => {
  it("refuses bullet and faster", () => {
    expect(boardAllowed(1, 0)).toBe(false);
    expect(boardAllowed(2, 1)).toBe(false);
    expect(boardAllowed(3, 0)).toBe(true);
    expect(boardAllowed(5, 3)).toBe(true);
  });
  it("snaps increments to the values Lichess offers", () => {
    expect(snapIncrement(22)).toBeLessThanOrEqual(25);
    expect([20, 25]).toContain(snapIncrement(22));
    expect(snapIncrement(3)).toBe(3);
    expect(snapIncrement(-4)).toBe(0);
  });
});
