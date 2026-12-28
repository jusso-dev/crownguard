import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { socAspectsTable, socPrioritiesTable } from "../engine/socExport";
import { emptyAssessment } from "../format/empty";
import { buildSocReport } from "./model";
import { decodeLogo } from "./docx";
import { buildSocDocx } from "./socDocx";

/** Extract stored text files from a zip archive created by zipStore so header, footer and document XML can be checked individually. */
function unzipText(zip: Uint8Array): Map<string, string> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const files = new Map<string, string>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const offset = v.getUint32(p + 42, true);
    const name = dec.decode(zip.subarray(p + 46, p + 46 + nameLen));
    files.set(name, dec.decode(zip.subarray(offset + 30 + nameLen, offset + 30 + nameLen + size)));
    p += 46 + nameLen;
  }
  return files;
}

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
    expect(blankText).not.toContain("At or above target");
    expect(blankText).toContain("Answers as at");
    expect(blankText).toContain("No in-scope domains have recorded maturity scores yet.");
    expect(blankText).toContain("No in-scope aspects have recorded maturity scores yet.");
    expect(blankText).not.toContain("All assessed in-scope aspects currently meet or exceed");
    expect(blankText).not.toContain("No in-scope aspects fall below");
  });

  it("labels an in-scope aspect with null maturity and on-target capability as Maturity not assessed instead of At or above target", () => {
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
    expect(text).toContain('<w:color w:val="15803D"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr><w:t xml:space="preserve">At or above target</w:t>');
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

  it("shows a '+ N more' note when more than 12 maturity priorities exist and avoids gap rounding drift", () => {
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    const tech = catalogue.soc!.model.domains.find((d) => d.id === "technology")!;
    const techMatQs = tech.aspects.map((asp) => catalogue.soc!.questions.find((q) => q.aspect === asp.id && q.kind === "maturity")!);
    a.soc = {
      // Leave all other aspects at 0 (creating >12 priorities) and set Technology to [3, 3, 3, 2] -> 2.75 (prints 2.8, gap 0.2).
      answers: {
        [techMatQs[0].id]: 3,
        [techMatQs[1].id]: 3,
        [techMatQs[2].id]: 3,
        [techMatQs[3].id]: 2,
      },
      outOfScope: [],
    };
    const files = unzipText(buildSocDocx(catalogue, a));
    const docXml = files.get("word/document.xml")!;
    expect(docXml).toMatch(/\+ \d+ more aspects? below target, listed in Section 3/);
    expect(docXml).toContain("2.8 / 5");
    // Gap cell for Technology must be 0.2 (matching 3.0 - 2.8), not 0.3 from unrounded 3.0 - 2.75.
    const domainSummary = docXml.split("2. Domain Maturity")[1] ?? "";
    const techRow = /<w:tr>(?:(?!<w:tr>).)*>Technology<(?:(?!<\/w:tr>).)*<\/w:tr>/.exec(domainSummary)?.[0] ?? "";
    expect(techRow).toContain(">2.8 / 5<");
    expect(techRow).toContain(">3.0<");
    expect(techRow).toContain(">0.2<");
    expect(techRow).not.toContain(">0.3<");
  });

  it("hardens logo decoding, JPEG SOF parsing, EMU bounds, long row splitting, protective marking and blank org/date guards", () => {
    // Malformed base64 (length % 4 === 1, misplaced '=', or padding-only) returns undefined without throwing.
    expect(decodeLogo("data:image/png;base64,abcde")).toBeUndefined();
    expect(decodeLogo("data:image/png;base64,a=bc")).toBeUndefined();
    expect(decodeLogo("data:image/png;base64,====")).toBeUndefined();
    expect(decodeLogo("data:image/png;base64,")).toBeUndefined();

    // JPEG with 0xFF fill bytes and standalone markers (TEM 0x01, RST0 0xD0) before SOF0 (width 320, height 120).
    const jpegBytes = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xff, 0x01,
      0xff, 0xd0,
      0xff, 0xe0, 0x00, 0x04, 0xaa, 0xbb,
      0xff, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x78, 0x01, 0x40, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9,
    ]);
    const jpegB64 = btoa(String.fromCharCode(...jpegBytes));
    const parsedJpeg = decodeLogo(`data:image/jpeg;base64,${jpegB64}`);
    expect(parsedJpeg?.widthPx).toBe(320);
    expect(parsedJpeg?.heightPx).toBe(120);

    // Extreme aspect ratio PNG (10,000,000 x 1) must clamp cy to at least 1 EMU.
    const extremePng = new Uint8Array(24);
    const dv = new DataView(extremePng.buffer);
    dv.setUint32(0, 0x89504e47);
    dv.setUint32(4, 0x0d0a1a0a);
    dv.setUint32(8, 13);
    dv.setUint32(12, 0x49484452);
    dv.setUint32(16, 10_000_000);
    dv.setUint32(20, 1);
    const extremeLogoUrl = `data:image/png;base64,${btoa(String.fromCharCode(...extremePng))}`;

    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "   ";
    a.updatedAt = "not-a-date";
    a.branding = {
      ...a.branding,
      marking: "OFFICIAL: Sensitive",
      logoDataUrl: extremeLogoUrl,
    };
    const longNotes = Array.from({ length: 260 }, (_, i) => `profileNote${i}`).join(" ");
    a.soc = {
      answers: {},
      outOfScope: [],
      workbook: {
        fileName: "hardened.xlsx",
        importedAt: "2026-10-09T10:00:00.000Z",
        profile: {
          sector: "Health",
          notes: longNotes,
        },
        domains: [
          {
            id: "business",
            name: "Business",
            maturity: 3.0,
            targetMaturity: 3.0,
            capability: null,
            aspects: [{ id: "business-drivers", name: "Business Drivers", maturity: 3.0, capability: null, inScope: true }],
          },
        ],
      },
    };

    const files = unzipText(buildSocDocx(catalogue, a));
    const docXml = files.get("word/document.xml")!;
    const headerXml = files.get("word/header1.xml")!;
    const footerXml = files.get("word/footer1.xml")!;

    // Extreme aspect ratio logo floored to >= 1 EMU.
    expect(docXml).not.toContain('cy="0"');
    expect(docXml).toContain('cy="1"');

    // Blank org guarded as "Organisation" everywhere and invalid updatedAt never prints "Invalid Date".
    expect(docXml).toContain("posture for Organisation, based on");
    expect(docXml).not.toContain("for , based on");
    expect(docXml).not.toContain("Invalid Date");
    expect(headerXml).toContain("Organisation");

    // Protective marking appears in header, running footer, and both cover top & cover bottom.
    expect(headerXml).toContain("OFFICIAL: Sensitive");
    expect(footerXml).toContain("OFFICIAL: Sensitive");
    const coverSection = docXml.split("1. Executive Summary")[0];
    expect(coverSection.split("OFFICIAL: Sensitive").length - 1).toBeGreaterThanOrEqual(3);

    // Long profile notes row must omit <w:cantSplit/> so Word can flow it cleanly across pages, while short rows keep it.
    const longNoteRow = /<w:tr>(?:(?!<w:tr>).)*profileNote0(?:(?!<\/w:tr>).)*<\/w:tr>/.exec(docXml)?.[0] ?? "";
    expect(longNoteRow).toContain("profileNote0");
    expect(longNoteRow).not.toContain("<w:cantSplit/>");
    const shortSectorRow = /<w:tr>(?:(?!<w:tr>).)*>Health<(?:(?!<\/w:tr>).)*<\/w:tr>/.exec(docXml)?.[0] ?? "";
    expect(shortSectorRow).toContain("<w:cantSplit/>");

    // Malformed logo data URL in assessment does not abort DOCX export.
    a.branding.logoDataUrl = "data:image/png;base64,abcde";
    const fallbackFiles = unzipText(buildSocDocx(catalogue, a));
    expect(fallbackFiles.has("word/document.xml")).toBe(true);
    expect(fallbackFiles.has("word/media/logo.png")).toBe(false);
  });
});

