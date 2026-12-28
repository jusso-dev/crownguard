import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { socMaturity } from "../engine/soc";
import { emptyAssessment } from "../format/empty";
import { assessmentSchema } from "../format/schema";
import { parseAssessment } from "../format/parse";
import { buildXlsx, zipStore } from "../lib/xlsx";
import { readXlsxWorkbook, XLSX_LIMITS } from "../lib/xlsxRead";
import { applySocWorkbook } from "./applySoc";
import { importSocCmmWorkbook } from "./socCmm";

/** Build a row with sparse cells keyed by 0-based column index (A=0, B=1, ...). */
function sparseRow(cells: Record<number, string>): string[] {
  const max = Math.max(-1, ...Object.keys(cells).map(Number));
  const out = Array<string>(max + 1).fill("");
  for (const [col, val] of Object.entries(cells)) out[Number(col)] = val;
  return out;
}

/** Build a synthetic official-layout SOC-CMM v2.4.2 .xlsx workbook with populated decimal scores. */
function makeSocCmmWorkbook(): Uint8Array<ArrayBuffer> {
  const introRows = [
    sparseRow({ 1: "Introduction" }),
    sparseRow({ 1: "Version", 6: "2.4.2, advanced version" }),
  ];

  const proRows = [
    sparseRow({ 1: "Profile" }),
    sparseRow({ 1: "Date of assessment", 6: "46128" }), // 2026-04-16 in Excel 1900 date system
    sparseRow({ 1: "Name(s)", 6: "Alex Chen, SOC Lead" }),
    sparseRow({ 1: "Department(s)", 6: "Riverbend Cyber Operations" }),
    sparseRow({ 1: "Intended purpose of the assessment and associated assessment objectives", 6: "Annual baseline for executive steering committee." }),
    sparseRow({ 1: "Assessment scope / SOC scope of operations", 6: "24x7 monitoring across corporate M365 and AWS." }),
    sparseRow({ 1: "Assessment type", 6: "Self-assessment" }),
    sparseRow({ 1: "Assessment style", 6: "Formal" }),
    sparseRow({ 1: "Business size (FTE)", 6: "500-999" }),
    sparseRow({ 1: "Sector", 6: "Health" }),
    sparseRow({ 1: "Number of years of SOC operations", 6: "3" }),
    sparseRow({ 1: "SOC size (FTE's)", 6: "6-10" }),
    sparseRow({ 1: "SOC organisational model", 6: "Hybrid SOC (in-house + MSSP)" }),
    sparseRow({ 1: "SOC region", 6: "Asia-Pacific" }),
    sparseRow({ 1: "Geographic operation", 6: "National" }),
    sparseRow({ 1: "Notes or comments", 6: "Strong SIEM coverage; threat hunting is planned for Q3." }),
  ];

  // Results - OVR: B=1(Domain), C=2(overall), D=3(Aspect), H=7(Maturity), J=9(Mat Target), L=11(Cap), N=13(Cap Target), P=15(In scope?)
  const ovrRows = [
    sparseRow({ 1: "Results" }),
    sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
    sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "3.42" }),
    sparseRow({ 3: "2. Customers & Stakeholders", 7: "3.10" }),
    sparseRow({ 3: "3. Charter", 7: "2.80" }),
    sparseRow({ 3: "4. Governance", 7: "3.25" }),
    sparseRow({ 3: "5. Privacy & policy", 7: "3.50" }),
    sparseRow({ 2: "overall", 3: "Business", 7: "3.21", 9: "3.0", 11: "N/A", 13: "N/A" }),
    sparseRow({ 1: "People", 3: "1. Employees", 7: "2.60" }),
    sparseRow({ 3: "2. Roles and Hierarchy", 7: "3.00" }),
    sparseRow({ 3: "3. People Management", 7: "2.40" }),
    sparseRow({ 3: "4. Knowledge Management", 7: "2.15" }),
    sparseRow({ 3: "5. Training & Education", 7: "2.35" }),
    sparseRow({ 2: "overall", 3: "People", 7: "2.50", 9: "3.0", 11: "N/A", 13: "N/A" }),
    sparseRow({ 1: "Process", 3: "1. SOC Management", 7: "2.90" }),
    sparseRow({ 3: "2. Operations & Facilities", 7: "3.10" }),
    sparseRow({ 3: "3. Reporting & Communication", 7: "3.05" }),
    sparseRow({ 3: "4. Use Case Management", 7: "2.75" }),
    sparseRow({ 3: "5. Detection Engineering & Validation", 7: "1.95" }),
    sparseRow({ 3: "6. Automation Engineering", 7: "1.75" }),
    sparseRow({ 3: "7. Log Management", 7: "3.15" }),
    sparseRow({ 2: "overall", 3: "Process", 7: "2.66", 9: "3.5", 11: "N/A", 13: "N/A" }),
    sparseRow({ 1: "Technology", 3: "1. Log monitoring", 7: "3.60", 11: "2.45", 15: "Yes" }),
    sparseRow({ 3: "2. Network Monitoring", 7: "0", 11: "0", 15: "No" }),
    sparseRow({ 3: "3. Endpoint Monitoring", 7: "3.20", 11: "2.30", 15: "Yes" }),
    sparseRow({ 3: "4. SecOps Automation", 7: "2.10", 11: "1.40", 15: "Yes" }),
    sparseRow({ 2: "overall", 3: "Technology", 7: "2.97", 9: "3.0", 11: "2.05", 13: "2.0" }),
    sparseRow({ 1: "Services", 3: "1. Security Monitoring", 7: "3.30", 11: "2.50", 15: "Yes" }),
    sparseRow({ 3: "2. Security Incident Management", 7: "3.10", 11: "2.25", 15: "Yes" }),
    sparseRow({ 3: "3. Forensic Analysis", 7: "2.00", 11: "1.50", 15: "Yes" }),
    sparseRow({ 3: "4. Cyber Threat Intelligence", 7: "2.20", 11: "1.60", 15: "Yes" }),
    sparseRow({ 3: "5. Threat Hunting", 7: "1.45", 11: "1.10", 15: "Yes" }),
    sparseRow({ 3: "6. Vulnerability Management", 7: "2.80", 11: "2.00", 15: "Yes" }),
    sparseRow({ 2: "overall", 3: "Services", 7: "2.48", 9: "3.0", 11: "1.83", 13: "2.0" }),
  ];

  // Results - CSF2: B=1(Function), C=2(overall), D=3(Category), J=9(Maturity), L=11(Capability)
  const csfRows = [
    sparseRow({ 1: "Results" }),
    sparseRow({ 6: "NIST CSF 2.0" }),
    sparseRow({ 1: "Function", 3: "Category", 9: "Maturity Score", 11: "Capability score" }),
    sparseRow({ 1: "Govern", 3: "Organizational Context (GV.OC)", 9: "3.20", 11: "2.10" }),
    sparseRow({ 3: "Policy (GV.PO)", 9: "3.40", 11: "N/A" }),
    sparseRow({ 2: "overall", 3: "Govern", 9: "3.30", 11: "2.10" }),
    sparseRow({ 1: "Detect", 3: "Continuous Monitoring (DE.CM)", 9: "3.15", 11: "2.35" }),
    sparseRow({ 2: "overall", 3: "Detect", 9: "3.15", 11: "2.35" }),
  ];

  // Business - BSD aspect sheet with completeness and comments
  const bsdRows = [
    sparseRow({ 1: "Business" }),
    sparseRow({ 2: "Completeness (%)", 11: "0.92" }),
    sparseRow({ 1: "Comments and/or Remarks" }),
    sparseRow({ 11: "1.1", 13: "Executive drivers signed off annually by the CISO." }),
    sparseRow({ 11: "1.4", 13: "Service catalogue review scheduled for next quarter." }),
  ];

  return buildXlsx([
    { name: "Introduction - INT", rows: introRows },
    { name: "General - PRO", rows: proRows },
    { name: "Results - OVR", rows: ovrRows },
    { name: "Results - CSF2", rows: csfRows },
    { name: "Business - BSD", rows: bsdRows },
  ]);
}

