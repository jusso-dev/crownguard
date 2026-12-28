import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { emptyAssessment } from "../format/empty";
import { fixtureAssessment } from "./fixture";
import { ismBaselineReport } from "./ism";
import { activeQuestions, effectiveAnswers } from "./risk";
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

    a.jewels[0] = {
      ...a.jewels[0],
      name: ' =HYPERLINK("http://evil.example")',
      description: "\n=1+1",
      businessProcesses: "  -2+3",
    };
    const hardened = riskRegisterCsv(catalogue, a);
    expect(hardened).toContain(`"' =HYPERLINK(""http://evil.example"")"`);
    expect(hardened).toContain(`"'\n=1+1"`);
    expect(hardened).toContain("'  -2+3");
  });

  it("falls back to Untitled organisation when org.name is blank and guards invalid timestamps", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.org.name = "   ";
    a.updatedAt = "not-a-valid-timestamp";

    const summary = riskSummaryRows(catalogue, a, new Date("2026-10-08T00:00:00Z"));
    expect(summary.find(([k]) => k === "Organisation")?.[1]).toBe("Untitled organisation");
    expect(summary.find(([k]) => k === "Answers as at")).toBeUndefined();
    expect(summary.flat().join(" ")).not.toContain("Invalid Date");

    const emptyOrg = { ...a, org: { ...a.org, name: "" } };
    const badAsAt = riskSummaryRows(catalogue, emptyOrg, new Date("not-a-date"));
    expect(badAsAt.find(([k]) => k === "Organisation")?.[1]).toBe("Untitled organisation");
    expect(badAsAt.find(([k]) => k === "Exported")).toBeUndefined();
    expect(badAsAt.flat().join(" ")).not.toContain("Invalid Date");
  });

  it("lists each action's owner and due date in the roadmap, blank when nothing is recorded", () => {
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    const id = roadmapTable(catalogue, a).rows[0][2];
    a.actions = { [id]: { owner: "Alex Chen", due: "2027-01-15" } };
    const { headers, rows } = roadmapTable(catalogue, a, new Date(2027, 0, 15));
    const owner = headers.indexOf("Owner");
    expect(headers.slice(owner, owner + 3)).toEqual(["Owner", "Due date", "Overdue"]);
    expect(rows[0].slice(owner, owner + 3)).toEqual(["Alex Chen", "2027-01-15", "No"]);
    expect(rows[1].slice(owner, owner + 3)).toEqual(["", "", ""]);
    expect(roadmapTable(catalogue, a, new Date(2027, 0, 16)).rows[0][owner + 2]).toBe("Yes");
    for (const r of rows) expect(r).toHaveLength(headers.length);
  });

  it("includes ASD Essentials refs and ISM baseline annotations in roadmapTable only when enabled", () => {
    const base = fixtureAssessment(catalogue, ["microsoft"]);
    base.answers["MS-ID-001"] = "no";

    const plainRoadmap = roadmapTable(catalogue, base);
    const refsCol = plainRoadmap.headers.indexOf("Framework references");
    expect(refsCol).toBe(16);
    const plainMfa = plainRoadmap.rows.find((r) => r[2] === "MS-ID-001");
    expect(plainMfa).toBeDefined();
    expect(plainMfa![refsCol]).not.toContain("Essentials ");
    expect(plainMfa![refsCol]).not.toContain("baseline:");

    const withEnterpriseIt = { ...base, essentials: { chapter: "enterprise-it" as const } };
    const entRoadmap = roadmapTable(catalogue, withEnterpriseIt);
    expect(entRoadmap.headers).toEqual(plainRoadmap.headers);
    const entMfa = entRoadmap.rows.find((r) => r[2] === "MS-ID-001")!;
    expect(entMfa[refsCol]).toContain("Essentials IT.PRO-13.4 (IS)");
    expect(entMfa[refsCol]).not.toContain("(provisional ID)");
    expect(entMfa[refsCol]).not.toContain("CL.PRO-13.x5");

    const withCloud = { ...base, essentials: { chapter: "cloud" as const } };
    const cloudRoadmap = roadmapTable(catalogue, withCloud);
    const cloudMfa = cloudRoadmap.rows.find((r) => r[2] === "MS-ID-001")!;
    expect(cloudMfa[refsCol]).toContain("Essentials CL.PRO-13.x5 (provisional ID) (IS)");
    expect(cloudMfa[refsCol]).not.toContain("IT.PRO-13.4");

    const withIsm = { ...base, ismBaseline: "OFFICIAL_SENSITIVE" as const };
    const ismRoadmap = roadmapTable(catalogue, withIsm);
    expect(ismRoadmap.headers).toEqual(plainRoadmap.headers);
    const baseline = ismBaselineReport(catalogue, activeQuestions(catalogue, withIsm), effectiveAnswers(withIsm), "OFFICIAL_SENSITIVE");
    expect(baseline.findings.length).toBeGreaterThan(0);
    const first = baseline.findings[0];
    const annotatedRow = ismRoadmap.rows.find((r) => r[2] === first.question.id)!;
    expect(annotatedRow[refsCol]).toContain(`ISM OFFICIAL: Sensitive baseline: ${first.controls.join(", ")}`);

    const summary = riskSummaryRows(catalogue, withIsm, new Date("2026-10-08T00:00:00Z"));
    expect(summary.find(([k]) => k === "ISM baseline")?.[1]).toBe(
      `OFFICIAL: Sensitive (${baseline.findings.length} of ${baseline.totalFindings} findings touch controls it includes)`,
    );
  });
});
