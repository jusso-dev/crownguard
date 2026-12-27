import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { fixtureAssessment } from "./fixture";
import {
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
    expect(byName.get("Business Drivers")?.[11]).toBe("On target");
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
    expect(summary.find(([k]) => k === "NIST CSF mapping")?.[1]).toBe("NIST CSF 2.0 (1 functions)");
  });

  it("matches PDF and DOCX status labels across every aspect state", () => {
    expect(socAspectStatus({ inScope: false, maturity: 3, capability: 2 }, { maturity: 3, capability: 2 })).toBe("Out of scope");
    expect(socAspectStatus({ inScope: true, maturity: null, capability: null }, { maturity: 3, capability: 2 })).toBe("Not assessed");
    expect(socAspectStatus({ inScope: true, maturity: 2.5, capability: 2.5 }, { maturity: 3, capability: 2 })).toBe("Below target");
    expect(socAspectStatus({ inScope: true, maturity: 3.5, capability: 1.5 }, { maturity: 3, capability: 2 })).toBe("Capability gap");
    expect(socAspectStatus({ inScope: true, maturity: null, capability: 2.5 }, { maturity: 3, capability: 2 })).toBe("Maturity not assessed");
    expect(socAspectStatus({ inScope: true, maturity: 3.2, capability: 2.4 }, { maturity: 3, capability: 2 })).toBe("On target");
  });

  it("throws when the assessment has no SOC data", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    delete a.soc;
    expect(() => socAspectsTable(catalogue, a)).toThrow(/no SOC maturity answers/i);
  });
});