it("says Unknown in the Word report and the spreadsheets, never the name of level 0", () => {
  const { questions, model } = catalogue.soc!;
  const unknown = questions.find((q) => q.kind === "maturity")!;
  const a = { ...emptyAssessment(), soc: { answers: Object.fromEntries(questions.map((q) => [q.id, q.id === unknown.id ? ("unknown" as const) : (3 as const)])), outOfScope: [] } };
  const levelZero = model.scales.maturity[0].name;

  const text = new TextDecoder().decode(buildSocDocx(catalogue, a));
  expect(text).toContain("Unknown, scored 0");
  expect(text).toContain("Find out first: this was answered Unknown.");
  // The method section names the whole scale, and nothing else may use that name here.
  const rated = { ...a, soc: { ...a.soc, answers: { ...a.soc.answers, [unknown.id]: 3 as const } } };
  const mentions = (t: string) => t.split(levelZero).length;
  expect(mentions(text)).toBe(mentions(new TextDecoder().decode(buildSocDocx(catalogue, rated))));
  // A domain, and the overall result, made up only of unrated questions isn't at the bottom level either.
  for (const answers of [Object.fromEntries(questions.map((q) => [q.id, "unknown" as const])), {}])
    expect(mentions(new TextDecoder().decode(buildSocDocx(catalogue, { ...a, soc: { ...a.soc, answers } })))).toBe(mentions(text));
  // The target's own level, not the current score's.
  expect(text).toContain("Target 3.0 (Defined)");

  const { headers, rows } = socAspectsTable(catalogue, a);
  const at = (h: string) => rows.map((r) => r[headers.indexOf(h)]);
  expect(at("Maturity level").filter((l) => l === "Unknown, scored 0")).toHaveLength(1);
  expect(at("Maturity level")).not.toContain(levelZero);
  expect(at("Status").filter((l) => l.endsWith("(includes an Unknown answer)"))).toHaveLength(1);
  const priorities = socPrioritiesTable(catalogue, a);
  expect(priorities.rows[0].at(-1)).toMatch(/^Find out first: this was answered Unknown\. /);
});
