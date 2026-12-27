/**
 * Executive-ready Word (.docx) report generator for SOC maturity assessments (both imported official SOC-CMM
 * workbooks and Crownguard self-assessments). Built directly in the browser using `zipStore` with zero external
 * dependencies, themed with the organisation's logo, colours and protective marking.
 */
import type { Catalogue } from "../content/schema";
import { levelFor } from "../engine/soc";
import type { Assessment } from "../format/schema";
import { andList, socProviders, stampText } from "../format/vocab";
import { xmlText, zipStore } from "../lib/xlsx";
import { buildSocReport, type SocReportModel } from "./model";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const WP_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PIC_NS = "http://schemas.openxmlformats.org/drawingml/2006/picture";

const hex6 = (color: string, fallback: string) => (/^#[0-9a-fA-F]{6}$/.test(color) ? color.slice(1).toUpperCase() : fallback);

/** Parse a PNG or JPEG data URL into bytes and pixel dimensions so Word draws the logo at its true aspect ratio. */
function decodeLogo(dataUrl: string | undefined): { ext: "png" | "jpeg"; mime: string; bytes: Uint8Array; widthPx: number; heightPx: number } | undefined {
  if (!dataUrl) return undefined;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return undefined;
  const ext = m[1] as "png" | "jpeg";
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  let widthPx = 240;
  let heightPx = 80;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ext === "png" && bytes.length >= 24 && view.getUint32(0) === 0x89504e47) {
    widthPx = view.getUint32(16);
    heightPx = view.getUint32(20);
  } else if (ext === "jpeg" && bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) break;
      const marker = bytes[i + 1];
      const len = view.getUint16(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        heightPx = view.getUint16(i + 5);
        widthPx = view.getUint16(i + 7);
        break;
      }
      if (len < 2) break;
      i += 2 + len;
    }
  }
  if (!widthPx || !heightPx) {
    widthPx = 240;
    heightPx = 80;
  }
  return { ext, mime: `image/${ext}`, bytes, widthPx, heightPx };
}

function run(text: string, opts: { bold?: boolean; italic?: boolean; size?: number; color?: string } = {}): string {
  const rPr = [
    opts.bold ? "<w:b/>" : "",
    opts.italic ? "<w:i/>" : "",
    opts.color ? `<w:color w:val="${opts.color}"/>` : "",
    opts.size ? `<w:sz w:val="${opts.size}"/><w:szCs w:val="${opts.size}"/>` : "",
  ].join("");
  const body = text
    .split(/\r?\n/)
    .map((line) => `<w:t xml:space="preserve">${xmlText(line)}</w:t>`)
    .join("<w:br/>");
  return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}${body}</w:r>`;
}

function para(content: string, opts: { style?: string; before?: number; after?: number; align?: "left" | "center" | "right"; pageBreak?: boolean; keepNext?: boolean; borderBottom?: string; shade?: string } = {}): string {
  const pPr = [
    opts.style ? `<w:pStyle w:val="${opts.style}"/>` : "",
    opts.keepNext ? "<w:keepNext/>" : "",
    opts.pageBreak ? "<w:pageBreakBefore/>" : "",
    opts.borderBottom ? `<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="${opts.borderBottom}"/></w:pBdr>` : "",
    opts.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.shade}"/>` : "",
    opts.before !== undefined || opts.after !== undefined ? `<w:spacing w:before="${opts.before ?? 0}" w:after="${opts.after ?? 120}"/>` : "",
    opts.align ? `<w:jc w:val="${opts.align}"/>` : "",
  ].join("");
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${content}</w:p>`;
}

function bullet(text: string, boldPrefix?: string): string {
  const content = boldPrefix ? `${run("•  ", { bold: true })}${run(boldPrefix, { bold: true })}${run(text)}` : `${run("•  ", { bold: true })}${run(text)}`;
  return `<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:before="40" w:after="80"/></w:pPr>${content}</w:p>`;
}

interface CellSpec {
  text: string;
  bold?: boolean;
  color?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  size?: number;
  subtext?: string;
}

/** Standard Word table sized to the printable A4 width (9638 twips = 170mm). */
function table(
  widths: number[],
  rows: CellSpec[][],
  opts: { headerFill?: string; headerText?: string; border?: string; firstRowHeader?: boolean } = {},
): string {
  const borderColor = opts.border ?? "D9E1EC";
  const grid = widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("");
  const tblPr = `<w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders><w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr>`;

  const body = rows
    .map((cells, rIdx) => {
      const isHeader = Boolean(opts.firstRowHeader && rIdx === 0);
      const trPr = `<w:trPr><w:cantSplit/>${isHeader ? "<w:tblHeader/>" : ""}</w:trPr>`;
      const tds = cells
        .map((c, cIdx) => {
          const fill = c.fill ?? (isHeader ? opts.headerFill : rIdx % 2 === 0 && opts.firstRowHeader ? "F7F9FC" : undefined);
          const color = c.color ?? (isHeader ? opts.headerText ?? "FFFFFF" : "1F2937");
          const size = c.size ?? (isHeader ? 18 : 19);
          const tcPr = `<w:tcPr><w:tcW w:w="${widths[cIdx]}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}<w:vAlign w:val="center"/></w:tcPr>`;
          const p1 = para(run(c.text, { bold: c.bold ?? isHeader, color, size }), { after: c.subtext ? 20 : 0, align: c.align });
          const p2 = c.subtext ? para(run(c.subtext, { color: "64748B", size: 16 }), { after: 0, align: c.align }) : "";
          return `<w:tc>${tcPr}${p1}${p2}</w:tc>`;
        })
        .join("");
      return `<w:tr>${trPr}${tds}</w:tr>`;
    })
    .join("");
  return `<w:tbl>${tblPr}<w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`;
}

