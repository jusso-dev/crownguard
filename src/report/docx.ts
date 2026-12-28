/**
 * Word (.docx) building blocks shared by the SOC reports: text, tables, and the package around them, themed with the
 * organisation's logo, colours and protective marking. Built in the browser with `zipStore` and nothing else.
 */
import { stampText } from "../format/vocab";
import { xmlText, zipStore } from "../lib/xlsx";
import type { DocumentHeader } from "./model";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const WP_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PIC_NS = "http://schemas.openxmlformats.org/drawingml/2006/picture";

const LONG_ROW_CHARS = 400;
const LONG_ROW_BREAKS = 6;

export const hex6 = (color: string, fallback: string) => (/^#[0-9a-fA-F]{6}$/.test(color) ? color.slice(1).toUpperCase() : fallback);

/** Parse a PNG or JPEG data URL into bytes and pixel dimensions so Word draws the logo at its true aspect ratio. */
export function decodeLogo(dataUrl: string | undefined): { ext: "png" | "jpeg"; mime: string; bytes: Uint8Array; widthPx: number; heightPx: number } | undefined {
  if (!dataUrl) return undefined;
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return undefined;
  const ext = m[1] as "png" | "jpeg";
  let bin: string;
  try {
    bin = atob(m[2]);
  } catch {
    return undefined;
  }
  if (!bin.length) return undefined;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  let widthPx = 240;
  let heightPx = 80;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (ext === "png" && bytes.length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452) {
    widthPx = view.getUint32(16);
    heightPx = view.getUint32(20);
  } else if (ext === "jpeg" && bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i < bytes.length) {
      if (bytes[i] !== 0xff) break;
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      // End of image, start of scan, or byte stuffing: no SOF frame follows.
      if (marker === 0xd9 || marker === 0xda || marker === 0x00) break;
      // Standalone markers (TEM, RST0-RST7, SOI) carry no 2-byte length field.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (i + 2 > bytes.length) break;
      const len = view.getUint16(i);
      if (len < 2 || i + len > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (len >= 7) {
          heightPx = view.getUint16(i + 3);
          widthPx = view.getUint16(i + 5);
        }
        break;
      }
      i += len;
    }
  }
  if (!widthPx || !heightPx) {
    widthPx = 240;
    heightPx = 80;
  }
  return { ext, mime: `image/${ext}`, bytes, widthPx, heightPx };
}

export function run(text: string, opts: { bold?: boolean; italic?: boolean; size?: number; color?: string } = {}): string {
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

export function para(content: string, opts: { style?: string; before?: number; after?: number; align?: "left" | "center" | "right"; pageBreak?: boolean; keepNext?: boolean; borderBottom?: string; shade?: string } = {}): string {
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

export function bullet(text: string, boldPrefix?: string): string {
  const content = boldPrefix ? `${run("•  ", { bold: true })}${run(boldPrefix, { bold: true })}${run(text)}` : `${run("•  ", { bold: true })}${run(text)}`;
  return `<w:p><w:pPr><w:ind w:left="360" w:hanging="180"/><w:spacing w:before="40" w:after="80"/></w:pPr>${content}</w:p>`;
}

export interface CellSpec {
  text: string;
  bold?: boolean;
  color?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  size?: number;
  subtext?: string;
}

/** Standard Word table sized to the printable A4 width (9638 twips = 170mm). */
export function table(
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
      const isLongRow =
        !isHeader && cells.some((c) => c.text.length > LONG_ROW_CHARS || (c.text.match(/\r?\n/g)?.length ?? 0) >= LONG_ROW_BREAKS);
      const cantSplit = isHeader || !isLongRow ? "<w:cantSplit/>" : "";
      const tblHeader = isHeader ? "<w:tblHeader/>" : "";
      const trPr = cantSplit || tblHeader ? `<w:trPr>${cantSplit}${tblHeader}</w:trPr>` : "";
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

export function logoDrawing(rId: string, widthPx: number, heightPx: number): string {
  // Fit inside max 170px wide × 56px tall (1 px = 9525 EMU at 96 dpi).
  const scale = Math.min(170 / widthPx, 56 / heightPx, 1);
  const cx = Math.max(1, Math.round(widthPx * scale * 9525));
  const cy = Math.max(1, Math.round(heightPx * scale * 9525));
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
  const label = [org.trim() || "Organisation", marking.trim()].filter(Boolean).join("  |  ");
  return `${XML}<w:hdr xmlns:w="${W_NS}">${para(run(label, { size: 16, color: "64748B" }), { align: "right", after: 0 })}</w:hdr>`;
}

function buildFooterXml(generated: string, marking: string): string {
  const field = (instr: string) =>
    `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r>` +
    `<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`;
  const trimmedMarking = marking.trim();
  const markingPara = trimmedMarking
    ? para(run(trimmedMarking, { bold: true, size: 16, color: "1F2937" }), { align: "center", before: 40, after: 0 })
    : "";
  return `${XML}<w:ftr xmlns:w="${W_NS}"><w:p><w:pPr><w:spacing w:after="0"/><w:tabs><w:tab w:val="right" w:pos="9638"/></w:tabs></w:pPr>${run(`Generated ${generated}  ·  crownguard`, { size: 16, color: "64748B" })}<w:r><w:tab/></w:r>${run("Page ", { size: 16, color: "64748B" })}${field("PAGE")}${run(" of ", { size: 16, color: "64748B" })}${field("NUMPAGES")}</w:p>${markingPara}</w:ftr>`;
}

/** The colours a document uses, from its theme. */
export const docxColours = ({ theme }: DocumentHeader) => ({
  primary: hex6(theme.heading, "1E3A8A"),
  accent: hex6(theme.accent, "2563EB"),
  tint: hex6(theme.tint, "EFF6FF"),
});

/** Put a document's paragraphs in a complete .docx, with its styles, running header and footer, and logo. */
export function buildDocx(header: DocumentHeader, body: (logo: ReturnType<typeof decodeLogo>) => string[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const { primary, accent } = docxColours(header);
  const logo = decodeLogo(header.branding.logoDataUrl);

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
    { name: "word/header1.xml", data: enc.encode(buildHeaderXml(header.org, header.branding.marking)) },
    { name: "word/footer1.xml", data: enc.encode(buildFooterXml(stampText(header.generatedAt), header.branding.marking)) },
    { name: "word/document.xml", data: enc.encode(documentXml(body(logo))) },
  ];

  if (logo) {
    files.push({ name: `word/media/logo.${logo.ext === "jpeg" ? "jpg" : "png"}`, data: logo.bytes });
  }

  return zipStore(files, header.generatedAt);
}

function documentXml(parts: string[]): string {
  const sectPr = `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:titlePg/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
  return `${XML}<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>${parts.join("")}${sectPr}</w:body></w:document>`;
}
