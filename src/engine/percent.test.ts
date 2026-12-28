import { describe, expect, it } from "vitest";
import { pctChange, percent } from "./percent";

describe("percent", () => {
  it("only shows 100% or 0% for exact values", () => {
    expect([0, 0.004, 0.5, 0.994, 0.995, 0.9999, 1].map(percent)).toEqual([0, 1, 50, 99, 99, 99, 100]);
  });

  it("gives a change that matches the two percentages beside it", () => {
    // 41.6% and 43.4% show as 42% and 43%, so the change is 1 point even though 1.8 rounds to 2.
    expect(pctChange(0.416, 0.434)).toBe("+1pp");
    expect(pctChange(0.5, 0.4)).toBe("-10pp");
    expect(pctChange(0.5, 0.5)).toBe("0pp");
    expect(pctChange(null, 0.5)).toBe("n/a");
  });
});
