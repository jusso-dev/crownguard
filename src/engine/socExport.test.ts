import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { fixtureAssessment } from "./fixture";
import {
  displayGap,
  socAspectsCsv,
  socAspectsTable,
  socAspectStatus,
  socDomainsTable,
  socNistCsfTable,
  socPrioritiesTable,
  socSummaryRows,
} from "./socExport";

const { catalogue } = loadCatalogueFromDisk();
const AT = new Date("2026-12-27T01:00:00Z");

describe("SOC CSV and table export", () => {
  it("exports in-app SOC assessments with status, completeness, notes and formula neutralisation", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const scopableAspect = catalogue.soc!.model.domains.find((d) => d.scopable)!.aspects[0];
    a.soc = {
      provider: "hybrid",
      answers: {
        "SOC-BUS-001": 4,
        "SOC-BUS-002": 3,
        "SOC-TEC-001": 2,
      },
      notes: {
        "SOC-BUS-001": "Board-approved charter",
      },
      outOfScope: [scopableAspect.id],
    };

    const aspects = socAspectsTable(catalogue, a);
    expect(aspects.headers[0]).toBe("Domain");
    expect(aspects.rows.length).toBeGreaterThan(10);

    const outOfScopeRow = aspects.rows.find((r) => r[1] === scopableAspect.name);
    expect(outOfScopeRow).toBeDefined();
    expect(outOfScopeRow![2]).toBe("Out of scope");
    expect(outOfScopeRow![11]).toBe("Out of scope");
    expect(outOfScopeRow![3]).toBe("");

    const notedRow = aspects.rows.find((r) => r[13].includes("SOC-BUS-001: Board-approved charter"));
    expect(notedRow).toBeDefined();

    const csv = socAspectsCsv(catalogue, a);
    expect(csv.startsWith("\uFEFFDomain,Aspect,Scope,")).toBe(true);
    expect(csv).toContain("\r\n");

    const domains = socDomainsTable(catalogue, a);
    expect(domains.rows.length).toBe(catalogue.soc!.model.domains.length);

    const priorities = socPrioritiesTable(catalogue, a);
    expect(priorities.rows.length).toBeGreaterThan(0);

    const summary = socSummaryRows(catalogue, a, AT);
    expect(summary.find(([k]) => k === "Operating model")?.[1]).toBe("Hybrid (in house and a provider)");
    expect(summary.find(([k]) => k === "Accessibility note")?.[1]).toMatch(/accessible alternative/i);
  });

  it("exports official SOC-CMM workbooks with unassessed maturity status parity and NIST CSF rows", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.soc = {
      provider: "in-house",
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "riverbend-soc-cmm.xlsx",
        importedAt: "2026-12-27T00:00:00Z",
        version: "2.4.2, advanced version",
        profile: {
          sector: "Health",
          assessors: "Alex Chen",
          socSize: "8 FTE",
          notes: "Annual board review",
        },
        domains: [
          {
            id: "business",
            name: "Business",
            maturity: 3.2,
            targetMaturity: 3.0,
            capability: null,
            aspects: [
              {
                id: "business-drivers",
                name: "Business Drivers",
                maturity: 3.2,
                capability: null,
                inScope: true,
                completeness: 0.9,
                comments: [{ ref: "", text: '=HYPERLINK("https://example.invalid")' }],
              },
              {
                id: "customers",
                name: "Customers",
                maturity: null,
                capability: null,
                inScope: true,
              },
            ],
          },
          {
            id: "technology",
            name: "Technology",
            maturity: null,
            targetMaturity: 3.0,
            capability: 2.5,
            targetCapability: 2.0,
            aspects: [
              {
                id: "log-monitoring",
                name: "Log monitoring",
                maturity: null,
                capability: 2.5,
                inScope: true,
                completeness: 0.5,
              },
              {
                id: "network-monitoring",
                name: "Network monitoring",
                maturity: null,
                capability: null,
                inScope: false,
              },
            ],
          },
        ],
        nistCsf: {
          version: "NIST CSF 2.0",
          functions: [
            {
              name: "Detect",
              maturity: 2.75,
              capability: 2.1,
              categories: [{ name: "Continuous Monitoring (DE.CM)", maturity: 2.8, capability: 2.2 }],
            },
          ],
        },
      },
    };

    const aspects = socAspectsTable(catalogue, a);
    const byName = new Map(aspects.rows.map((r) => [r[1], r]));
    expect(byName.get("Business Drivers")?.[11]).toBe("At or above target");
    expect(byName.get("Business Drivers")?.[12]).toBe("90%");
    expect(byName.get("Customers")?.[11]).toBe("Not assessed");
    expect(byName.get("Log monitoring")?.[11]).toBe("Maturity not assessed");
    expect(byName.get("Network monitoring")?.[11]).toBe("Out of scope");
    // Formula-leading assessor comments are neutralised with a leading apostrophe in CSV output.
    const wbCsv = socAspectsCsv(catalogue, a);
    expect(wbCsv).toContain("'=HYPERLINK(");

    const nist = socNistCsfTable(a);
    expect(nist.rows).toHaveLength(2);
    expect(nist.rows[0]).toEqual(["NIST CSF 2.0", "Detect", "(Function overall)", "2.75", "2.10"]);
    expect(nist.rows[1]).toEqual(["NIST CSF 2.0", "Detect", "Continuous Monitoring (DE.CM)", "2.80", "2.20"]);

    const summary = socSummaryRows(catalogue, a, AT);
    expect(summary.find(([k]) => k === "Source")?.[1]).toBe("riverbend-soc-cmm.xlsx (SOC-CMM v2.4.2, advanced version)");
    expect(summary.find(([k]) => k === "NIST CSF mapping")?.[1]).toBe("NIST CSF 2.0 (1 function)");
  });

  it("matches PDF and DOCX status labels across every aspect state", () => {
    expect(socAspectStatus({ inScope: false, maturity: 3, capability: 2 }, { maturity: 3, capability: 2 })).toBe("Out of scope");
    expect(socAspectStatus({ inScope: true, maturity: null, capability: null }, { maturity: 3, capability: 2 })).toBe("Not assessed");
    expect(socAspectStatus({ inScope: true, maturity: 2.5, capability: 2.5 }, { maturity: 3, capability: 2 })).toBe("Below target");
    expect(socAspectStatus({ inScope: true, maturity: 3.5, capability: 1.5 }, { maturity: 3, capability: 2 })).toBe("Capability below target");
    expect(socAspectStatus({ inScope: true, maturity: null, capability: 2.5 }, { maturity: 3, capability: 2 })).toBe("Maturity not assessed");
    expect(socAspectStatus({ inScope: true, maturity: 3.2, capability: 2.4 }, { maturity: 3, capability: 2 })).toBe("At or above target");
  });

  it("avoids gap rounding drift between displayed score, target and gap", () => {
    expect(displayGap(3.0, 2.95, 1)).toBe(0);
    expect(displayGap(3.0, 2.95, 2)).toBe(0.05);
    expect(displayGap(3.0, 2.75, 1)).toBe(0.2);
    expect(displayGap(3.0, 2.55, 1)).toBe(0.5);
    expect(displayGap(3.0, 3.2, 1)).toBe(0);

    // 4 Technology aspects scored [3, 3, 3, 2] average 2.75 (prints 2.8 at 1 decimal); gap against 3.0 must be 0.2, not 0.3.
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const tech = catalogue.soc!.model.domains.find((d) => d.id === "technology")!;
    const techMatQs = tech.aspects.map((asp) => catalogue.soc!.questions.find((q) => q.aspect === asp.id && q.kind === "maturity")!);
    const techCapQs = tech.aspects.map((asp) => catalogue.soc!.questions.find((q) => q.aspect === asp.id && q.kind === "capability")!);
    a.soc = {
      answers: {
        [techMatQs[0].id]: 3,
        [techMatQs[1].id]: 3,
        [techMatQs[2].id]: 3,
        [techMatQs[3].id]: 2,
        [techCapQs[0].id]: 2,
        [techCapQs[1].id]: 2,
        [techCapQs[2].id]: 2,
        [techCapQs[3].id]: 1,
      },
      outOfScope: [],
    };
    const domains = socDomainsTable(catalogue, a);
    const techRow = domains.rows.find((r) => r[0] === "Technology")!;
    expect(techRow[1]).toBe("2.8");
    expect(techRow[3]).toBe("3.0");
    expect(techRow[4]).toBe("0.2");
    expect(techRow[5]).toBe("1.8");
    expect(techRow[7]).toBe("2.0");
    expect(techRow[8]).toBe("0.2");
  });

  it("includes overall capability, full workbook profile fields and guards invalid timestamps in summary rows", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.org.name = "   ";
    a.updatedAt = "not-a-date";
    a.soc = {
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "profile-full.xlsx",
        importedAt: "2026-12-27T00:00:00Z",
        version: "2.4.2",
        profile: {
          assessmentDate: "2026-10-01",
          assessors: "Sam Taylor",
          departments: "Cyber Operations",
          assessmentType: "Self-assessment",
          assessmentStyle: "Workshop",
          sector: "Health",
          businessSize: "500-999 staff",
          organisationalModel: "Hybrid SOC",
          socSize: "10 FTE",
          yearsOperating: "4",
          region: "Australia",
          geographicOperation: "National",
          scope: "Core 24x7 monitoring",
          purpose: "Annual maturity review",
          notes: "Baseline for FY27 uplift",
        },
        domains: [
          {
            id: "technology",
            name: "Technology",
            maturity: 3.1,
            targetMaturity: 3.0,
            capability: 2.2,
            targetCapability: 2.0,
            aspects: [{ id: "log-monitoring", name: "Log monitoring", maturity: 3.1, capability: 2.2, inScope: true }],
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

    const summary = new Map(socSummaryRows(catalogue, a, AT) as [string, string][]);
    expect(summary.get("Organisation")).toBe("Untitled organisation");
    expect(summary.get("Answers as at")).toBe("not-a-date");
    expect([...summary.values()].join(" ")).not.toContain("Invalid Date");
    expect(summary.get("Department(s)")).toBe("Cyber Operations");
    expect(summary.get("Assessment type")).toBe("Self-assessment");
    expect(summary.get("Assessment style")).toBe("Workshop");
    expect(summary.get("Organisation size")).toBe("500-999 staff");
    expect(summary.get("SOC model")).toBe("Hybrid SOC");
    expect(summary.get("Years operating")).toBe("4");
    expect(summary.get("Region")).toBe("Australia");
    expect(summary.get("Geographic operation")).toBe("National");
    expect(summary.get("Overall capability")).toBe("2.20 / 3 (Managed)");
    // Target averages only over domains with capability !== null (Technology target 2.0, excluding out-of-scope Services target 3.0).
    expect(summary.get("Overall capability target")).toBe("2.00 / 3");
  });

  it("throws when the assessment has no SOC data", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    delete a.soc;
    expect(() => socAspectsTable(catalogue, a)).toThrow(/no SOC maturity answers/i);
  });
});
