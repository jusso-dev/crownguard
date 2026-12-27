import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { findQuestions } from "./findQuestions";

const questions = [...catalogue.platforms.values()].flatMap((b) => b.questions);
const ids = (query: string) => findQuestions(questions, query).map((q) => q.id);

describe("finding a question", () => {
  it("puts a control id first, however it is typed", () => {
    for (const query of ["MS-ID-005", "ms id 005", "  ms-id-005 "]) expect(ids(query)[0]).toBe("MS-ID-005");
    // The start of an id lists that family before anything that only mentions the letters elsewhere.
    const family = ids("AWS-IAM");
    const count = questions.filter((q) => q.id.startsWith("AWS-IAM-")).length;
    expect(family.slice(0, count).every((id) => id.startsWith("AWS-IAM-"))).toBe(true);
  });

  it("needs every word, in any order, and matches the start of a word", () => {
    const both = ids("simulations phish");
    expect(both).toContain("MS-EXO-005");
    expect(both.length).toBeLessThan(ids("phish").length);
    expect(ids("phish zzzz")).toEqual([]);
    // "ware" is inside "hardware" and "software" but starts neither.
    expect(ids("ware")).toEqual([]);
  });

  it("lists matches in the question before matches in its advice", () => {
    const found = findQuestions(questions, "phishing");
    const inQuestion = found.map((q) => /phishing/i.test(q.question));
    expect(inQuestion).toContain(true);
    expect(inQuestion).toContain(false);
    expect(inQuestion.lastIndexOf(true)).toBeLessThan(inQuestion.indexOf(false));
  });

  it("finds the questions mapped to a framework reference", () => {
    const mapped = questions.filter((q) => q.refs.some((r) => r.ref === "ISM-1508")).map((q) => q.id);
    expect(mapped.length).toBeGreaterThan(0);
    expect(ids("ISM-1508")).toEqual(expect.arrayContaining(mapped));
  });

  it("finds nothing for an empty or punctuation-only search, and treats symbols as plain text", () => {
    for (const query of ["", "   ", "-", "()", "*"]) expect(ids(query)).toEqual([]);
    expect(() => ids("(mfa|[")).not.toThrow();
  });
});
