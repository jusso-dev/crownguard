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
});
