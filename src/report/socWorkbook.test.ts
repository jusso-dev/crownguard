import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { fixtureAssessment } from "../engine/fixture";
import { readXlsxWorkbook } from "../lib/xlsxRead";
import { buildSocXlsx } from "./socWorkbook";

const { catalogue } = loadCatalogueFromDisk();
const AT = new Date("2026-12-27T01:00:00Z");

describe("SOC XLSX workbook export", () => {
  it("builds a valid multi-sheet workbook including Improvement priorities and NIST CSF alignment when present", async () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.soc = {
      provider: "hybrid",
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "riverbend-soc.xlsx",
        importedAt: "2026-12-27T00:00:00Z",
        version: "2.4.2, advanced version",
        domains: [
          {
            id: "business",
            name: "Business",
            maturity: 2.2,
            targetMaturity: 3.0,
            capability: null,
            aspects: [{ id: "business-drivers", name: "Business Drivers", maturity: 2.2, capability: null, inScope: true }],
          },
        ],
        nistCsf: {
          version: "NIST CSF 2.0",
          functions: [
            {
              name: "Respond",
              maturity: 2.4,
              capability: 1.8,
              categories: [{ name: "Incident Management (RS.MA)", maturity: 2.4, capability: 1.8 }],
            },
          ],
        },
      },
    };

    const bytes = buildSocXlsx(catalogue, a, AT);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);

    const wb = await readXlsxWorkbook(bytes);
    expect(wb.sheetNames).toEqual(["Aspect profile", "Domain summary", "Improvement priorities", "NIST CSF alignment", "Summary"]);

    const aspects = await wb.readSheet("Aspect profile");
    expect(aspects?.cell("A1")).toBe("Domain");
    expect(aspects?.cell("B2")).toBe("Business Drivers");

    const priorities = await wb.readSheet("Improvement priorities");
    expect(priorities?.cell("A2")).toBe("Maturity");

    const nist = await wb.readSheet("NIST CSF alignment");
    expect(nist?.cell("B2")).toBe("Respond");

    const summary = await wb.readSheet("Summary");
    expect(summary?.rows.some((r) => r.cells.A === "Source" && r.cells.B?.includes("riverbend-soc.xlsx"))).toBe(true);
  });

  it("omits Improvement priorities and NIST CSF alignment sheets when none apply", async () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.soc = {
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "on-target.xlsx",
        importedAt: "2026-12-27T00:00:00Z",
        domains: [
          {
            id: "business",
            name: "Business",
            maturity: 4.0,
            targetMaturity: 3.0,
            capability: null,
            aspects: [{ id: "business-drivers", name: "Business Drivers", maturity: 4.0, capability: null, inScope: true }],
          },
        ],
      },
    };

    const wb = await readXlsxWorkbook(buildSocXlsx(catalogue, a, AT));
    expect(wb.sheetNames).toEqual(["Aspect profile", "Domain summary", "Summary"]);
  });
});
