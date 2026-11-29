import { describe, expect, it } from "vitest";
import { formatAbn, isValidAbn } from "./abn";

describe("ABN", () => {
  it("accepts valid ABNs in any spacing", () => {
    expect(isValidAbn("51 824 753 556")).toBe(true); // ATO's published example
    expect(isValidAbn("51824753556")).toBe(true);
    expect(isValidAbn("53 004 085 616")).toBe(true);
  });

  it("rejects bad checksums, wrong lengths and letters", () => {
    expect(isValidAbn("51 824 753 557")).toBe(false);
    expect(isValidAbn("5182475355")).toBe(false);
    // A valid ABN with a 12th digit typed on the end is not valid.
    expect(isValidAbn("518247535561")).toBe(false);
    expect(isValidAbn("51 824 753 5561")).toBe(false);
    expect(isValidAbn("51 824 753 55a")).toBe(false);
    // Leading zeros are never valid ABNs even if the weighted mod-89 sum happens to be zero.
    expect(isValidAbn("00 000 000 019")).toBe(false);
    expect(isValidAbn("01 100 000 005")).toBe(false);
    expect(isValidAbn("")).toBe(false);
  });

  it("formats as 2-3-3-3", () => {
    expect(formatAbn("51824753556")).toBe("51 824 753 556");
    expect(formatAbn("5182")).toBe("51 82");
    expect(formatAbn("518247535561")).toBe("51 824 753 5561");
  });
});