function logoDrawing(rId: string, widthPx: number, heightPx: number): string {
  // Fit inside max 170px wide × 56px tall (1 px = 9525 EMU at 96 dpi).
  const scale = Math.min(170 / widthPx, 56 / heightPx, 1);
  const cx = Math.round(widthPx * scale * 9525);
  const cy = Math.round(heightPx * scale * 9525);
  return `<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="${WP_NS}" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Organisation Logo"/><a:graphic xmlns:a="${A_NS}"><a:graphicData uri="${PIC_NS}"><pic:pic xmlns:pic="${PIC_NS}"><pic:nvPicPr><pic:cNvPr id="0" name="logo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function buildStylesXml(primary: string, accent: string): string {
  return `${XML}<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="1F2937"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="120"/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="${accent}"/></w:pBdr></w:pPr><w:rPr><w:b/><w:color w:val="${primary}"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="220" w:after="80"/></w:pPr><w:rPr><w:b/><w:color w:val="${primary}"/><w:sz w:val="25"/><w:szCs w:val="25"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="60"/></w:pPr><w:rPr><w:b/><w:color w:val="334155"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
</w:styles>`;
}

function buildHeaderXml(org: string, marking: string): string {
  const label = [org, marking].filter(Boolean).join("  |  ");
  return `${XML}<w:hdr xmlns:w="${W_NS}">${para(run(label, { size: 16, color: "64748B" }), { align: "right", after: 0 })}</w:hdr>`;
}

function buildFooterXml(generated: string): string {
  const field = (instr: string) =>
    `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>` +
    `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`;
  return `${XML}<w:ftr xmlns:w="${W_NS}"><w:p><w:pPr><w:spacing w:after="0"/><w:tabs><w:tab w:val="right" w:pos="9638"/></w:tabs></w:pPr>${run(`Generated ${generated}  ·  crownguard`, { size: 16, color: "64748B" })}<w:r><w:tab/></w:r>${run("Page ", { size: 16, color: "64748B" })}${field("PAGE")}${run(" of ", { size: 16, color: "64748B" })}${field("NUMPAGES")}</w:p></w:ftr>`;
}

function buildDocumentXml(model: SocReportModel, hasLogo: { widthPx: number; heightPx: number } | undefined): string {
  const { header: h, soc } = model;
  const primary = hex6(h.theme.heading, "1E3A8A");
  const accent = hex6(h.theme.accent, "2563EB");
  const tintFill = hex6(h.theme.tint, "EFF6FF");
  const wb = soc.workbook;
  const digits = wb ? 2 : 1;
  const fmt = (n: number | null) => (n === null ? "–" : n.toFixed(digits));
  const maturityName = (n: number) => levelFor(soc.model.scales.maturity, n).name;
  const parts: string[] = [];

  // ── Cover page ──────────────────────────────────────────────────────────────────────────────
  if (h.branding.marking) {
    parts.push(para(run(h.branding.marking.toUpperCase(), { bold: true, size: 18, color: accent }), { after: 200 }));
  }
  if (hasLogo) parts.push(logoDrawing("rIdLogo", hasLogo.widthPx, hasLogo.heightPx));

  parts.push(para(run("SOC MATURITY EXECUTIVE REPORT", { bold: true, size: 20, color: accent }), { before: 120, after: 80 }));
  parts.push(para(run(h.org || "Organisation", { bold: true, size: 52, color: primary }), { after: 100 }));
  if (h.abn) parts.push(para(run(`ABN ${h.abn}`, { size: 20, color: "64748B" }), { after: 160 }));

  const subtitle = wb
    ? `SOC-CMM® v${soc.version} Assessment Summary${soc.result.overall !== null ? `  ·  Overall Maturity ${fmt(soc.result.overall)} / 5` : ""}`
    : `SOC-CMM® v${soc.version} Indicative Self-Assessment${soc.result.overall !== null ? `  ·  Overall Maturity ${fmt(soc.result.overall)} / 5` : ""}`;
  parts.push(para(run(subtitle, { size: 24, color: "334155" }), { after: 360, borderBottom: accent }));

  const metaRows: CellSpec[][] = [
    ...(h.branding.preparedFor ? [[{ text: "Prepared for", bold: true, color: "475569" }, { text: h.branding.preparedFor }]] : []),
    ...(h.branding.preparedBy ? [[{ text: "Prepared by", bold: true, color: "475569" }, { text: h.branding.preparedBy }]] : []),
    ...(wb?.profile?.assessmentDate ? [[{ text: "Assessment date", bold: true, color: "475569" }, { text: wb.profile.assessmentDate }]] : []),
    ...(wb ? [[{ text: "Source workbook", bold: true, color: "475569" }, { text: `${wb.fileName}${wb.version ? ` (SOC-CMM v${wb.version})` : ""}` }]] : []),
    ...(soc.provider ? [[{ text: "Operating model", bold: true, color: "475569" }, { text: socProviders[soc.provider] }]] : []),
    [{ text: "Protective marking", bold: true, color: "475569" }, { text: h.branding.marking || "Unclassified" }],
    [{ text: "Generated", bold: true, color: "475569" }, { text: stampText(h.generatedAt) }],
    [{ text: "Answers as at", bold: true, color: "475569" }, { text: stampText(h.answersAsAt) }],
  ];
  parts.push(table([2600, 7038], metaRows, { border: "E2E8F0" }));

  // ── 1. Executive Summary ────────────────────────────────────────────────────────────────────
  parts.push(para(run("1. Executive Summary"), { style: "Heading1", pageBreak: true }));
  parts.push(
    para(
      run(
        `This executive report presents the security operations maturity and capability posture for ${h.org}, based on ${
          wb ? `the imported SOC-CMM® workbook (${wb.fileName})` : "crownguard's SOC-CMM®-aligned self-assessment"
        }. It summarises overall performance against target levels, highlights priority capability and maturity gaps, and provides actionable next-level milestones for leadership.`,
      ),
    ),
  );

  // KPI scorecard strip
  parts.push(
    table(
      [2410, 2410, 2410, 2408],
      [
        [
          { text: "OVERALL MATURITY", bold: true, size: 15, color: "475569", fill: tintFill },
          { text: "OVERALL CAPABILITY", bold: true, size: 15, color: "475569", fill: tintFill },
          { text: "DOMAINS AT TARGET", bold: true, size: 15, color: "475569", fill: tintFill },
          { text: "PRIORITY GAPS", bold: true, size: 15, color: "475569", fill: tintFill },
        ],
        [
          {
            text: soc.result.overall === null ? "–" : `${fmt(soc.result.overall)} / 5`,
            bold: true,
            size: 28,
            color: primary,
            subtext: `Target ${fmt(soc.result.overallTarget)}${soc.result.overall !== null ? ` (${maturityName(soc.result.overall)})` : ""}`,
          },
          {
            text: soc.overallCapability === null ? "–" : `${fmt(soc.overallCapability)} / 3`,
            bold: true,
            size: 28,
            color: primary,
            subtext: soc.overallCapabilityTarget !== null ? `Target ${fmt(soc.overallCapabilityTarget)} (Tech & Services)` : "Tech & Services",
          },
          {
            text: `${soc.onTarget} of ${soc.assessed}`,
            bold: true,
            size: 28,
            color: primary,
            subtext: "Meeting domain maturity target",
          },
          {
            text: String(soc.result.priorities.length),
            bold: true,
            size: 28,
            color: soc.result.priorities.length > 0 ? "B45309" : "15803D",
            subtext: `${soc.result.capabilityGaps.length} capability gap${soc.result.capabilityGaps.length === 1 ? "" : "s"}`,
          },
        ],
      ],
    ),
  );

  const assessed = soc.result.domains.filter((d) => d.maturity !== null);
  const sorted = [...assessed].sort((a, b) => (b.maturity ?? 0) - (a.maturity ?? 0));
  const strongest = sorted[0];
  const weakest = sorted.at(-1);
  const topPriorities = soc.result.priorities.slice(0, 3);

  parts.push(para(run("Key Findings & Immediate Focus"), { style: "Heading2" }));
  if (soc.result.overall !== null) {
    parts.push(
      bullet(
        `Overall maturity is ${fmt(soc.result.overall)} / 5 (${maturityName(soc.result.overall)}) against an average target of ${fmt(soc.result.overallTarget)}, with ${soc.onTarget} of ${soc.assessed} domains at or above target.`,
        "Current posture: ",
      ),
    );
  }
  if (strongest && weakest && strongest.id !== weakest.id) {
    parts.push(
      bullet(
        `${strongest.name} leads at ${fmt(strongest.maturity)} / 5, while ${weakest.name} sits lowest at ${fmt(weakest.maturity)} / 5 against its ${fmt(weakest.target.maturity)} target.`,
        "Domain spread: ",
      ),
    );
  }
  if (soc.overallCapability !== null) {
    parts.push(
      bullet(
        `Technology and Services capability averages ${fmt(soc.overallCapability)} / 3${soc.overallCapabilityTarget !== null ? ` against a target of ${fmt(soc.overallCapabilityTarget)}` : ""}.`,
        "Operational capability: ",
      ),
    );
  }
  if (topPriorities.length > 0) {
    parts.push(
      bullet(
        `${andList(topPriorities.map((p) => `${p.aspect.name} (${fmt(p.score)} vs ${fmt(p.target)})`))}.`,
        "Top maturity priorities: ",
      ),
    );
  } else {
    parts.push(bullet("All assessed in-scope aspects currently meet or exceed their domain maturity targets."));
  }

  // SOC & Assessment Profile (when imported from workbook)
  if (wb?.profile) {
    const profilePairs: [string, string | undefined][] = [
      ["Assessment date", wb.profile.assessmentDate],
      ["Assessors", wb.profile.assessors],
      ["Department(s)", wb.profile.departments],
      ["Assessment type / style", [wb.profile.assessmentType, wb.profile.assessmentStyle].filter(Boolean).join(" · ") || undefined],
      ["Sector & org size", [wb.profile.sector, wb.profile.businessSize].filter(Boolean).join(" · ") || undefined],
      ["SOC model & size", [wb.profile.organisationalModel, wb.profile.socSize].filter(Boolean).join(" · ") || undefined],
      ["Years operating & region", [wb.profile.yearsOperating ? `${wb.profile.yearsOperating} yr(s)` : undefined, wb.profile.region, wb.profile.geographicOperation].filter(Boolean).join(" · ") || undefined],
      ["Assessment objective", wb.profile.purpose],
      ["Assessment scope", wb.profile.scope],
      ["General comments", wb.profile.notes],
    ];
    const rows = profilePairs.filter(([, v]) => Boolean(v)) as [string, string][];
    if (rows.length > 0) {
      parts.push(para(run("Assessment & SOC Profile"), { style: "Heading2" }));
      parts.push(
        table(
          [2600, 7038],
          [
            [{ text: "Field" }, { text: "Recorded Detail" }],
            ...rows.map(([k, v]) => [{ text: k, bold: true }, { text: v }]),
          ],
          { headerFill: primary, firstRowHeader: true },
        ),
      );
    }
  }

  // ── 2. Domain Summary ───────────────────────────────────────────────────────────────────────
  parts.push(para(run("2. Domain Maturity & Capability Summary"), { style: "Heading1" }));
  parts.push(
    table(
      [1650, 1150, 1750, 950, 950, 1250, 950, 988],
      [
        [
          { text: "Domain" },
          { text: "Maturity" },
          { text: "Level" },
          { text: "Target" },
          { text: "Gap" },
          { text: "Capability" },
          { text: "Cap. Target" },
          { text: "Aspects" },
        ],
        ...soc.result.domains.map((d): CellSpec[] => {
          const gap = d.maturity === null ? null : Math.max(0, Math.round((d.target.maturity - d.maturity) * 100) / 100);
          return [
            { text: d.name, bold: true },
            { text: d.maturity === null ? "–" : `${fmt(d.maturity)} / 5` },
            { text: d.maturity === null ? "Not assessed" : maturityName(d.maturity) },
            { text: fmt(d.target.maturity) },
            { text: gap === null ? "–" : fmt(gap), color: gap !== null && gap > 0 ? "B45309" : "15803D", bold: gap !== null && gap > 0 },
            { text: d.target.capability === undefined ? "–" : d.capability === null ? "–" : `${fmt(d.capability)} / 3` },
            { text: d.target.capability === undefined ? "–" : fmt(d.target.capability) },
            { text: `${d.aspects.filter((a) => a.inScope).length} / ${d.aspects.length}` },
          ];
        }),
      ],
      { headerFill: primary, firstRowHeader: true },
    ),
  );

  // ── 3. Aspect Profile by Domain ─────────────────────────────────────────────────────────────
  parts.push(para(run("3. Aspect Profile by Domain"), { style: "Heading1" }));
  const completenessByAspect = new Map<string, number>();
  if (wb) {
    for (const d of wb.domains) {
      for (const a of d.aspects) {
        if (a.completeness !== undefined) completenessByAspect.set(`${d.id}:${a.id}`, a.completeness);
      }
    }
  }

  for (const d of soc.result.domains) {
    parts.push(
      para(
        run(`${d.name}: Maturity ${fmt(d.maturity)} / 5 (target ${fmt(d.target.maturity)})${d.target.capability !== undefined ? `  ·  Capability ${fmt(d.capability)} / 3 (target ${fmt(d.target.capability)})` : ""}`),
        { style: "Heading2" },
      ),
    );
    parts.push(
      table(
        [3100, 1250, 1700, 1250, 1450, 888],
        [
          [
            { text: "Aspect" },
            { text: "Maturity" },
            { text: "Level" },
            { text: "Capability" },
            { text: "Status" },
            { text: "Complete" },
          ],
          ...d.aspects.map((a): CellSpec[] => {
            const unassessed = a.inScope && a.maturity === null && a.capability === null;
            const below = a.inScope && a.maturity !== null && a.maturity < d.target.maturity;
            const capBelow = a.inScope && d.target.capability !== undefined && a.capability !== null && a.capability < d.target.capability;
            const status = !a.inScope
              ? "Out of scope"
              : unassessed
                ? "Not assessed"
                : below
                  ? "Below target"
                  : capBelow
                    ? "Capability gap"
                    : a.maturity === null
                      ? "Maturity not assessed"
                      : "On target";
            const statusColor = !a.inScope || unassessed || (!below && !capBelow && a.maturity === null) ? "64748B" : below || capBelow ? "B45309" : "15803D";
            const comp = completenessByAspect.get(`${d.id}:${a.id}`);
            return [
              { text: a.name, bold: a.inScope },
              { text: !a.inScope || a.maturity === null ? "–" : `${fmt(a.maturity)} / 5` },
              { text: !a.inScope || a.maturity === null ? "–" : maturityName(a.maturity) },
              { text: !a.inScope || a.capability === null ? "–" : `${fmt(a.capability)} / 3` },
              { text: status, color: statusColor, bold: below || capBelow },
              { text: comp !== undefined ? `${Math.round(comp * 100)}%` : "–" },
            ];
          }),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  }

  // ── 4. Priority Improvement Roadmap ─────────────────────────────────────────────────────────
  parts.push(para(run("4. Priority Improvement Roadmap"), { style: "Heading1" }));
  if (soc.result.priorities.length > 0) {
    parts.push(para(run("Maturity Priorities (Largest Gap First)"), { style: "Heading2" }));
    parts.push(
      table(
        [600, 2300, 1650, 5088],
        [
          [{ text: "#" }, { text: "Aspect & Domain" }, { text: "Score / Target" }, { text: "Next Maturity Milestone" }],
          ...soc.result.priorities.slice(0, 12).map((p, i): CellSpec[] => [
            { text: String(i + 1), bold: true, color: primary },
            { text: p.aspect.name, bold: true, subtext: p.domain },
            { text: `${fmt(p.score)} → ${fmt(p.target)}`, bold: true, color: "B45309", subtext: `Gap ${fmt(p.gap)}` },
            { text: p.next ? `Level ${p.next.level} (${p.next.name}): ${p.next.description}` : "Advance towards target level." },
          ]),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  } else {
    parts.push(para(run("No in-scope aspects fall below their domain maturity target.")));
  }

  if (soc.result.capabilityGaps.length > 0) {
    parts.push(para(run("Capability Gaps (Technology & Services)"), { style: "Heading2" }));
    parts.push(
      table(
        [2400, 1750, 5488],
        [
          [{ text: "Aspect & Domain" }, { text: "Capability / Target" }, { text: "Next Capability Milestone" }],
          ...soc.result.capabilityGaps.map((p): CellSpec[] => [
            { text: p.aspect.name, bold: true, subtext: p.domain },
            { text: `${fmt(p.score)} → ${fmt(p.target)}`, bold: true, color: "B45309", subtext: `Gap ${fmt(p.gap)}` },
            { text: p.next ? `Level ${p.next.level} (${p.next.name}): ${p.next.description}` : "Expand operational coverage." },
          ]),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  }

  // ── 5. NIST CSF Alignment (when imported) ───────────────────────────────────────────────────
  let nextSection = 5;
  if (wb?.nistCsf && wb.nistCsf.functions.length > 0) {
    parts.push(para(run(`${nextSection++}. ${wb.nistCsf.version} Alignment`), { style: "Heading1" }));
    parts.push(para(run("Maturity (0–5) and capability (0–3) scores mapped from the imported SOC-CMM workbook.")));
    parts.push(
      table(
        [6238, 1700, 1700],
        [
          [{ text: "Function / Category" }, { text: "Maturity (0–5)" }, { text: "Capability (0–3)" }],
          ...wb.nistCsf.functions.flatMap((fn): CellSpec[][] => [
            [
              { text: `${fn.name} (overall)`, bold: true, color: primary, fill: tintFill },
              { text: fn.maturity === null ? "N/A" : fmt(fn.maturity), bold: true, fill: tintFill },
              { text: fn.capability === null ? "N/A" : fmt(fn.capability), bold: true, fill: tintFill },
            ],
            ...fn.categories.map((cat): CellSpec[] => [
              { text: `    ${cat.name}` },
              { text: cat.maturity === null ? "N/A" : fmt(cat.maturity) },
              { text: cat.capability === null ? "N/A" : fmt(cat.capability) },
            ]),
          ]),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  }

  // ── 6. Assessor Observations & Comments ─────────────────────────────────────────────────────
  const allQuestionNotes = !wb
    ? soc.questions
        .filter((q) => soc.notes[q.id])
        .map((q) => {
          const aspectName = soc.model.domains.flatMap((d) => d.aspects).find((a) => a.id === q.aspect)?.name ?? q.aspect;
          return { id: q.id, aspect: aspectName, kind: q.kind, note: soc.notes[q.id] };
        })
    : [];
  if (soc.workbookComments.length > 0 || allQuestionNotes.length > 0) {
    parts.push(para(run(`${nextSection++}. Assessor Observations & Notes`), { style: "Heading1" }));
    if (soc.workbookComments.length > 0) {
      parts.push(
        table(
          [2200, 900, 6538],
          [
            [{ text: "Aspect & Domain" }, { text: "Ref" }, { text: "Comment / Rationale" }],
            ...soc.workbookComments.map((c): CellSpec[] => [
              { text: c.aspect, bold: true, subtext: c.domain },
              { text: c.ref, color: "475569" },
              { text: c.text },
            ]),
          ],
          { headerFill: primary, firstRowHeader: true },
        ),
      );
    }
    for (const n of allQuestionNotes) {
      parts.push(bullet(`${n.note}`, `${n.aspect} (${n.kind}): `));
    }
  }

  // ── Final Section: About, Scales & Attribution ──────────────────────────────────────────────
  parts.push(para(run(`${nextSection}. Scope, Scoring Scales & Attribution`), { style: "Heading1" }));
  parts.push(
    para(
      run(
        wb
          ? `This report was generated locally from the SOC-CMM®${wb.version ? ` v${wb.version}` : ""} workbook '${wb.fileName}'. It represents a point-in-time snapshot as at ${stampText(h.answersAsAt)} and is not an independent audit or certification.`
          : `This report summarises an indicative SOC maturity self-assessment prepared with crownguard as at ${stampText(h.answersAsAt)}. It is not a formal SOC-CMM assessment, audit or certification.`,
      ),
    ),
  );
  parts.push(para(run("Maturity Scale (0–5)"), { style: "Heading3" }));
  for (const l of soc.model.scales.maturity) {
    parts.push(bullet(l.description, `Level ${l.level} (${l.name}): `));
  }
  parts.push(para(run("Capability Scale (0–3, Technology & Services)"), { style: "Heading3" }));
  for (const l of soc.model.scales.capability) {
    parts.push(bullet(l.description, `Level ${l.level} (${l.name}): `));
  }
  parts.push(para(run(soc.model.attribution, { size: 17, color: "64748B" }), { before: 160 }));

  const sectPr = `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:titlePg/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
  return `${XML}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${parts.join("")}${sectPr}</w:body></w:document>`;
}

