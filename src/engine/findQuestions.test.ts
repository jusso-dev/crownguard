import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { findQuestions } from "./findQuestions";

const questions = [...catalogue.platforms.values()].flatMap((b) => b.questions);
const shortName = (id: string) => catalogue.frameworks.get(id)?.shortName ?? id;
const ids = (query: string) => findQuestions(questions, query, shortName).map((q) => q.id);

describe("finding a question", () => {
  it("puts a control id first, however it is typed", () => {
    for (const query of ["MS-ID-005", "ms id 005", "  ms-id-005 "]) expect(ids(query)[0]).toBe("MS-ID-005");
    // The start of an id lists that family before anything that only mentions the letters elsewhere.
    const family = ids("AWS-IAM");
    const count = questions.filter((q) => q.id.startsWith("AWS-IAM-")).length;
    expect(family.slice(0, count).every((id) => id.startsWith("AWS-IAM-"))).toBe(true);
    expect(ids("iam aws").slice(0, count)).toEqual(family.slice(0, count));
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

  it("finds a reference by the framework name shown beside it", () => {
    const nist = questions.filter((q) => q.refs.some((r) => r.framework === "nist-csf-2" && r.ref === "PR.AA-05")).map((q) => q.id);
    expect(nist.length).toBeGreaterThan(0);
    expect(ids("NIST PR.AA-05")).toEqual(expect.arrayContaining(nist));
    const backups = questions.filter((q) => q.e8.some((t) => t.strategy === "regular-backups" && t.level === 1)).map((q) => q.id);
    expect(backups.length).toBeGreaterThan(0);
    expect(ids("Essential Eight backups ML1")).toEqual(expect.arrayContaining(backups));
  });

  it("finds nothing for an empty or punctuation-only search, and treats symbols as plain text", () => {
    for (const query of ["", "   ", "-", "()", "*"]) expect(ids(query)).toEqual([]);
    expect(() => ids("(mfa|[")).not.toThrow();
  });
});
