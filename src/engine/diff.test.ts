import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { emptyAssessment } from "../format/empty";
import { exampleEntries } from "./aiExamples";
import { diffAssessments, formatDiffMarkdown, formatDiffText, openPlanText, planSummary } from "./diff";
import { assessmentRoadmap } from "./roadmap";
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
    expect(text).toContain("Closed gaps:");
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

    // Two identical-ID jewels in both assessments are each retained and matched one-to-one as unchanged.
    const dupBothBefore = fixtureAssessment(catalogue, ["microsoft"]);
    dupBothBefore.jewels = [
      { ...baseJewel, id: "dup-id", name: "Primary Directory" },
      { ...baseJewel, id: "dup-id", name: "Primary Directory" },
    ];
    const dupBothAfter = structuredClone(dupBothBefore);
    const dupBothDiff = diffAssessments(catalogue, dupBothBefore, dupBothAfter);
    expect(dupBothDiff.jewels.filter((j) => j.status === "unchanged")).toHaveLength(2);
    expect(dupBothDiff.jewels.filter((j) => j.status === "added")).toHaveLength(0);
    expect(dupBothDiff.jewels.filter((j) => j.status === "removed")).toHaveLength(0);

    // Duplicate baseline AI register IDs are also retained separately and matched one-to-one.
    const aiDupBefore = fixtureAssessment(catalogue, ["microsoft"]);
    aiDupBefore.aiRegister = {
      entries: [
        { ...sample, id: "dup-ai", name: "Assistant A" },
        { ...sample, id: "dup-ai", name: "Assistant B" },
      ],
    };
    const aiDupAfter = structuredClone(aiDupBefore);
    const aiDupDiff = diffAssessments(catalogue, aiDupBefore, aiDupAfter);
    expect(aiDupDiff.aiRegister?.added).toEqual([]);
    expect(aiDupDiff.aiRegister?.removed).toEqual([]);
  });

  it("does not match unnamed jewels or AI entries across different IDs", () => {
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const baseJewel = before.jewels[0];
    const [sample] = exampleEntries(before);
    before.jewels = [{ ...baseJewel, id: "j-a", name: "   " }];
    before.aiRegister = { entries: [{ ...sample, id: "ai-a", name: "" }] };

    const after = structuredClone(before);
    after.jewels = [{ ...baseJewel, id: "j-b", name: "" }];
    after.aiRegister = { entries: [{ ...sample, id: "ai-b", name: "  " }] };

    const diff = diffAssessments(catalogue, before, after);
    expect(diff.jewels.map((j) => [j.id, j.status])).toEqual([
      ["j-b", "added"],
      ["j-a", "removed"],
    ]);
    expect(diff.aiRegister?.added).toEqual(["ai-b"]);
    expect(diff.aiRegister?.removed).toEqual(["ai-a"]);
  });

  it("classifies platform scope changes as changed rather than closed or regressed, and handles standalone confidence and formatting", () => {
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const after = structuredClone(before);
    after.platforms = ["microsoft", "aws"];
    const awsBundle = catalogue.platforms.get("aws")!;
    const coreAwsModules = new Set(awsBundle.platform.modules.filter((m) => !m.optional).map((m) => m.id));
    const awsQuestion = awsBundle.questions.find((q) => coreAwsModules.has(q.module) && q.appliesTo.includes("*"))!;
    expect(awsQuestion).toBeDefined();
    after.answers[awsQuestion.id] = "yes";

    const expanded = diffAssessments(catalogue, before, after);
    expect(expanded.controls.closed.some((c) => c.id === awsQuestion.id)).toBe(false);
    expect(expanded.controls.changed.some((c) => c.id === awsQuestion.id)).toBe(true);

    const narrowed = diffAssessments(catalogue, after, before);
    expect(narrowed.controls.regressed.some((c) => c.id === awsQuestion.id)).toBe(false);
    expect(narrowed.controls.changed.some((c) => c.id === awsQuestion.id)).toBe(true);

    // Standalone SOC assessments have no control posture or confidence.
    const socBefore = { ...emptyAssessment(), mode: "soc" as const, soc: { answers: { "SOC-BUS-001": 2 as const }, outOfScope: [] } };
    const socAfter = { ...emptyAssessment(), mode: "soc" as const, soc: { answers: { "SOC-BUS-001": 3 as const }, outOfScope: [] } };
    const socDiff = diffAssessments(catalogue, socBefore, socAfter);
    expect(socDiff.posture).toEqual({ before: null, after: null, delta: null });
    expect(socDiff.confidence).toEqual({ before: null, after: null, delta: null });
    expect(formatDiffText(socDiff)).toContain("Confidence: n/a -> n/a (n/a)");

    // Markdown table aligns control changes under the Change column; text output notes truncated regressions > 10.
    const regBefore = fixtureAssessment(catalogue, ["microsoft"]);
    const regAfter = structuredClone(regBefore);
    const yesIds = Object.entries(regBefore.answers)
      .filter(([, ans]) => ans === "yes")
      .map(([id]) => id);
    expect(yesIds.length).toBeGreaterThan(11);
    for (const id of yesIds.slice(0, 12)) regAfter.answers[id] = "no";
    const regDiff = diffAssessments(catalogue, regBefore, regAfter);
    expect(formatDiffText(regDiff)).toContain("... and 2 more");
    expect(formatDiffMarkdown(regDiff)).toContain("| Control changes | - | - | 0 closed, 0 improved, 12 regressed, 0 other |");
  });
});

