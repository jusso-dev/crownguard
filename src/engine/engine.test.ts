import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import type { Question } from "../content/schema";
import { emptyAssessment } from "../format/empty";
import { essentialEight } from "./maturity";
import { activeQuestions, assessAll, assessJewel, bandOf, explainJewelRisk, gapStats, impactBreakdown, impactOf, isHighRisk, likelihoodOf, overallPosture, scoreOf } from "./risk";
import { fixtureAssessment } from "./fixture";
import { assessmentRoadmap, buildRoadmap, fixScopes, isOverdue, phaseDue, phases, plannedFor, projectFixes, topActions } from "./roadmap";
import type { Answer } from "../format/vocab";
import type { Assessment, CrownJewel } from "../format/schema";

const q = (id: string, over: Partial<Question> = {}): Question => ({
  id,
  module: "core",
  domain: "identity",
  appliesTo: ["tenant"],
  severity: "high",
  question: "Is it done?",
  why: "Because it matters a great deal.",
  yesLooksLike: "It is done properly.",
  remediation: "Do the thing properly, everywhere.",
  effort: "M",
  licence: [],
  sources: ["src"],
  refs: [],
  e8: [],
  essentials: [],
  ...over,
});

const jewel = (over: Partial<CrownJewel> = {}): CrownJewel => ({
  id: "j1",
  name: "Tenant",
  platform: "microsoft",
  assetType: "tenant",
  description: "",
  classification: "confidential",
  confidentiality: 4,
  integrity: 3,
  availability: 2,
  regulations: [],
  exposures: [],
  businessProcesses: "",
  ...over,
});

