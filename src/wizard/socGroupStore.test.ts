import { beforeEach, describe, expect, it } from "vitest";
import { emptyAssessment } from "../format/empty";
import { socGroupLimits, type SocGroupItem } from "../format/socGroup";
import { socGroupUnsaved, toInput, useSocGroup } from "./socGroupStore";

const from = emptyAssessment();
const entry = (over: Partial<SocGroupItem> = {}): SocGroupItem => ({ label: "Team A", date: "2026-11-01", context: "", soc: { answers: { "SOC-BUS-001": 3 }, outOfScope: [] }, ...over });
const labels = () => useSocGroup.getState().draft.entries.map((e) => e.label);

describe("the set being put together", () => {
  beforeEach(() => useSocGroup.getState().clear());

  it("takes two teams, or two dates, that scored the same, but not the same assessment twice", () => {
    const { add, edit } = useSocGroup.getState();
    expect(add(entry(), from)).toBeUndefined();
    expect(add(entry({ label: "Team B" }), from)).toBeUndefined();
    expect(add(entry({ date: "2025-11-01" }), from)).toBeUndefined();
    expect(labels()).toEqual(["Team A", "Team B", "Team A, 1 November 2025"]);
    // Still the same assessment once it's been renamed here.
    edit(useSocGroup.getState().draft.entries[0].id, { label: "Sydney" });
    expect(add(entry(), from)).toBe("it's already in the report");
    expect(labels()).toHaveLength(3);
  });

  it("keeps the longest names apart, and within the limit", () => {
    const { add } = useSocGroup.getState();
    const label = "x".repeat(socGroupLimits.label);
    for (const n of [1, 2, 3]) add(entry({ label, soc: { answers: { "SOC-BUS-001": n as 1 }, outOfScope: [] } }), from);
    expect(new Set(labels()).size).toBe(3);
    for (const l of labels()) expect(l.length).toBeLessThanOrEqual(socGroupLimits.label);
  });

  it("refuses more than a saved set can hold, wherever it's added from", () => {
    const { add } = useSocGroup.getState();
    for (let i = 0; i < socGroupLimits.entries; i++) expect(add(entry({ label: `Team ${i}` }), from)).toBeUndefined();
    expect(add(entry({ label: "One more" }), from)).toBe("a report can hold up to 24 assessments");
    expect(labels()).toHaveLength(socGroupLimits.entries);
  });

  it("counts edits made while the file was being written as unsaved", () => {
    const { add, set, markSaved } = useSocGroup.getState();
    add(entry(), from);
    const written = toInput(useSocGroup.getState().draft);
    set({ about: "Typed while the save dialog was open." });
    markSaved(written);
    expect(socGroupUnsaved()).toBe(true);
    markSaved(toInput(useSocGroup.getState().draft));
    expect(socGroupUnsaved()).toBe(false);
  });
});
