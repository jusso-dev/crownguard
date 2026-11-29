import { assertImportRows, assertImportText, importLimits } from "./limits";

/** CSV reading shared by the importers that take a spreadsheet export: Prowler and the Google OAuth log. */

/** Which delimiter a CSV uses: count candidates in the header row and take the one it uses most. */
function detectDelimiter(headerLine: string): string {
  const counts = [",", ";", "\t", "|"].map((d) => [d, headerLine.split(d).length - 1] as const);
  const best = counts.sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ",";
}

/** RFC 4180 fields and rows: quoted fields, doubled quotes, either line ending. Blank rows are dropped. */
export function parseCsv(
  text: string,
  { maxRows = importLimits.maxRows, stopAfter, label = "CSV export" }: { maxRows?: number; stopAfter?: number; label?: string } = {},
): string[][] {
  assertImportText(text, label);
  const src = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const firstLine = src.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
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
    } else if (c === "\n") {
      finishRow();
      if (stopAfter !== undefined && rows.length >= stopAfter) return rows;
    } else if (c !== "\r") field += c;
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