describe("scoring", () => {
  it("never counts unknown or unanswered as compliant", () => {
    const qs = [q("MS-ID-001"), q("MS-ID-002"), q("MS-ID-003")];
    const s = gapStats(qs, { "MS-ID-001": "yes", "MS-ID-002": "unknown" });
    expect(s.weight).toBe(9);
    expect(s.gap).toBe(6);
    expect(s.unknownWeight).toBe(6);
  });

  it("excludes N/A from the denominator", () => {
    const s = gapStats([q("MS-ID-001"), q("MS-ID-002")], { "MS-ID-001": "yes", "MS-ID-002": "na" });
    expect(scoreOf(s)).toBe(1);
    expect(scoreOf(gapStats([q("MS-ID-002")], { "MS-ID-002": "na" }))).toBeNull();
  });

  it("uplifts impact for regulated or highly confidential data, capped at 5", () => {
    expect(impactOf(jewel())).toBe(4);
    expect(impactOf(jewel({ regulations: ["privacy-act"] }))).toBe(5);
    expect(impactOf(jewel({ confidentiality: 5, classification: "highly-confidential" }))).toBe(5);
  });

  it("maps gap ratio and exposures onto likelihood", () => {
    expect(likelihoodOf({ weight: 10, gap: 0}, 0, false)).toBe(1);
    expect(likelihoodOf({ weight: 10, gap: 10}, 0, false)).toBe(5);
    expect(likelihoodOf({ weight: 10, gap: 5}, 2, false)).toBe(4);
    expect(likelihoodOf({ weight: 10, gap: 0}, 0, true)).toBe(3);
  });

  it("bands the 5x5 matrix", () => {
    expect([1, 4, 5, 9, 10, 16, 20, 25].map(bandOf)).toEqual([
      "Low", "Low", "Medium", "Medium", "High", "High", "Extreme", "Extreme",
    ]);
  });

  it("scores a crown jewel end to end", () => {
    const qs = [
      q("MS-ID-001", { severity: "critical" }),
      q("MS-ID-002"),
      q("MS-ID-003", { appliesTo: ["other"] }),
      q("MS-ID-004", { appliesTo: ["*"], severity: "low" }),
    ];
    const r = assessJewel(jewel({ exposures: ["guest-access"] }), qs, { "MS-ID-001": "no", "MS-ID-002": "yes", "MS-ID-004": "yes" });
    expect(r.gaps.map((g) => g.question.id)).toEqual(["MS-ID-001"]);
    expect(r.impact).toBe(4);
    // ratio 4/8 → 3, +0.5 exposure → 3.5 → 4
    expect(r.likelihood).toBe(4);
    expect(r.band).toBe("High");
    expect(r.confidence).toBe(1);
  });

  it("explains impact uplift, gap ratio, exposures and critical-control floor accurately", () => {
    expect(impactBreakdown(jewel({ confidentiality: 3, integrity: 2, availability: 2 }))).toEqual({
      base: 3,
      uplift: 0,
      hasObligations: false,
      isHighlyConfidential: false,
      capped: false,
      impact: 3,
    });
    expect(impactBreakdown(jewel({ confidentiality: 5, regulations: ["privacy-act"], classification: "highly-confidential" }))).toEqual({
      base: 5,
      uplift: 1,
      hasObligations: true,
      isHighlyConfidential: true,
      capped: true,
      impact: 5,
    });

    const qs = [
      q("MS-ID-001", { severity: "critical" }),
      q("MS-ID-002", { severity: "high" }),
      q("MS-ID-003", { severity: "high" }),
      q("MS-ID-004", { severity: "high" }),
      q("MS-ID-005", { severity: "high" }),
    ];
    // 1 critical gap out of 16 total weight -> gap ratio 0.25 -> raw likelihood 2.0, floored to 3 by open critical gap.
    const floored = explainJewelRisk(jewel({ confidentiality: 3, integrity: 3, availability: 3 }), qs, {
      "MS-ID-001": "no",
      "MS-ID-002": "yes",
      "MS-ID-003": "yes",
      "MS-ID-004": "yes",
      "MS-ID-005": "yes",
    });
    expect(floored.weightedGapRatio).toBeCloseTo(0.25);
    expect(floored.gapContribution).toBeCloseTo(1);
    expect(floored.rawLikelihood).toBeCloseTo(2);
    expect(floored.criticalGapCount).toBe(1);
    expect(floored.criticalFloorApplied).toBe(true);
    expect(floored.likelihood).toBe(3);
    expect(floored.score).toBe(9);
    expect(floored.band).toBe("Medium");

    // Adding 2 exposures pushes raw likelihood to 3.0, so the critical floor is no longer needed.
    const unfloored = explainJewelRisk(
      jewel({ confidentiality: 3, integrity: 3, availability: 3, exposures: ["guest-access", "standing-admin"] }),
      qs,
      { "MS-ID-001": "no", "MS-ID-002": "yes", "MS-ID-003": "yes", "MS-ID-004": "yes", "MS-ID-005": "yes" },
    );
    expect(unfloored.exposureContribution).toBeCloseTo(1);
    expect(unfloored.rawLikelihood).toBeCloseTo(3);
    expect(unfloored.criticalFloorApplied).toBe(false);
    expect(unfloored.likelihood).toBe(3);
  });

  it("includes an aws-ai-agents finding at the question's severity", () => {
    const qs = [
      q("AWS-AI-001", { appliesTo: ["aws-ai-agents"], severity: "high", domain: "ai-agents" }),
      q("AWS-AI-004", { appliesTo: ["aws-ai-agents"], severity: "low", domain: "ai-agents" }),
      q("AWS-NET-008", { appliesTo: ["aws-workloads", "aws-ai-agents"], severity: "medium", domain: "network-workloads" }),
    ];
    const r = assessJewel(
      jewel({ platform: "aws", assetType: "aws-ai-agents", name: "Bedrock claims agent" }),
      qs,
      { "AWS-AI-001": "no", "AWS-AI-004": "yes", "AWS-NET-008": "yes" },
    );
    expect(r.gaps.map((g) => g.question.id)).toEqual(["AWS-AI-001"]);
    expect(r.gaps[0]?.question.severity).toBe("high");
    expect(r.band).not.toBe("Low");
  });
});