describe("official SOC-CMM workbook importer", () => {
  it("extracts exact decimal scores, targets, scope, profile, NIST CSF 2.0 and comments", async () => {
    const bytes = makeSocCmmWorkbook();
    const res = await importSocCmmWorkbook(bytes, "riverbend-soc-cmm-2.4.2.xlsx", catalogue.soc);

    expect(res.workbook.version).toBe("2.4.2, advanced version");
    expect(res.workbook.profile).toMatchObject({
      assessmentDate: "2026-04-16",
      assessors: "Alex Chen, SOC Lead",
      departments: "Riverbend Cyber Operations",
      sector: "Health",
      organisationalModel: "Hybrid SOC (in-house + MSSP)",
    });
    expect(res.provider).toBe("hybrid");
    expect(res.allZero).toBe(false);
    expect(res.aspectCount).toBe(27);
    expect(res.inScopeCount).toBe(26);
    expect(res.outOfScope).toEqual(["network-monitoring"]);
    expect(res.commentCount).toBe(2);

    const tech = res.workbook.domains.find((d) => d.id === "technology")!;
    expect(tech.maturity).toBe(2.97);
    expect(tech.capability).toBe(2.05);
    expect(tech.aspects.find((a) => a.id === "network-monitoring")?.inScope).toBe(false);
    expect(tech.aspects.find((a) => a.id === "log-monitoring")?.maturity).toBe(3.6);

    const bsd = res.workbook.domains[0].aspects[0];
    expect(bsd.completeness).toBe(0.92);
    expect(bsd.comments).toEqual([
      { ref: "1.1", text: "Executive drivers signed off annually by the CISO." },
      { ref: "1.4", text: "Service catalogue review scheduled for next quarter." },
    ]);

    expect(res.workbook.nistCsf?.version).toBe("NIST CSF 2.0");
    expect(res.workbook.nistCsf?.functions).toHaveLength(2);
    expect(res.workbook.nistCsf?.functions[0].maturity).toBe(3.3);

    // Imported workbook validates cleanly against assessmentSchema.
    const a = emptyAssessment();
    a.mode = "soc";
    a.org.name = "Riverbend Health";
    a.soc = {
      answers: res.answers,
      notes: res.notes,
      outOfScope: res.outOfScope,
      provider: res.provider,
      workbook: res.workbook,
    };
    expect(assessmentSchema.safeParse(a).success).toBe(true);

    // Engine uses exact workbook decimal scores and prioritizes the largest gap first (Automation Engineering: 1.75 vs 3.50 = 1.75 gap).
    const scored = socMaturity(catalogue.soc!.model, catalogue.soc!.questions, a.soc);
    expect(scored.domains.find((d) => d.id === "process")?.maturity).toBe(2.66);
    expect(scored.priorities[0].aspect.id).toBe("automation-engineering");
    expect(scored.priorities[0].gap).toBe(1.75);
    expect(scored.capabilityGaps[0].aspect.id).toBe("threat-hunting");
    expect(scored.capabilityGaps[0].gap).toBe(0.9);
  });

  it("supports SOC-CMM v2.3.3 basic aspect naming and Results - CSF fallback", async () => {
    const basicBytes = buildXlsx([
      {
        name: "Results - OVR",
        rows: [
          sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
          sparseRow({ 1: "Technology", 3: "1. SIEM / UEBA", 7: "3.12", 11: "2.20", 15: "Yes" }),
          sparseRow({ 3: "2. NDR", 7: "0", 11: "0", 15: "No" }),
          sparseRow({ 2: "overall", 3: "Technology", 7: "3.12", 9: "3", 11: "2.20", 13: "2" }),
        ],
      },
      {
        name: "Results - CSF",
        rows: [
          sparseRow({ 1: "Domain", 3: "Aspect", 9: "Maturity Score", 11: "Capability score" }),
          sparseRow({ 1: "Detect", 3: "Continuous Monitoring (DE.CM)", 9: "2.80", 11: "2.00" }),
          sparseRow({ 2: "overall", 3: "Detect", 9: "2.80", 11: "2.00" }),
        ],
      },
    ]);
    const res = await importSocCmmWorkbook(basicBytes, "soc-cmm-2.3.3-basic.xlsx", catalogue.soc);
    expect(res.workbook.domains[0].aspects.map((a) => a.id)).toEqual(["log-monitoring", "network-monitoring"]);
    expect(res.outOfScope).toEqual(["network-monitoring"]);
    expect(res.workbook.nistCsf?.functions[0].name).toBe("Detect");
  });

  it("rejects non-xlsx, legacy .xls and non-SOC-CMM workbooks with clear errors", async () => {
    await expect(importSocCmmWorkbook(new TextEncoder().encode("not a zip"), "bad.xlsx")).rejects.toThrow(/not a valid \.xlsx/);
    const xlsHeader = new Uint8Array(64);
    new DataView(xlsHeader.buffer).setUint32(0, 0xe011cfd0, true);
    await expect(importSocCmmWorkbook(xlsHeader, "old.xls")).rejects.toThrow(/older \.xls or password-protected/);
    const otherXlsx = buildXlsx([{ name: "Sheet1", rows: [["hello"]] }]);
    await expect(importSocCmmWorkbook(otherXlsx, "other.xlsx")).rejects.toThrow(/Results - OVR/);
  });

  it("round-trips our own buildXlsx output cleanly through readXlsxWorkbook", async () => {
    const wb = await readXlsxWorkbook(makeSocCmmWorkbook());
    expect(wb.sheetNames).toContain("Results - OVR");
  });

  it("handles self-closing empty <row/> elements without consuming the next row", async () => {
    const enc = new TextEncoder();
    const xml = '<?xml version="1.0" encoding="UTF-8"?>';
    const bytes = zipStore([
      {
        name: "xl/workbook.xml",
        data: enc.encode(`${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: enc.encode(`${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: enc.encode(`${xml}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="3"/><row r="4"><c r="B4" t="inlineStr"><is><t>Hello</t></is></c></row></sheetData></worksheet>`),
      },
    ]);
    const wb = await readXlsxWorkbook(bytes);
    const sheet = await wb.readSheet("S1");
    expect(sheet?.rows).toEqual([{ row: 4, cells: { B: "Hello" } }]);
    expect(sheet?.cell("B4")).toBe("Hello");
  });

  it("reads a sheet whose formatting runs to Excel's last row, as in the official 2.4.3 workbooks", async () => {
    // Bigger than the most we'd ever inflate from one part, though only its first rows hold anything.
    const emptyRows = Array.from({ length: 300_000 }, (_, i) => `<row r="${i + 200}" spans="1:18" ht="14.25" customHeight="1"/>`).join("");
    const enc = new TextEncoder();
    const part = (name: string, xml: string) => ({ name, data: enc.encode(xml) });
    const cell = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
    const sheet = part("xl/worksheets/sheet1.xml", `<worksheet><sheetData><row r="12">${cell("B12", "Comments")}</row>${emptyRows}<row r="1048576">${cell("B1048576", "Stray")}</row></sheetData></worksheet>`);
    expect(sheet.data.length).toBeGreaterThan(XLSX_LIMITS.maxEntryBytes);
    // Compressed as Excel does it: that's what makes stopping early worthwhile.
    const packed = new Uint8Array(await new Response(new Blob([sheet.data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const bytes = zipStore([
      part("xl/workbook.xml", '<workbook><sheets><sheet name="Technology - END" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      part("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      { name: sheet.name, data: packed },
    ]);
    // zipStore only stores, so mark that last entry as deflated and give its real size.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let last = -1;
    for (let i = 0; i + 4 <= bytes.length; i++) if (view.getUint32(i, true) === 0x02014b50) last = i;
    view.setUint16(last + 10, 8, true);
    view.setUint32(last + 24, sheet.data.length, true);

    const read = await (await readXlsxWorkbook(bytes)).readSheet("Technology - END");
    expect(read?.rows).toEqual([{ row: 12, cells: { B: "Comments" } }]);
  });

  it("rejects workbooks whose aspect counts exceed the schema limit", async () => {
    const tooManyRows = [
      sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target" }),
      ...Array.from({ length: 31 }, (_, i) => sparseRow(i === 0 ? { 1: "Business", 3: "1. Aspect 1", 7: "2.0" } : { 3: `${i + 1}. Aspect ${i + 1}`, 7: "2.0" })),
      sparseRow({ 2: "overall", 3: "Business", 7: "2.0", 9: "3.0" }),
    ];
    await expect(importSocCmmWorkbook(buildXlsx([{ name: "Results - OVR", rows: tooManyRows }]), "huge.xlsx")).rejects.toThrow(/exceeds supported limits/);
  });

  it("handles single-quoted XML attributes, namespace prefixes, relative rel targets, phonetic runs and lowercase refs", async () => {
    const enc = new TextEncoder();
    const xml = "<?xml version='1.0' encoding='UTF-8'?>";
    const bytes = zipStore([
      {
        name: "xl/workbook.xml",
        data: enc.encode(
          `${xml}<x:workbook xmlns:x='http://schemas.openxmlformats.org/spreadsheetml/2006/main' xmlns:rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'><x:sheets><x:sheet name='S1' sheetId='1' rel:id='rId1'/><x:sheet name='Escaped' sheetId='2' rel:id='rId2'/></x:sheets></x:workbook>`,
        ),
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        data: enc.encode(
          `${xml}<Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'><Relationship Id='rId1' Target='./worksheets/../worksheets/sheet1.xml'/><Relationship Id='rId2' Target='../../etc/passwd'/></Relationships>`,
        ),
      },
      {
        name: "xl/sharedStrings.xml",
        data: enc.encode(
          `${xml}<x:sst xmlns:x='http://schemas.openxmlformats.org/spreadsheetml/2006/main'><x:si><x:t>Hello</x:t><x:rPh sb='0' eb='5'><x:t>RUBY</x:t></x:rPh></x:si></x:sst>`,
        ),
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: enc.encode(
          `${xml}<x:worksheet xmlns:x='http://schemas.openxmlformats.org/spreadsheetml/2006/main'><x:sheetData><x:row r='2'><x:c r='b2' t='s'><x:v>0</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
        ),
      },
    ]);
    const wb = await readXlsxWorkbook(bytes);
    expect(wb.sheetNames).toEqual(["S1"]);
    const sheet = await wb.readSheet("S1");
    expect(sheet?.rows).toEqual([{ row: 2, cells: { B: "Hello" } }]);
    expect(sheet?.cell("B2")).toBe("Hello");
  });

  it("parses percentage-formatted completeness strings including 1%", async () => {
    const ovrRows = [
      sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target" }),
      sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "2.50" }),
      sparseRow({ 3: "2. Charter", 7: "1.00" }),
      sparseRow({ 3: "3. Governance", 7: "1.00" }),
      sparseRow({ 2: "overall", 3: "Business", 7: "1.75", 9: "3.0" }),
    ];
    const bsdRows = [sparseRow({ 2: "Completeness (%)", 11: "85%" })];
    const chtRows = [sparseRow({ 2: "Completeness (%)", 11: "1%" })];
    // As the official 2.4 workbooks store it: a whole number, with no percent sign.
    const govRows = [sparseRow({ 2: "Completeness (%)", 11: "1" })];
    const bytes = buildXlsx([
      { name: "Results - OVR", rows: ovrRows },
      { name: "Business - BSD", rows: bsdRows },
      { name: "Business - CHT", rows: chtRows },
      { name: "Business - GOV", rows: govRows },
    ]);
    const res = await importSocCmmWorkbook(bytes, "pct.xlsx", catalogue.soc);
    expect(res.workbook.domains[0].aspects.find((a) => a.id === "business-drivers")?.completeness).toBe(0.85);
    expect(res.workbook.domains[0].aspects.find((a) => a.id === "charter")?.completeness).toBe(0.01);
    expect(res.workbook.domains[0].aspects.find((a) => a.id === "governance")?.completeness).toBe(0.01);
  });

  it("preserves a conflicting v6 soc.workbook extension under soc.legacyWorkbook on migration", () => {
    const v6 = {
      ...emptyAssessment(),
      schemaVersion: 6,
      soc: { answers: {}, outOfScope: [], workbook: { externalId: "123" } },
    };
    const parsed = parseAssessment(v6);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind === "ok") {
      expect(parsed.assessment.soc?.workbook).toBeUndefined();
      expect((parsed.assessment.soc as Record<string, unknown>)?.legacyWorkbook).toEqual({ externalId: "123" });
    }
  });

  it("ignores Object.prototype keys in domains, aspects and sheets, skips punctuation dividers and handles 0 in-scope aspects", async () => {
    const protoRows = [
      sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 15: "In scope?" }),
      sparseRow({ 1: "constructor", 3: "1. Ignored", 7: "2.0" }),
      sparseRow({ 1: "Business", 3: "1. constructor", 7: "2.50", 15: "No" }),
      sparseRow({ 3: "---", 7: "1.00" }),
      sparseRow({ 2: "overall", 3: "Business", 7: "0", 9: "3.0" }),
    ];
    const bytes = buildXlsx([
      { name: "Results - OVR", rows: protoRows },
      { name: "constructor", rows: [sparseRow({ 2: "Completeness (%)", 11: "0.5" })] },
    ]);
    const res = await importSocCmmWorkbook(bytes, "proto-safe.xlsx", catalogue.soc);
    expect(res.workbook.domains).toHaveLength(1);
    expect(res.workbook.domains[0].aspects).toHaveLength(1);
    expect(res.workbook.domains[0].aspects[0].id).toBe("constructor");
    expect(res.inScopeCount).toBe(0);
    expect(res.allZero).toBe(false);

    // applySocWorkbook fills whitespace-only sector and preparedBy fields from workbook metadata.
    const fullRes = await importSocCmmWorkbook(makeSocCmmWorkbook(), "riverbend.xlsx", catalogue.soc);
    const blankMeta = emptyAssessment();
    blankMeta.org.sector = "   ";
    blankMeta.branding.preparedBy = "   ";
    const applied = applySocWorkbook(blankMeta, fullRes);
    expect(applied.org.sector).toBe("Health");
    expect(applied.branding.preparedBy).toBe("Alex Chen, SOC Lead");
  });

  it("rejects workbooks with more than 60 out-of-scope aspects across domains", async () => {
    const makeDomain = (name: string, count: number, offset: number) => [
      ...Array.from({ length: count }, (_, i) =>
        sparseRow(
          i === 0
            ? { 1: name, 3: `1. Custom ${offset + i}`, 7: "0", 15: "No" }
            : { 3: `${i + 1}. Custom ${offset + i}`, 7: "0", 15: "No" },
        ),
      ),
      sparseRow({ 2: "overall", 3: name, 7: "0", 9: "3.0" }),
    ];
    const rows = [
      sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 15: "In scope?" }),
      ...makeDomain("Business", 21, 0),
      ...makeDomain("People", 20, 21),
      ...makeDomain("Process", 20, 41),
    ];
    await expect(importSocCmmWorkbook(buildXlsx([{ name: "Results - OVR", rows }]), "many-oos.xlsx")).rejects.toThrow(
      /exceeds supported limits.*outOfScope/,
    );
  });
});
