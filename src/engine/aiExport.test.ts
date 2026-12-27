import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { exampleEntries } from "./aiExamples";
import { aboutRows, basisLabel, toCsv } from "./aiExport";
import { fixtureAssessment } from "./fixture";

const asAt = new Date("2026-07-01T00:00:00Z");

describe("toCsv formula-injection neutralisation", () => {
  it("prefixes direct formula triggers and leading control characters with an apostrophe", () => {
    const csv = toCsv({
      headers: ["=Header", "  +Col"],
      rows: [
        ["=SUM(A1)", "+1+1"],
        ["-2+3", "@cmd"],
        ["\t=1+1", "\r=1+1"],
        ["\n=1+1", "\nplain"],
      ],
    });
    expect(csv.startsWith("\uFEFF'=Header,'  +Col\r\n")).toBe(true);
    expect(csv).toContain("'=SUM(A1),'+1+1\r\n");
    expect(csv).toContain("'-2+3,'@cmd\r\n");
    expect(csv).toContain("'\t=1+1,\"'\r=1+1\"\r\n");
    expect(csv).toContain(`"'\n=1+1","'\nplain"\r\n`);
  });

  it("prefixes formula triggers preceded by spaces or non-breaking whitespace without mangling plain text", () => {
    const csv = toCsv({
      headers: ["Formula", "Plain"],
      rows: [
        [" =CMD|' /C calc'!A0", "  leading spaces plain"],
        ["   +SUM(A1:A2)", ""],
        ["  -2", "plain"],
        ["\u00A0@SUM(A1:A2)", 'say "hi", then\nleave'],
        ['  =HYPERLINK("http://example.invalid")', "normal"],
      ],
    });
    expect(csv).toContain("' =CMD|' /C calc'!A0,  leading spaces plain\r\n");
    expect(csv).toContain("'   +SUM(A1:A2),\r\n");
    expect(csv).toContain("'  -2,plain\r\n");
    expect(csv).toContain("'\u00A0@SUM(A1:A2),\"say \"\"hi\"\", then\nleave\"\r\n");
    expect(csv).toContain("\"'  =HYPERLINK(\"\"http://example.invalid\"\")\",normal\r\n");
  });
});

describe("aboutRows date handling", () => {
  it("formats valid ISO calendar dates and never emits Invalid Date or silent rollover", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.aiRegister = {
      entries: exampleEntries(a),
      createdAt: "2026-06-01",
      dateConfirmation: { by: "Alex Chen", on: "2026-09-15" },
    };
    const validText = aboutRows(catalogue, a, { asAt }).map((r) => r.join(": ")).join("\n");
    expect(validText).toContain("confirmed by Alex Chen on 15 September 2026.");
    expect(validText).toContain("Next share with the DTA due 1 December 2026 (counted from the register's creation).");

    const rolled = fixtureAssessment(catalogue, ["microsoft"]);
    rolled.aiRegister = {
      entries: [],
      createdAt: "2026-02-31",
      dateConfirmation: { by: "Alex Chen", on: "2026-02-31" },
    };
    const rolledText = aboutRows(catalogue, rolled, { asAt }).map((r) => r.join(": ")).join("\n");
    expect(rolledText).toContain("confirmed by Alex Chen on 2026-02-31.");
    expect(rolledText).not.toContain("3 March 2026");
    expect(rolledText).not.toContain("Next share with the DTA due");
    expect(rolledText).not.toContain("Invalid Date");

    const impossible = fixtureAssessment(catalogue, ["microsoft"]);
    impossible.aiRegister = {
      entries: [],
      createdAt: "2026-13-45",
      dateConfirmation: { by: "Alex Chen", on: "2026-13-45" },
    };
    const impossibleText = aboutRows(catalogue, impossible, { asAt }).map((r) => r.join(": ")).join("\n");
    expect(impossibleText).toContain("confirmed by Alex Chen on 2026-13-45.");
    expect(impossibleText).not.toContain("Next share with the DTA due");
    expect(impossibleText).not.toContain("Invalid Date");
  });

  it("returns empty string for unknown or missing readiness basis values", () => {
    expect(basisLabel(undefined)).toBe("");
    expect(basisLabel("not-a-basis")).toBe("");
  });
});