describe("planned actions in a comparison", () => {
  const AT = new Date(2027, 1, 1, 9, 0);

  function quarter() {
    const before = fixtureAssessment(catalogue, ["microsoft", "aws"]);
    const ids = assessmentRoadmap(catalogue, before).filter((r) => r.question.id.startsWith("MS-")).map((r) => r.question.id);
    const aws = assessmentRoadmap(catalogue, before).find((r) => r.question.id.startsWith("AWS-"))!.question.id;
    const [done, na, overdue, later, undated] = ids;
    before.actions = {
      [done]: { owner: "Alex Chen", due: "2027-01-10" },
      [na]: { owner: "Alex Chen" },
      [overdue]: { owner: "Priya Nair", due: "2027-01-15" },
      [later]: { owner: "Sam | Ops", due: "2027-01-20" },
      [undated]: { owner: "Alex Chen" },
      [aws]: { due: "2027-01-31" },
    };
    const after = structuredClone(before);
    after.platforms = ["microsoft"];
    after.answers[done] = "yes";
    after.answers[na] = "na";
    after.notes[na] = "Not used here.";
    after.actions![later] = { owner: "Sam | Ops", due: "2027-03-31" };
    return { before, after, done, na, overdue, later, undated, aws };
  }

  it("sorts what was planned into closed, still open and no longer in scope, using the plan as it stands now", () => {
    const { before, after, done, na, overdue, later, undated, aws } = quarter();
    const { plan } = diffAssessments(catalogue, before, after, AT);
    expect(plan).toMatchObject({ planned: 6, outOfScope: [aws] });
    expect([...plan!.closed].sort()).toEqual([done, na].sort());
    expect(plan!.open.map((a) => [a.id, a.owner, a.due, a.overdue])).toEqual([
      [overdue, "Priya Nair", "2027-01-15", true],
      [later, "Sam | Ops", "2027-03-31", false],
      [undated, "Alex Chen", undefined, false],
    ]);
    expect(planSummary(plan!)).toBe("Of 6 actions planned in the earlier assessment, 2 are closed, 3 are still open (1 overdue, 1 put back) and 1 is no longer in scope.");
  });

  it("counts an N/A with no reason as still open, and falls back to the earlier plan in an assessment started afresh", () => {
    const { before, after, na, overdue } = quarter();
    after.notes[na] = "";
    after.actions = undefined;
    const { plan } = diffAssessments(catalogue, before, after, AT);
    expect(plan!.open.map((a) => a.id)).toContain(na);
    expect(plan!.open.find((a) => a.id === overdue)).toMatchObject({ owner: "Priya Nair", due: "2027-01-15", overdue: true });
  });

  it("is left out when nothing open was planned, even if a closed control still holds a plan", () => {
    const { before, after, done } = quarter();
    before.answers[done] = "yes";
    before.actions = { [done]: { owner: "Alex Chen", due: "2027-01-10" } };
    const diff = diffAssessments(catalogue, before, after, AT);
    expect(diff.plan).toBeUndefined();
    expect(formatDiffText(diff)).not.toContain("planned in the earlier assessment");
    expect(formatDiffMarkdown(diff)).not.toContain("## Planned actions");
  });

  it("writes the outcome in the text and Markdown summaries", () => {
    const { before, after, overdue, later, undated } = quarter();
    const diff = diffAssessments(catalogue, before, after, AT);
    const text = formatDiffText(diff);
    expect(text).toContain("  Of 6 actions planned in the earlier assessment, 2 are closed");
    expect(text).toMatch(new RegExp(`${overdue} \\(\\w+\\): Owner: Priya Nair · due 15 January 2027 \\(overdue\\) \\(`));
    const md = formatDiffMarkdown(diff);
    expect(md).toContain("## Planned actions");
    expect(md).toMatch(new RegExp(`\\| \`${later}\` .* \\| Sam \\\\\\| Ops \\| 31 March 2027, was 20 January 2027 \\|`));
    expect(md).toMatch(new RegExp(`\\| \`${undated}\` .* \\| Alex Chen \\| Not set \\|`));
  });

  it("says when a due date slipped or an owner changed, and nothing when the plan is as it was", () => {
    const { before, after, overdue, later, undated } = quarter();
    after.actions![undated] = { owner: "Jo Park", due: "2027-02-10" };
    after.actions![overdue] = { owner: "Jo Park" };
    const { plan } = diffAssessments(catalogue, before, after, AT);
    const line = (id: string) => openPlanText(plan!.open.find((a) => a.id === id)!);
    expect(line(later)).toBe("Owner: Sam | Ops · due 31 March 2027 (was due 20 January 2027)");
    expect(line(undated)).toBe("Owner: Jo Park · due 10 February 2027 (was with Alex Chen)");
    expect(line(overdue)).toBe("Owner: Jo Park (was with Priya Nair, due 15 January 2027)");
    // Losing the date altogether is putting it back too. Being given one for the first time isn't.
    expect(planSummary(plan!)).toContain("3 are still open (2 put back)");
    // Brought forward, or unchanged: no slip to report.
    const same = diffAssessments(catalogue, before, { ...before, actions: { ...before.actions, [later]: { owner: "Sam | Ops", due: "2027-01-18" } } }, new Date(2027, 0, 1));
    expect(planSummary(same.plan!)).not.toContain("put back");
    expect(same.plan!.open.find((a) => a.id === overdue)).not.toHaveProperty("was");
  });

  it("treats a plan that was cleared as put back, not as unchanged", () => {
    const { before, after, later } = quarter();
    delete after.actions![later];
    const { plan } = diffAssessments(catalogue, before, after, AT);
    const cleared = plan!.open.find((a) => a.id === later)!;
    expect([cleared.owner, cleared.due, cleared.overdue]).toEqual([undefined, undefined, false]);
    expect(openPlanText(cleared)).toBe("(was with Sam | Ops, due 20 January 2027)");
    expect(planSummary(plan!)).toContain("1 put back");
  });

  it("names the controls that improved but are still open", () => {
    const { before, after, overdue } = quarter();
    before.answers[overdue] = "no";
    after.answers[overdue] = "partial";
    const diff = diffAssessments(catalogue, before, after, AT);
    expect(diff.controls.improved.map((c) => c.id)).toEqual([overdue]);
    expect(formatDiffText(diff)).toMatch(new RegExp(`Improved, still open:\\n    ${overdue} \\(\\w+\\): No -> Partial`));
    expect(formatDiffMarkdown(diff)).toContain(`## Improved, still open (1)\n\n- \`${overdue}\``);
  });

  it("says which closed gaps were closed by marking them N/A", () => {
    const { before, after, na, done } = quarter();
    const text = formatDiffText(diffAssessments(catalogue, before, after, AT));
    expect(text).toMatch(/Controls: \d+ closed \(1 by marking it N\/A\)/);
    expect(text).toMatch(new RegExp(`${na} \\(\\w+\\): .+ -> N/A`));
    expect(text).toMatch(new RegExp(`${done} \\(\\w+\\): .+ -> Yes`));
  });

  it("reads naturally for a single action", () => {
    expect(planSummary({ planned: 1, closed: ["MS-ID-001"], open: [], outOfScope: [] })).toBe("Of 1 action planned in the earlier assessment, 1 is closed and 0 are still open.");
  });
});