describe("essential eight", () => {
  it("requires every lower level before a higher one", () => {
    const qs = [
      q("MS-ID-001", { e8: [{ strategy: "mfa", level: 1 }] }),
      q("MS-ID-002", { e8: [{ strategy: "mfa", level: 2 }] }),
      q("MS-ID-003", { e8: [{ strategy: "mfa", level: 3 }] }),
    ];
    const mfa = (answers: Record<string, "yes" | "no">) => essentialEight(qs, answers).find((r) => r.strategy === "mfa")!;
    expect(mfa({ "MS-ID-001": "no", "MS-ID-002": "yes", "MS-ID-003": "yes" }).level).toBe(0);
    expect(mfa({ "MS-ID-001": "yes", "MS-ID-002": "no", "MS-ID-003": "yes" }).level).toBe(1);
    expect(mfa({ "MS-ID-001": "yes", "MS-ID-002": "yes", "MS-ID-003": "yes" }).level).toBe(3);
  });

  it("stops at an unassessed level and reports uncovered strategies as null", () => {
    const qs = [q("MS-ID-001", { e8: [{ strategy: "mfa", level: 1 }] }), q("MS-ID-002", { e8: [{ strategy: "mfa", level: 3 }] })];
    const results = essentialEight(qs, { "MS-ID-001": "yes", "MS-ID-002": "yes" });
    expect(results.find((r) => r.strategy === "mfa")).toMatchObject({ level: 1, ceiling: 3, unasked: 2 });
    expect(results.find((r) => r.strategy === "regular-backups")?.level).toBeNull();
  });

  it("passes through a level ASD defines with no new requirements (patching operating systems at ML2)", () => {
    const os = (qs: ReturnType<typeof q>[], answers: Record<string, "yes" | "no">) => essentialEight(qs, answers).find((r) => r.strategy === "patch-operating-systems")!;
    const ml1 = q("MS-END-005", { e8: [{ strategy: "patch-operating-systems", level: 1 }] });
    const ml3 = q("MS-END-010", { e8: [{ strategy: "patch-operating-systems", level: 3 }] });
    expect(os([ml1], { "MS-END-005": "yes" })).toMatchObject({ level: 2, ceiling: 2, unasked: null });
    expect(os([ml1, ml3], { "MS-END-005": "yes", "MS-END-010": "yes" })).toMatchObject({ level: 3, ceiling: 3 });
    expect(os([ml1, ml3], { "MS-END-005": "yes", "MS-END-010": "no" })).toMatchObject({ level: 2, blockers: [ml3] });
    expect(os([ml1, ml3], { "MS-END-005": "no", "MS-END-010": "yes" }).level).toBe(0);
  });
});

describe("roadmap", () => {
  it("puts critical gaps first, then orders by risk reduction per unit effort", () => {
    const qs = [
      q("MS-ID-001", { severity: "low", effort: "S" }),
      q("MS-ID-002", { severity: "high", effort: "S" }),
      q("MS-ID-003", { severity: "high", effort: "L" }),
      q("MS-ID-004", { severity: "critical", effort: "M" }),
      q("MS-ID-005", { severity: "medium", effort: "S" }),
      q("MS-ID-006", { severity: "low", effort: "L" }),
    ];
    const items = buildRoadmap(qs, [jewel()], { "MS-ID-005": "yes" }, () => "microsoft");
    expect(items.map((i) => i.question.id)).toEqual(["MS-ID-004", "MS-ID-002", "MS-ID-001", "MS-ID-003", "MS-ID-006"]);
    expect(items.find((i) => i.question.id === "MS-ID-004")?.phase).toBe("0–30 days");
    expect(items.at(-1)?.phase).toBe("61–90 days");
  });

  it("doesn't let how many crown jewels a lesser control touches push it above a critical one", () => {
    const broad = q("MS-ID-001", { severity: "medium", effort: "S", appliesTo: ["*"] });
    const narrow = q("MS-ID-002", { severity: "critical", effort: "L", appliesTo: ["ms-one"] });
    const jewels = Array.from({ length: 8 }, (_, i) => jewel({ id: `j${i}`, assetType: i ? "ms-other" : "ms-one" }));
    const items = buildRoadmap([broad, narrow], jewels, {}, () => "microsoft");
    expect(items[1].priority).toBeGreaterThan(items[0].priority);
    expect(items.map((i) => i.question.id)).toEqual(["MS-ID-002", "MS-ID-001"]);
  });

  it("only credits a control to jewels on its own platform", () => {
    const ms = q("MS-ID-001", { appliesTo: ["*"] });
    const aws = q("AWS-IAM-001", { appliesTo: ["*"] });
    const tenant = jewel();
    const account = jewel({ id: "j2", platform: "aws", assetType: "aws-account" });
    const items = buildRoadmap([ms, aws], [tenant, account], {}, (x) => (x === ms ? "microsoft" : "aws"));
    expect(items.find((i) => i.question === ms)?.jewels).toEqual([tenant]);
    expect(items.find((i) => i.question === aws)?.jewels).toEqual([account]);
  });
});

