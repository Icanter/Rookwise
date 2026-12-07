import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { START_FEN, buildPgn, material, parsePgn, pvToSan, statusOf, validFen } from "../src/features/chess/rules";
import { motifs } from "../src/features/ai-coach/coach";
import { identify } from "../src/features/openings/openings";

const play = (c: Chess, s: string) => s.split(" ").forEach((m) => c.move(m));

describe("rules", () => {
  it("detects fool's mate", () => { const c = new Chess(); play(c, "f3 e5 g4 Qh4#"); expect(statusOf(c)).toMatchObject({ over: true, result: "0-1", reason: "Checkmate" }); });
  it("detects stalemate", () => { expect(statusOf(new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1")).reason).toBe("Stalemate"); });
  it("detects threefold repetition", () => { const c = new Chess(); play(c, "Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8"); expect(statusOf(c).reason).toBe("Threefold repetition"); });
  it("detects the fifty-move rule", () => { expect(statusOf(new Chess("4k3/8/8/8/8/8/8/R3K3 w - - 100 80")).reason).toBe("Fifty-move rule"); });
  it("handles castling, en passant and promotion", () => {
    const c = new Chess("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"); c.move("O-O"); expect(c.fen()).toContain("R4RK1");
    const e = new Chess("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1"); expect(e.moves()).toContain("exd6");
    const p = new Chess("8/P6k/8/8/8/8/8/K7 w - - 0 1"); expect(p.moves()).toContain("a8=Q");
  });
  it("validates FEN", () => { expect(validFen(START_FEN)).toBeNull(); expect(validFen("nonsense")).not.toBeNull(); });
  it("round-trips PGN with comments", () => {
    const pgn = buildPgn(START_FEN, ["e4", "e5", "Nf3"], { white: "A", black: "B", comments: { 2: "solid" } });
    expect(pgn).toContain("{solid}");
    expect(parsePgn(pgn).sans).toEqual(["e4", "e5", "Nf3"]);
  });
  it("converts a pv to SAN", () => { expect(pvToSan(START_FEN, ["e2e4", "e7e5", "g1f3"])).toEqual(["e4", "e5", "Nf3"]); });
  it("counts material", () => { expect(material(START_FEN, "w")).toBe(0); expect(material("4k3/8/8/8/8/8/8/Q3K3 w - - 0 1", "w")).toBe(9); expect(material("4k3/8/8/8/8/8/8/Q3K3 w - - 0 1", "b")).toBe(-9); });
});

describe("coach motifs", () => {
  it("finds a knight fork", () => { expect(motifs("q3k3/8/8/3N4/8/8/8/4K3 w - - 0 1", "d5c7")).toContain("fork"); });
});

describe("openings", () => {
  const list = [{ eco: "C20", name: "King's Pawn", sans: ["e4", "e5"] }, { eco: "C60", name: "Ruy Lopez", sans: ["e4", "e5", "Nf3", "Nc6", "Bb5"] }];
  it("picks the deepest matching line", () => {
    expect(identify(list, ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"])?.name).toBe("Ruy Lopez");
    expect(identify(list, ["e4", "e5", "Nf3"])?.name).toBe("King's Pawn");
    expect(identify(list, ["d4"])).toBeNull();
  });
});
