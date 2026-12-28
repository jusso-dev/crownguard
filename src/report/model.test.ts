import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { emptyAssessment } from "../format/empty";
import type { Assessment } from "../format/schema";
import type { Answer } from "../format/vocab";
import { fixtureAssessment } from "../engine/fixture";
import { activeQuestions, questionPlatform } from "../engine/risk";
import { roadmapTable } from "../engine/riskExport";
import { buildAiRegisterReport, buildReport, buildSocReport } from "./model";
import { strengthsText } from "./narrative";
import { safeDayText, safeStampText } from "./text";

describe("crown jewels across platforms", () => {
  const withPlatforms = (platforms: string[]): Assessment => {
    const a: Assessment = {
      ...emptyAssessment(),
      platforms,
      jewels: [{
        id: "j1",
        name: "Tenant",
        platform: "microsoft",
        assetType: "ms-entra-tenant",
        description: "",
        classification: "confidential",
        confidentiality: 4,
        integrity: 3,
        availability: 2,
        regulations: [],
        exposures: [],
        businessProcesses: "",
      }],
    };
    const yes: Record<string, Answer> = {};
    for (const x of activeQuestions(catalogue, { ...a, platforms: ["microsoft"] })) yes[x.id] = "yes";
    return { ...a, answers: yes };
  };

  it("keeps another platform's open controls off the jewel's roadmap entries", () => {
    const report = buildReport(catalogue, withPlatforms(["microsoft", "aws"]));
    expect(report.roadmap.length).toBeGreaterThan(0);
    for (const item of report.roadmap) {
      expect(questionPlatform(catalogue, ["microsoft", "aws"])(item.question)).toBe("aws");
      expect(item.jewels).toEqual([]);
    }
  });
});

describe("report model guards and SOC capability targets", () => {
  it("averages overallCapabilityTarget only over in-scope domains with capability scores", () => {
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    a.soc = {
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "cap-scope.xlsx",
        importedAt: "2026-10-08T00:00:00Z",
        domains: [
          {
            id: "technology",
            name: "Technology",
            maturity: 3.0,
            targetMaturity: 3.0,
            capability: 2.2,
            targetCapability: 2.0,
            aspects: [{ id: "log-monitoring", name: "Log monitoring", maturity: 3.0, capability: 2.2, inScope: true }],
          },
          {
            id: "services",
            name: "Services",
            maturity: null,
            targetMaturity: 3.0,
            capability: null,
            targetCapability: 3.0,
            aspects: [{ id: "threat-hunting", name: "Threat hunting", maturity: null, capability: null, inScope: false }],
          },
        ],
      },
    };
    const model = buildSocReport(catalogue, a);
    expect(model.soc.overallCapability).toBe(2.2);
    expect(model.soc.overallCapabilityTarget).toBe(2);

    // When no capability domain is assessed, overallCapabilityTarget is null rather than averaging out-of-scope targets.
    a.soc.workbook!.domains[0].capability = null;
    a.soc.workbook!.domains[0].aspects[0].capability = null;
    const unassessed = buildSocReport(catalogue, a);
    expect(unassessed.soc.overallCapability).toBeNull();
    expect(unassessed.soc.overallCapabilityTarget).toBeNull();
  });

  it("guards blank organisation names, invalid timestamps and non-ISO dates", () => {
    const a = emptyAssessment();
    a.org.name = "   ";
    a.updatedAt = "not-a-date";
    a.aiRegister = {
      dateConfirmation: { by: "the accountable official", on: "   " },
      entries: [],
    };
    const aiModel = buildAiRegisterReport(catalogue, a, new Date("2026-10-08T00:00:00Z"));
    expect(aiModel.header.org).toBe("Organisation");
    expect(aiModel.header.answersAsAt).toBeNull();
    expect(aiModel.aiRegister.dateConfirmation).toEqual({ by: "the accountable official", on: undefined });

    expect(safeDayText("2026-09-15")).toBe("15 September 2026");
    expect(safeDayText("2026-02-31")).toBe("2026-02-31");
    expect(safeDayText("October 2026")).toBe("October 2026");
    expect(safeDayText("not-a-date")).toBe("not-a-date");
    expect(safeDayText("   ")).toBe("");

    expect(safeStampText("2026-09-15")).toBe("15 September 2026");
    expect(safeStampText("2026-02-31")).toBe("2026-02-31");
    expect(safeStampText("not-a-date")).toBe("not-a-date");
    expect(safeStampText("2026-10-08T04:00:00.000Z")).not.toContain("Invalid Date");
    expect(safeStampText("")).toBe("");
  });
});

it("says a fix's licence isn't compared with anything when no tier is chosen, here and in the workbook", () => {
  const a = { ...fixtureAssessment(catalogue, ["microsoft"]), licence: {} };
  const report = buildReport(catalogue, a);
  expect(report.licenceNames).toEqual([`${catalogue.platforms.get("microsoft")!.platform.name}: not specified`]);
  const gaps = report.findings.flatMap((f) => f.items).map((f) => f.licenceGap).filter(Boolean);
  expect(gaps.length).toBeGreaterThan(0);
  for (const gap of gaps) expect(gap).toMatch(/ \(licence tier not specified\)$/);
  const { headers, rows } = roadmapTable(catalogue, a);
  const cells = rows.map((r) => r[headers.indexOf("Licence needed")]).filter(Boolean);
  expect(cells).toHaveLength(gaps.length);
  for (const cell of cells) expect(cell).toMatch(/ \(licence tier not specified\)$/);
});

it("calls an area strong only once three of its controls have a definite answer", () => {
  const a: Assessment = { ...fixtureAssessment(catalogue, ["microsoft"]), notes: {} };
  const platformOf = questionPlatform(catalogue, a.platforms);
  const domains = new Map<string, ReturnType<typeof activeQuestions>>();
  for (const q of activeQuestions(catalogue, a)) if (platformOf(q) === "microsoft") domains.set(q.domain, [...(domains.get(q.domain) ?? []), q]);
  const [domain, questions] = [...domains].find(([, qs]) => qs.length >= 4)!;
  const strong = (answers: Answer[]) => {
    const given = Object.fromEntries(questions.map((q, i) => [q.id, answers[i] ?? "na"]));
    // N/A needs a reason to count as an answer.
    const notes = Object.fromEntries(questions.map((q) => [q.id, "Not used here."]));
    return buildReport(catalogue, { ...a, answers: given, notes }).strengths.strongDomains.map((d) => d.domain);
  };
  expect(strong(["yes"])).toEqual([]);
  expect(strong(["yes", "yes", "na"])).toEqual([]);
  expect(strong(["yes", "yes", "yes"])).toEqual([domain]);
  expect(strong(["yes", "no", "no"])).toEqual([]);
  const one = { ...a, answers: Object.fromEntries(questions.map((q) => [q.id, "yes" as const])) };
  expect(strengthsText(buildReport(catalogue, one))).toMatch(/ Its strongest area is [^.]+ \(100%\)\./);
});
