import { assertImportRows, assertImportText, importLimits } from "./limits";

/** CSV reading shared by the importers that take a spreadsheet export: Prowler and the Google OAuth log. */

/** Return the first non-blank line without splitting the whole file into an array of lines. */
function firstNonBlankLine(src: string): string {
  let start = 0;
  while (start < src.length) {
    let end = start;
    while (end < src.length && src[end] !== "\r" && src[end] !== "\n") end++;
    const line = src.slice(start, end);
    if (line.trim() !== "") return line;
    start = end + (src[end] === "\r" && src[end + 1] === "\n" ? 2 : 1);
  }
  return "";
}

/** Which delimiter a CSV uses: count unquoted candidates in the header row and take the one it uses most. */
function detectDelimiter(headerLine: string): string {
  const counts = new Map<string, number>([
    [",", 0],
    [";", 0],
    ["\t", 0],
    ["|", 0],
  ]);
  let quoted = false;
  for (let i = 0; i < headerLine.length; i++) {
    const c = headerLine[i];
    if (quoted) {
      if (c === '"') {
        if (headerLine[i + 1] === '"') i++;
        else quoted = false;
      }
    } else if (c === '"') {
      quoted = true;
    } else {
      const n = counts.get(c);
      if (n !== undefined) counts.set(c, n + 1);
    }
  }
  let bestDelim = ",";
  let bestCount = 0;
  for (const [d, n] of counts) {
    if (n > bestCount) {
      bestDelim = d;
      bestCount = n;
    }
  }
  return bestDelim;
}

/** RFC 4180 fields and rows: quoted fields, doubled quotes, CRLF, LF or CR line endings. Blank rows are dropped. */
export function parseCsv(
  text: string,
  { maxRows = importLimits.maxRows, stopAfter, label = "CSV export" }: { maxRows?: number; stopAfter?: number; label?: string } = {},
): string[][] {
  assertImportText(text, label);
  const src = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const firstLine = firstNonBlankLine(src);
  const delim = detectDelimiter(firstLine);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const finishRow = () => {
    row.push(field);
    if (row.some((c) => c.trim() !== "")) {
      // The first nonblank record is the header. Reject excess before retaining it.
      assertImportRows(rows.length, maxRows, label);
      rows.push(row);
    }
    row = [];
    field = "";
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (src[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      finishRow();
      if (stopAfter !== undefined && rows.length >= stopAfter) return rows;
    } else field += c;
  }
  if (field !== "" || row.length) finishRow();
  return rows;
}

/**
 * The rows under the first row of a parsed CSV, keyed by crownguard's name for each column. `columns` lists the header
 * names a vendor has used for each, preferred first; matching ignores case. A column the file lacks reads as "" and is
 * left out of `found`.
 */
export function readTable<K extends string>(rows: string[][], columns: Record<K, string[]>): { found: Set<K>; records: Record<K, string>[] } {
  const index = new Map((rows[0] ?? []).map((h, i) => [h.trim().toUpperCase(), i] as const));
  const at = Object.entries<string[]>(columns).map(([key, names]) => [key as K, names.map((n) => index.get(n.toUpperCase())).find((i) => i !== undefined)] as const);
  return {
    found: new Set(at.filter(([, i]) => i !== undefined).map(([key]) => key)),
    records: rows.slice(1).map((cells) => Object.fromEntries(at.map(([key, i]) => [key, i === undefined ? "" : (cells[i] ?? "")])) as Record<K, string>),
  };
}

/** A yes/no cell as exports write it: true, false, or undefined when it is neither (a value crownguard doesn't know). */
export function yesNo(v: string | undefined): boolean | undefined {
  const s = (v ?? "").trim();
  if (/^(true|yes|1|y|toggled)$/i.test(s)) return true;
  if (/^(false|no|0|n|none|-|n\/a|)$/i.test(s)) return false;
  return undefined;
}