describe("owners and due dates", () => {
  it("adds what is recorded to the roadmap without changing its order or any score", () => {
    const plain = fixtureAssessment(catalogue, ["microsoft"]);
    const before = assessmentRoadmap(catalogue, plain);
    const [first, second] = before.map((r) => r.question.id);
    const planned: Assessment = { ...plain, actions: { [first]: { owner: "  Alex Chen ", due: "2027-01-15" }, [second]: { due: "2027-02-01" } } };
    const after = assessmentRoadmap(catalogue, planned);

    expect(after.map((r) => r.question.id)).toEqual(before.map((r) => r.question.id));
    expect(after[0]).toMatchObject({ owner: "Alex Chen", due: "2027-01-15" });
    expect(after[1].owner).toBeUndefined();
    expect(after[1].due).toBe("2027-02-01");
    expect(assessAll(catalogue, planned)).toEqual(assessAll(catalogue, plain));
    expect(overallPosture(catalogue, planned)).toEqual(overallPosture(catalogue, plain));
  });

  it("ignores blank owners, impossible dates and inherited keys", () => {
    expect(plannedFor({ "MS-ID-001": { owner: "   ", due: "2027-02-31" } }, "MS-ID-001")).toEqual({});
    expect(plannedFor({ "MS-ID-001": { due: "0026-12-01" } }, "MS-ID-001")).toEqual({});
    expect(plannedFor({}, "constructor")).toEqual({});
    expect(plannedFor(undefined, "MS-ID-001")).toEqual({});
  });

  it("works out each phase's last day from the user's own calendar day", () => {
    const lateEvening = new Date(2026, 11, 27, 23, 30);
    expect(phases.map((p) => phaseDue(p, lateEvening))).toEqual(["2027-01-26", "2027-02-25", "2027-03-27"]);
  });

  it("counts an action as overdue only once its due day has passed where the user is", () => {
    const lateOnTheDay = new Date(2027, 0, 15, 23, 59);
    expect(isOverdue("2027-01-15", lateOnTheDay)).toBe(false);
    expect(isOverdue("2027-01-14", new Date(2027, 0, 15, 0, 1))).toBe(true);
    expect(isOverdue(undefined, lateOnTheDay)).toBe(false);
  });
});

describe("roadmap parts offered for projection", () => {
  const roadmapOf = (qs: Question[], blank: string[] = []) =>
    buildRoadmap(qs, [jewel()], Object.fromEntries(qs.filter((x) => !blank.includes(x.id)).map((x) => [x.id, "no" as const])), () => "microsoft");
  const ids = (qs: Question[], blank?: string[]) => Object.fromEntries(fixScopes(roadmapOf(qs, blank)).map((s) => [s.id, s.items.map((i) => i.question.id)]));
  const n = (count: number, over: Partial<Question>, from = 1) =>
    Array.from({ length: count }, (_, i) => q(`MS-ID-${String(from + i).padStart(3, "0")}`, over));

  it("keeps the first 30 days when it has as many actions as the top of the list but not the same ones", () => {
    // Fifteen equal gaps put five in the first 30 days. The first isn't answered yet, so it isn't one of the top five.
    const scopes = ids(n(15, {}), ["MS-ID-001"]);
    expect(scopes.top).toEqual(["MS-ID-002", "MS-ID-003", "MS-ID-004", "MS-ID-005", "MS-ID-006"]);
    expect(scopes["30"]).toEqual(["MS-ID-001", "MS-ID-002", "MS-ID-003", "MS-ID-004", "MS-ID-005"]);
  });

  it("offers no top of the list until something is answered", () => {
    const qs = n(6, {});
    expect(topActions(roadmapOf(qs, qs.map((x) => x.id)))).toEqual([]);
    expect(Object.keys(ids(qs, qs.map((x) => x.id)))).toEqual(["30", "60", "all"]);
  });

  it("leaves out a part that repeats an earlier one, even when they aren't next to each other", () => {
    // Seven equal gaps: the first 60 days are the top five, with a different first 30 days in between.
    const offered = (qs: Question[]) => fixScopes(roadmapOf(qs)).map((s) => s.id);
    expect(offered(n(7, {}))).toEqual(["top", "30", "all"]);
    expect(offered(n(1, {}))).toEqual(["top"]);
    expect(fixScopes([])).toEqual([]);
  });
});

