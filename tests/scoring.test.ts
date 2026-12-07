import { describe, expect, it } from "vitest";
import { classify, evalToCp, fmtEval, moveAccuracy, winPct } from "../src/features/analysis/scoring";

describe("winPct", () => {
  it("is 50% at equality and symmetric", () => {
    expect(winPct(0)).toBeCloseTo(50, 5);
    expect(winPct(300) + winPct(-300)).toBeCloseTo(100, 5);
  });
  it("is monotonic and bounded", () => {
    expect(winPct(100)).toBeGreaterThan(winPct(50));
    expect(winPct(5000)).toBeLessThan(100);
  });
});

describe("evalToCp / fmtEval", () => {
  it("treats mate as huge, nearer mates larger", () => {
    expect(evalToCp({ mate: 2 })).toBeGreaterThan(evalToCp({ mate: 5 }));
    expect(evalToCp({ mate: -3 })).toBeLessThan(-9000);
  });
  it("formats", () => {
    expect(fmtEval({ cp: 134 })).toBe("+1.34");
    expect(fmtEval({ mate: -4 })).toBe("-M4");
  });
});

const base = { isBest: false, onlyMove: false, sacrifice: false, winBefore: 55, winAfter: 55 };
describe("classify", () => {
  it("uses the documented thresholds", () => {
    expect(classify({ ...base, loss: 1 })).toBe("excellent");
    expect(classify({ ...base, loss: 4 })).toBe("good");
    expect(classify({ ...base, loss: 8 })).toBe("inaccuracy");
    expect(classify({ ...base, loss: 15 })).toBe("mistake");
    expect(classify({ ...base, loss: 30 })).toBe("blunder");
  });
  it("best / great / brilliant", () => {
    expect(classify({ ...base, loss: 0, isBest: true })).toBe("best");
    expect(classify({ ...base, loss: 0, isBest: true, onlyMove: true })).toBe("great");
    expect(classify({ ...base, loss: 0, isBest: true, sacrifice: true })).toBe("brilliant");
  });
  it("does not call a sacrifice brilliant when already crushing or losing", () => {
    expect(classify({ ...base, loss: 0, isBest: true, sacrifice: true, winBefore: 99 })).toBe("best");
    expect(classify({ ...base, loss: 0, isBest: true, sacrifice: true, winAfter: 20 })).toBe("best");
  });
});

describe("moveAccuracy", () => {
  it("is ~100 for no loss and falls with loss", () => {
    expect(moveAccuracy(0)).toBeGreaterThan(99);
    expect(moveAccuracy(30)).toBeLessThan(moveAccuracy(10));
    expect(moveAccuracy(100)).toBeGreaterThanOrEqual(0);
  });
});
