import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { emptyAssessment } from "../format/empty";
import { buildSocReport } from "./model";
import { buildSocDocx } from "./socDocx";

describe("executive SOC Word (.docx) report", () => {
  it("builds a branded .docx archive with executive summary, exact workbook scores, NIST CSF 2.0, comments and embedded logo", () => {
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    a.org.abn = "51824753556";
    a.branding = {
      ...a.branding,
      preparedBy: "Alex Chen, SOC Lead",
      preparedFor: "Executive Leadership Team",
      marking: "OFFICIAL: Sensitive",
      // 1x1 transparent PNG
      logoDataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    };
    a.soc = {
      answers: {},
      outOfScope: ["network-monitoring"],
      provider: "hybrid",
      workbook: {
        fileName: "riverbend-soc-cmm-2.4.2.xlsx",
        importedAt: "2026-10-09T10:00:00.000Z",
        version: "2.4.2, advanced version",
        profile: {
          assessmentDate: "2026-04-16",
          assessors: "Alex Chen, SOC Lead",
          sector: "Health",
          organisationalModel: "Hybrid SOC",
        },
        domains: [
          {
            id: "business",
            name: "Business",
            maturity: 3.21,
            targetMaturity: 3,
            capability: null,
            aspects: [
              {
                id: "business-drivers",
                name: "Business Drivers",
                maturity: 3.42,
                capability: null,
                inScope: true,
                completeness: 0.92,
                comments: [{ ref: "1.1", text: "Executive drivers signed off annually by the CISO." }],
              },
            ],
          },
          {
            id: "technology",
            name: "Technology",
            maturity: 2.97,
            targetMaturity: 3,
            capability: 2.05,
            targetCapability: 2,
            aspects: [
              { id: "log-monitoring", name: "Log monitoring", maturity: 3.6, capability: 2.45, inScope: true },
              { id: "network-monitoring", name: "Network Monitoring", maturity: null, capability: null, inScope: false },
            ],
          },
          {
            id: "services",
            name: "Services",
            maturity: 2.48,
            targetMaturity: 3,
            capability: 1.83,
            targetCapability: 2,
            aspects: [
              { id: "threat-hunting", name: "Threat Hunting", maturity: 1.45, capability: 1.1, inScope: true },
            ],
          },
        ],
        nistCsf: {
          version: "NIST CSF 2.0",
          functions: [
            {
              name: "Detect",
              maturity: 3.15,
              capability: 2.35,
              categories: [{ name: "Continuous Monitoring (DE.CM)", maturity: 3.15, capability: 2.35 }],
            },
          ],
        },
      },
    };

    const reportModel = buildSocReport(catalogue, a);
    expect(reportModel.soc.overallCapability).toBe(1.94);
    expect(reportModel.soc.workbookComments).toHaveLength(1);

    const docx = buildSocDocx(catalogue, a);
    expect(docx[0]).toBe(0x50);
    expect(docx[1]).toBe(0x4b);
    expect(docx[2]).toBe(0x03);
    expect(docx[3]).toBe(0x04);

    const text = new TextDecoder().decode(docx);
    for (const expected of [
      "word/document.xml",
      "word/styles.xml",
      "word/header1.xml",
      "word/footer1.xml",
      "word/media/logo.png",
      "SOC MATURITY EXECUTIVE REPORT",
      "Riverbend Health",
      "OFFICIAL: Sensitive",
      "1. Executive Summary",
      "2. Domain Maturity &amp; Capability Summary",
      "3. Aspect Profile by Domain",
      "4. Priority Improvement Roadmap",
      "5. NIST CSF 2.0 Alignment",
      "6. Assessor Observations &amp; Notes",
      "riverbend-soc-cmm-2.4.2.xlsx",
      "3.21",
      "2.97",
      "Executive drivers signed off annually by the CISO.",
    ]) {
      expect(text, expected).toContain(expected);
    }
  });

  it("labels unassessed in-scope aspects as Not assessed and includes notes on priority questions", () => {
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    a.soc = {
      answers: { "SOC-BUS-001": 0 },
      notes: { "SOC-BUS-001": "Priority note on business drivers." },
      outOfScope: [],
    };
    const manualText = new TextDecoder().decode(buildSocDocx(catalogue, a));
    expect(manualText).toContain("Priority note on business drivers.");

    const blankWorkbook = emptyAssessment();
    blankWorkbook.mode = "soc";
    blankWorkbook.org.name = "Riverbend Health";
    blankWorkbook.soc = {
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "partial.xlsx",
        importedAt: "2026-10-09T10:00:00.000Z",
        domains: [
          {
            id: "business",
            name: "Business",
            maturity: null,
            targetMaturity: 3,
            capability: null,
            aspects: [{ id: "business-drivers", name: "Business Drivers", maturity: null, capability: null, inScope: true }],
          },
        ],
      },
    };
    const blankText = new TextDecoder().decode(buildSocDocx(catalogue, blankWorkbook));
    expect(blankText).toContain("Not assessed");
    expect(blankText).not.toContain("On target");
    expect(blankText).toContain("Answers as at");
  });

  it("labels an in-scope aspect with null maturity and on-target capability as Maturity not assessed instead of On target", () => {
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    a.soc = {
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "capability-only.xlsx",
        importedAt: "2026-10-09T10:00:00.000Z",
        domains: [
          {
            id: "technology",
            name: "Technology",
            maturity: null,
            targetMaturity: 3,
            capability: 3,
            targetCapability: 2,
            aspects: [
              { id: "log-monitoring", name: "Log monitoring", maturity: null, capability: 3, inScope: true },
              { id: "endpoint-monitoring", name: "Endpoint monitoring", maturity: 3.5, capability: 2.5, inScope: true },
            ],
          },
        ],
      },
    };
    const text = new TextDecoder().decode(buildSocDocx(catalogue, a));
    expect(text).toContain('<w:color w:val="64748B"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr><w:t xml:space="preserve">Maturity not assessed</w:t>');
    expect(text).toContain('<w:color w:val="15803D"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr><w:t xml:space="preserve">On target</w:t>');
  });

  it("preserves line breaks in multi-line assessor notes and comments as Word <w:br/> elements", () => {
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    a.soc = {
      answers: { "SOC-BUS-001": 2 },
      notes: { "SOC-BUS-001": "Line one observation.\nLine two recommendation.\r\nLine three follow-up." },
      outOfScope: [],
    };
    const text = new TextDecoder().decode(buildSocDocx(catalogue, a));
    expect(text).toContain(
      '<w:t xml:space="preserve">Line one observation.</w:t><w:br/><w:t xml:space="preserve">Line two recommendation.</w:t><w:br/><w:t xml:space="preserve">Line three follow-up.</w:t>',
    );
  });
});