describe("projected risk once fixes are in place", () => {
  const assessment = fixtureAssessment(catalogue, ["microsoft", "aws"]);
  const roadmap = assessmentRoadmap(catalogue, assessment);

  it("matches the scores after the same controls are answered Yes", () => {
    const ids = roadmap.slice(0, 5).map((r) => r.question.id);
    const projection = projectFixes(catalogue, assessment, ids);
    const done: Assessment = { ...assessment, answers: { ...assessment.answers, ...Object.fromEntries(ids.map((id) => [id, "yes" as const])) } };
    const rescored = new Map(assessAll(catalogue, done).map((r) => [r.jewel.id, r.score]));

    expect(projection.posture).toEqual({ before: overallPosture(catalogue, assessment).score, after: overallPosture(catalogue, done).score });
    expect(projection.posture.after!).toBeGreaterThan(projection.posture.before!);
    expect(projection.jewels.map((j) => j.before.jewel.id)).toEqual(assessAll(catalogue, assessment).map((r) => r.jewel.id));
    for (const j of projection.jewels) expect(j.after.score).toBe(rescored.get(j.before.jewel.id));
  });

  it("never raises a score, and leaves only exposure-driven risk once every gap is closed", () => {
    const projection = projectFixes(catalogue, assessment, roadmap.map((r) => r.question.id));
    expect(projection.posture.after).toBe(1);
    for (const j of projection.jewels) {
      expect(j.after.score).toBeLessThanOrEqual(j.before.score);
      expect(j.after.gaps).toEqual([]);
      expect(j.after.likelihood).toBe(likelihoodOf({ weight: 1, gap: 0 }, j.after.jewel.exposures.length, false));
    }
    expect(projection.highRisks.after).toBe(projection.jewels.filter((j) => isHighRisk(j.after.band)).length);
  });

  it("leaves the assessment itself unchanged and changes nothing when no fixes are picked", () => {
    const copy = structuredClone(assessment);
    projectFixes(catalogue, assessment, roadmap.map((r) => r.question.id));
    expect(assessment).toEqual(copy);
    const none = projectFixes(catalogue, assessment, []);
    expect(none.posture.after).toBe(none.posture.before);
    for (const j of none.jewels) expect(j.after).toEqual(j.before);
  });

  it("keeps crown jewels that share an id apart", () => {
    const [first, second] = assessment.jewels;
    const twins: Assessment = { ...assessment, jewels: [{ ...first, id: "same" }, { ...second, id: "same" }] };
    const projection = projectFixes(catalogue, twins, []);
    expect(projection.jewels).toHaveLength(2);
    for (const j of projection.jewels) expect(j.after.jewel).toBe(j.before.jewel);
  });
});

describe("crown jewels across platforms", () => {
  const withPlatforms = (platforms: string[]): Assessment => {
    const a: Assessment = { ...emptyAssessment(), platforms, jewels: [jewel({ assetType: "ms-entra-tenant" })] };
    const yes: Record<string, Answer> = {};
    for (const x of activeQuestions(catalogue, { ...a, platforms: ["microsoft"] })) yes[x.id] = "yes";
    return { ...a, answers: yes };
  };

  it("scores a jewel only on its own platform's questions", () => {
    const alone = assessAll(catalogue, withPlatforms(["microsoft"]))[0]!;
    const both = assessAll(catalogue, withPlatforms(["microsoft", "aws"]))[0]!;
    expect(alone.gaps).toEqual([]);
    expect(both).toEqual(alone);
  });
});