/** Build an executive Word (.docx) document for a SOC maturity assessment. */
export function buildSocDocx(catalogue: Catalogue, assessment: Assessment, generatedAt = new Date()): Uint8Array<ArrayBuffer> {
  const model = buildSocReport(catalogue, assessment, generatedAt);
  const enc = new TextEncoder();
  const primary = hex6(model.header.theme.heading, "1E3A8A");
  const accent = hex6(model.header.theme.accent, "2563EB");
  const logo = decodeLogo(model.header.branding.logoDataUrl);

  const logoRel = logo
    ? `<Relationship Id="rIdLogo" Type="${R_NS}/image" Target="media/logo.${logo.ext === "jpeg" ? "jpg" : "png"}"/>`
    : "";
  const imgType = logo
    ? `<Default Extension="${logo.ext === "jpeg" ? "jpg" : "png"}" ContentType="${logo.mime}"/>`
    : "";

  const files: { name: string; data: Uint8Array }[] = [
    {
      name: "[Content_Types].xml",
      data: enc.encode(
        `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>${imgType}` +
          `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
          `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
          `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
          `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
          `</Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(`${XML}<Relationships xmlns="${PKG_NS}"><Relationship Id="rId1" Type="${R_NS}/officeDocument" Target="word/document.xml"/></Relationships>`),
    },
    {
      name: "word/_rels/document.xml.rels",
      data: enc.encode(
        `${XML}<Relationships xmlns="${PKG_NS}">` +
          `<Relationship Id="rIdStyles" Type="${R_NS}/styles" Target="styles.xml"/>` +
          `<Relationship Id="rIdHeader" Type="${R_NS}/header" Target="header1.xml"/>` +
          `<Relationship Id="rIdFooter" Type="${R_NS}/footer" Target="footer1.xml"/>${logoRel}` +
          `</Relationships>`,
      ),
    },
    { name: "word/styles.xml", data: enc.encode(buildStylesXml(primary, accent)) },
    { name: "word/header1.xml", data: enc.encode(buildHeaderXml(model.header.org, model.header.branding.marking)) },
    { name: "word/footer1.xml", data: enc.encode(buildFooterXml(stampText(generatedAt))) },
    { name: "word/document.xml", data: enc.encode(buildDocumentXml(model, logo)) },
  ];

  if (logo) {
    files.push({ name: `word/media/logo.${logo.ext === "jpeg" ? "jpg" : "png"}`, data: logo.bytes });
  }

  return zipStore(files, generatedAt);
}
