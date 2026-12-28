import { describe, expect, it } from "vitest";
import { emptyAssessment } from "./empty";
import { isSocGroupFile, parseSocGroupFile, socGroupLimits, toSocGroupFile, type SocGroupInput } from "./socGroup";

const set: SocGroupInput = {
  org: "Riverbend Health",
  branding: emptyAssessment().branding,
  view: "time",
  about: "Why",
  entries: [{ label: "First", date: "2025-03-04", context: "", soc: { answers: { "SOC-BUS-001": 2 }, outOfScope: [] } }],
};

describe("a saved SOC report set", () => {
  it("reads back exactly what was saved", () => {
    const raw: unknown = JSON.parse(toSocGroupFile(set));
    expect(isSocGroupFile(raw)).toBe(true);
    expect(parseSocGroupFile(raw)).toEqual(set);
  });

  it("isn't mistaken for an assessment, or an assessment for it", () => {
    expect(isSocGroupFile(emptyAssessment())).toBe(false);
    expect(isSocGroupFile(null)).toBe(false);
  });

  it("says when a file is newer, damaged or too big", () => {
    const raw = JSON.parse(toSocGroupFile(set)) as Record<string, unknown>;
    expect(() => parseSocGroupFile({ ...raw, crownguardSocReport: 2 })).toThrow("newer version");
    expect(() => parseSocGroupFile({ ...raw, view: "sideways" })).toThrow(/damaged or incomplete \(view/);
    expect(() => parseSocGroupFile({ ...raw, entries: [{ ...set.entries[0], date: "2026-02-30" }] })).toThrow(/not a real date/);
    expect(() => parseSocGroupFile({ ...raw, entries: Array(socGroupLimits.entries + 1).fill(set.entries[0]) })).toThrow(/damaged or incomplete/);
  });
});
