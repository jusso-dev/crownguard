import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { emptyAssessment } from "../format/empty";
import { fixtureAssessment } from "./fixture";
import { notApplicableTable, riskRegisterCsv, riskRegisterTable, riskSummaryRows, roadmapTable } from "./riskExport";

describe("risk register export", () => {
  it("builds structured risk register, roadmap, N/A and summary tables ordered by risk", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const register = riskRegisterTable(catalogue, a);
    expect(register.headers[0]).toBe("Crown jewel");
    expect(register.rows).toHaveLength(a.jewels.length);

    // Highest risk score first.
    const scores = register.rows.map((r) => Number(r[10].split("/")[0]));
    for (let i = 1; i < scores.length; i++) expect(scores[i - 1]).toBeGreaterThanOrEqual(scores[i]);

    const roadmap = roadmapTable(catalogue, a);
    expect(roadmap.headers[0]).toBe("Phase");
    expect(roadmap.rows.length).toBeGreaterThan(0);
    expect(roadmap.rows[0][1]).toBe("1");

    const na = notApplicableTable(catalogue, a);
    expect(na.rows.length).toBeGreaterThan(0);
    expect(na.rows.every((r) => r[5].length > 0)).toBe(true);

    const summary = riskSummaryRows(catalogue, a, new Date("2026-10-08T00:00:00Z"));
    const keys = summary.map(([k]) => k);
    expect(keys).toContain("Organisation");
    expect(keys).toContain("Control posture");
    expect(keys).toContain("Scoring method");
    expect(keys).toContain("Accessibility note");
  });

  it("neutralises CSV formula injection and starts with UTF-8 BOM and CRLF", () => {
    const a = emptyAssessment();
    a.org.name = "Formula Test Pty Ltd";
    a.platforms = ["microsoft"];
    a.jewels = [
      {
        id: "j1",
        name: "=HYPERLINK(\"http://evil.example\")",
        platform: "microsoft",
        assetType: "ms-entra-tenant",
        description: "+1+1, \"quoted\"",
        classification: "confidential",
        confidentiality: 4,
        integrity: 4,
        availability: 3,
        regulations: ["privacy-act"],
        exposures: ["standing-admin"],
        businessProcesses: "@cmd",
      },
    ];
    const csv = riskRegisterCsv(catalogue, a);
    expect(csv.startsWith("\uFEFFCrown jewel,")).toBe(true);
    expect(csv).toContain("\r\n");
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
    expect(csv).toContain(`"'+1+1, ""quoted"""`);
    expect(csv).toContain("'@cmd");
  });
});
