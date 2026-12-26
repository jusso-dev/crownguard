import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { fixtureAssessment } from "../engine/fixture";
import { buildRiskRegisterXlsx } from "./riskWorkbook";

describe("risk register XLSX workbook", () => {
  it("builds a multi-sheet .xlsx archive with Risk register, Remediation roadmap, Not applicable and Summary sheets", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const bytes = buildRiskRegisterXlsx(catalogue, a, new Date("2026-10-08T00:00:00Z"));
    // Valid ZIP header (PK\x03\x04)
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder().decode(bytes);
    for (const expected of [
      'name="Risk register"',
      'name="Remediation roadmap"',
      'name="Not applicable"',
      'name="Summary"',
      "Riverbend Health",
      a.jewels[0].name,
      "Scoring method",
      "Accessibility note",
    ]) {
      expect(text, expected).toContain(expected);
    }
  });

  it("omits the Not applicable sheet when no justified N/A controls exist", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const firstId = Object.keys(a.answers)[0];
    for (const [id, ans] of Object.entries(a.answers)) {
      if (ans === "na") delete a.answers[id];
    }
    // An unjustified N/A counts as unanswered and must not create a Not applicable sheet.
    a.answers[firstId] = "na";
    a.notes[firstId] = "   ";

    const bytes = buildRiskRegisterXlsx(catalogue, a, new Date("2026-10-08T00:00:00Z"));
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('name="Risk register"');
    expect(text).toContain('name="Remediation roadmap"');
    expect(text).toContain('name="Summary"');
    expect(text).not.toContain('name="Not applicable"');
  });
});
