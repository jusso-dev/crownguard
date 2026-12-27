import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { exampleEntries } from "./aiExamples";
import { diffAssessments, formatDiffMarkdown, formatDiffText } from "./diff";
import { fixtureAssessment } from "./fixture";

const { catalogue } = loadCatalogueFromDisk();

describe("assessment comparison (diffAssessments)", () => {
  it("tracks posture improvement, closed gaps, regressions, crown-jewel risk changes and Essential Eight shifts", () => {
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const after = structuredClone(before);

    // Close several "no" gaps -> "yes" and introduce one regression "yes" -> "no".
    const noIds = Object.entries(before.answers)
      .filter(([, ans]) => ans === "no")
      .map(([id]) => id);
    const yesIds = Object.entries(before.answers)
      .filter(([, ans]) => ans === "yes")
      .map(([id]) => id);
    expect(noIds.length).toBeGreaterThanOrEqual(3);
    expect(yesIds.length).toBeGreaterThanOrEqual(1);

    for (const id of noIds.slice(0, 3)) after.answers[id] = "yes";
    after.answers[yesIds[0]] = "no";

    // Add one new jewel and remove the last existing jewel.
    const removedJewel = after.jewels.pop()!;
    after.jewels.push({
      ...before.jewels[0],
      id: "j-new-crm",
      name: "Customer CRM",
    });

    // Include SOC maturity and AI register changes.
    before.soc = { answers: { "SOC-BUS-001": 1 }, outOfScope: [] };
    after.soc = { answers: { "SOC-BUS-001": 4, "SOC-TEC-001": 3 }, outOfScope: [] };
    before.aiRegister = { entries: exampleEntries(before).slice(0, 1) };
    after.aiRegister = { entries: exampleEntries(after) };

    const diff = diffAssessments(catalogue, before, after);
    expect(diff.controls.closed.map((c) => c.id)).toEqual(expect.arrayContaining(noIds.slice(0, 3)));
    expect(diff.controls.regressed.map((c) => c.id)).toContain(yesIds[0]);
    expect(diff.jewels.find((j) => j.name === "Customer CRM")?.status).toBe("added");
    expect(diff.jewels.find((j) => j.name === removedJewel.name)?.status).toBe("removed");
    expect(diff.soc).toBeDefined();
    expect(diff.soc!.delta!).toBeGreaterThan(0);
    expect(diff.aiRegister).toBeDefined();
    expect(diff.aiRegister!.entriesAfter).toBeGreaterThan(diff.aiRegister!.entriesBefore);

    const text = formatDiffText(diff);
    expect(text).toContain("Riverbend Health comparison");
    expect(text).toContain("Posture:");
    expect(text).toContain("Controls:");
    expect(text).toContain("Regressed controls:");
    expect(text).toContain(yesIds[0]);
    expect(text).not.toContain("\u2014");

    const md = formatDiffMarkdown(diff);
    expect(md).toContain("# Riverbend Health assessment comparison");
    expect(md).toContain("## Crown-jewel risk movement");
    expect(md).toContain("| Customer CRM | Not present |");
    expect(md).toContain("## SOC maturity movement");
    expect(md).toContain("## AI register changes");
    expect(md).toContain(`## Regressed controls (1)`);
    expect(md).toContain(`\`${yesIds[0]}\``);
    expect(md).not.toContain("\u2014");
  });

  it("escapes Markdown table delimiters, backslashes and newlines in formatDiffMarkdown", () => {
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const after = structuredClone(before);
    after.org.name = "Riverbend | Health\nDivision";
    after.jewels.push({ ...before.jewels[0], id: "j-pipe", name: "Mail \\| Calendar\nGateway" });
    const md = formatDiffMarkdown(diffAssessments(catalogue, before, after));
    expect(md).toContain("# Riverbend \\| Health Division assessment comparison");
    expect(md).toContain("| Mail \\\\\\| Calendar Gateway | Not present |");
  });

  it("matches renamed/recreated crown jewels by platform and name when ids differ", () => {
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const after = structuredClone(before);
    after.jewels[0].id = "brand-new-uuid";
    // Answer every active control Yes in after so the jewel's score improves.
    for (const q of catalogue.platforms.get("microsoft")!.questions) {
      after.answers[q.id] = "yes";
    }
    const diff = diffAssessments(catalogue, before, after);
    const matched = diff.jewels.find((j) => j.name === before.jewels[0].name);
    expect(matched?.status).toBe("improved");
    expect(matched?.scoreDelta ?? 0).toBeLessThan(0);
    expect(diff.posture.delta ?? 0).toBeGreaterThan(0);
  });

  it("reports zero deltas when comparing identical assessments", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const diff = diffAssessments(catalogue, a, structuredClone(a));
    expect(diff.posture.delta).toBe(0);
    expect(diff.highOrExtreme.delta).toBe(0);
    expect(diff.controls.closed).toHaveLength(0);
    expect(diff.controls.improved).toHaveLength(0);
    expect(diff.controls.regressed).toHaveLength(0);
    expect(diff.controls.changed).toHaveLength(0);
    expect(diff.jewels.every((j) => j.status === "unchanged")).toBe(true);
  });

  it("reserves exact-id matches before name fallback for crown jewels and matches AI register entries one-to-one", () => {
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const baseJewel = before.jewels[0];
    before.jewels = [{ ...baseJewel, id: "j-original", name: "Shared Portal", confidentiality: 2, integrity: 2, availability: 2 }];

    const after = structuredClone(before);
    // A newly added jewel with the same name appears FIRST, before the existing jewel with exact id "j-original".
    after.jewels = [
      { ...baseJewel, id: "j-duplicate-new", name: "Shared Portal", confidentiality: 5, integrity: 5, availability: 5 },
      { ...baseJewel, id: "j-original", name: "Shared Portal", confidentiality: 2, integrity: 2, availability: 2 },
    ];

    // AI register: keep entry A ("id-1", "Copilot") and add a second entry B ("id-2", "Copilot") with the same name.
    const [sample] = exampleEntries(before);
    before.aiRegister = { entries: [{ ...sample, id: "id-1", name: "Copilot" }] };
    after.aiRegister = {
      entries: [
        { ...sample, id: "id-1", name: "Copilot" },
        { ...sample, id: "id-2", name: "Copilot" },
      ],
    };

    const diff = diffAssessments(catalogue, before, after);
    expect(diff.jewels.find((j) => j.id === "j-original")?.status).toBe("unchanged");
    expect(diff.jewels.find((j) => j.id === "j-duplicate-new")?.status).toBe("added");
    expect(diff.aiRegister?.added).toEqual(["Copilot"]);
    expect(diff.aiRegister?.removed).toEqual([]);

    // Reverse direction (removing one of two duplicate-named entries) reports exactly one removal.
    const reverse = diffAssessments(catalogue, after, before);
    expect(reverse.aiRegister?.added).toEqual([]);
    expect(reverse.aiRegister?.removed).toEqual(["Copilot"]);

    // Duplicate jewel IDs in the later assessment consume the reserved baseline match strictly once.
    const dupBefore = fixtureAssessment(catalogue, ["microsoft"]);
    dupBefore.jewels = [{ ...baseJewel, id: "dup-id", name: "Primary Directory" }];
    const dupAfter = structuredClone(dupBefore);
    dupAfter.jewels = [
      { ...baseJewel, id: "dup-id", name: "Primary Directory" },
      { ...baseJewel, id: "dup-id", name: "Primary Directory Copy" },
    ];
    const dupDiff = diffAssessments(catalogue, dupBefore, dupAfter);
    expect(dupDiff.jewels.filter((j) => j.status === "unchanged")).toHaveLength(1);
    expect(dupDiff.jewels.filter((j) => j.status === "added")).toHaveLength(1);
  });
});
