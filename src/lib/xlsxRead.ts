/**
 * Minimal, dependency-free XLSX reader for browser and Node.
 * Reads ZIP central-directory entries lazily and inflates only requested XML parts via the native
 * `DecompressionStream("deflate-raw")` API, with strict size and entry limits against zip bombs.
 */

export const XLSX_LIMITS = {
  /** Max `.xlsx` archive size accepted (25 MB). */
  maxArchiveBytes: 25 * 1024 * 1024,
  /** Official Excel workbooks with charts and drawings can carry 1,500+ zip parts. */
  maxEntries: 5_000,
  /** Max decompressed bytes for any single XML part we read (15 MB). */
  maxEntryBytes: 15 * 1024 * 1024,
  /** Max total decompressed bytes read across one workbook (40 MB). */
  maxTotalReadBytes: 40 * 1024 * 1024,
  /**
   * Rows read from the top of a sheet; the rest is never inflated. The official SOC-CMM 2.4.3 workbooks format all
   * 1,048,576 rows of "Technology - END" (83 MB of XML) though its content ends within the first 200.
   */
  maxSheetRows: 10_000,
} as const;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

const dec = new TextDecoder("utf-8");

function findEocd(view: DataView, bytes: Uint8Array): number {
  const minOffset = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) return i;
    }
  }
  return -1;
}

const INFLATE_CHUNK_BYTES = 16 * 1024;

/** Check a `.xlsx` file's byte length before reading it into memory. */
export function assertXlsxBytes(byteLength: number): void {
  if (byteLength > XLSX_LIMITS.maxArchiveBytes) {
    throw new Error(`file is too large (${(byteLength / (1024 * 1024)).toFixed(1)} MB; limit is ${XLSX_LIMITS.maxArchiveBytes / (1024 * 1024)} MB)`);
  }
}

function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  assertXlsxBytes(bytes.length);
  if (bytes.length < 22) throw new Error("file is not a valid .xlsx workbook");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x04034b50) {
    // Compound File Binary (.xls or encrypted Office file) starts with D0 CF 11 E0.
    if (view.getUint32(0, true) === 0xe011cfd0) {
      throw new Error("this looks like an older .xls or password-protected Excel file; save an unencrypted .xlsx copy first");
    }
    throw new Error("file is not a valid .xlsx workbook");
  }
  const eocd = findEocd(view, bytes);
  if (eocd < 0) throw new Error("file is not a complete .xlsx workbook (missing zip directory)");

  const totalEntries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (totalEntries > XLSX_LIMITS.maxEntries) {
    throw new Error(`workbook has too many archive entries (${totalEntries}; limit is ${XLSX_LIMITS.maxEntries})`);
  }
  if (cdOffset + cdSize > bytes.length) throw new Error("workbook archive directory is damaged");

  const entries = new Map<string, ZipEntry>();
  let pos = cdOffset;
  const end = cdOffset + cdSize;
  for (let i = 0; i < totalEntries && pos < end; i++) {
    if (pos + 46 > end || view.getUint32(pos, true) !== 0x02014b50) throw new Error("workbook archive entry header is damaged");
    const method = view.getUint16(pos + 10, true);
    let compressedSize = view.getUint32(pos + 20, true);
    let uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    let localHeaderOffset = view.getUint32(pos + 42, true);
    if (pos + 46 + nameLen + extraLen + commentLen > end) throw new Error("workbook archive entry is truncated");
    const name = dec.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

    // Handle ZIP64 extra fields when a 32-bit field is saturated.
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      let ex = pos + 46 + nameLen;
      const exEnd = ex + extraLen;
      while (ex + 4 <= exEnd) {
        const tag = view.getUint16(ex, true);
        const size = view.getUint16(ex + 2, true);
        if (tag === 0x0001 && ex + 4 + size <= exEnd) {
          let cur = ex + 4;
          if (uncompressedSize === 0xffffffff && cur + 8 <= ex + 4 + size) {
            uncompressedSize = Number(view.getBigUint64(cur, true));
            cur += 8;
          }
          if (compressedSize === 0xffffffff && cur + 8 <= ex + 4 + size) {
            compressedSize = Number(view.getBigUint64(cur, true));
            cur += 8;
          }
          if (localHeaderOffset === 0xffffffff && cur + 8 <= ex + 4 + size) {
            localHeaderOffset = Number(view.getBigUint64(cur, true));
          }
          break;
        }
        ex += 4 + size;
      }
    }

    if (!name.startsWith("/") && !name.includes("..")) {
      entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Answers true once the worksheet XML fed to it holds more than `max` rows. A tag split between chunks counts once. */
function rowCounter(max: number): (chunk: Uint8Array) => boolean {
  const latin1 = new TextDecoder("latin1");
  let rows = 0;
  let carry = "";
  return (chunk) => {
    const text = carry + latin1.decode(chunk);
    const cut = Math.max(0, text.lastIndexOf("<"));
    rows += text.slice(0, cut).match(/<(?:[A-Za-z0-9_]+:)?row\b/g)?.length ?? 0;
    // Only the start of a tag matters, so a long value with no tags in it isn't kept.
    carry = text.slice(cut, cut + 200);
    return rows > max;
  };
}

/** `enough`, when given, sees each chunk and ends the read early by answering true. */
async function inflateRawBounded(
  compressed: Uint8Array,
  entryLimit: number,
  chargeTotal: (delta: number) => void,
  enough?: (chunk: Uint8Array) => boolean,
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("this browser doesn't support DecompressionStream to read .xlsx files");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  let aborted = false;

  // Feed small compressed chunks while draining decompressed output concurrently so a zip bomb aborts
  // early instead of expanding the entire entry in a single transform call.
  const writing = (async () => {
    try {
      for (let off = 0; off < compressed.byteLength; off += INFLATE_CHUNK_BYTES) {
        if (aborted) break;
        await writer.write(compressed.subarray(off, Math.min(off + INFLATE_CHUNK_BYTES, compressed.byteLength)) as Uint8Array<ArrayBuffer>);
      }
      if (!aborted) await writer.close();
    } catch {
      // Stream cancelled or aborted by the reader; surfaced by the reader loop.
    }
  })();

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > entryLimit) {
        aborted = true;
        await reader.cancel();
        throw new Error(`workbook part exceeds the ${Math.round(entryLimit / (1024 * 1024))} MB safety limit`);
      }
      try {
        chargeTotal(value.byteLength);
      } catch (err) {
        aborted = true;
        await reader.cancel();
        throw err;
      }
      chunks.push(value);
      if (enough?.(value)) {
        aborted = true;
        await reader.cancel();
        break;
      }
    }
  } finally {
    aborted = true;
    await writing;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Decode XML character entities, including numeric decimal and hex references. */
export function decodeXml(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, code: string) => {
    if (code === "amp") return "&";
    if (code === "lt") return "<";
    if (code === "gt") return ">";
    if (code === "quot") return '"';
    if (code === "apos") return "'";
    const num = code.startsWith("#x") ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(num) && num >= 0 && num <= 0x10ffff ? String.fromCodePoint(num) : m;
  });
}

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag)) !== null) attrs[m[1]] = decodeXml(m[2] ?? m[3] ?? "");
  return attrs;
}

/** Extract concatenated text inside all `<t ...>...</t>` elements within an XML fragment. */
function extractTextRuns(xml: string): string {
  let out = "";
  const re = /<(?:[A-Za-z0-9_]+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out += decodeXml(m[1]);
  return out;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<(?:[A-Za-z0-9_]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?si>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    // Strip East Asian phonetic ruby runs (<rPh><t>...</t></rPh>) so they aren't appended to the cell text.
    const body = m[1].replace(/<(?:[A-Za-z0-9_]+:)?rPh\b[^>]*>[\s\S]*?<\/(?:[A-Za-z0-9_]+:)?rPh>/g, "");
    out.push(extractTextRuns(body));
  }
  return out;
}

export interface XlsxRow {
  row: number;
  /** Column letter (e.g. "B", "G", "AA") -> resolved string value. */
  cells: Record<string, string>;
}

export interface XlsxSheet {
  name: string;
  rows: XlsxRow[];
  /** Look up a single cell by ref (e.g. "G11"). Returns undefined when empty. */
  cell(ref: string): string | undefined;
}

const CELL_REF_RE = /^([A-Za-z]+)(\d+)$/;

function parseWorksheet(name: string, xml: string, sharedStrings: readonly string[]): XlsxSheet {
  const rows: XlsxRow[] = [];
  const byRef = new Map<string, string>();
  const rowRe = /<(?:[A-Za-z0-9_]+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?row>)/g;
  const cellRe = /<(?:[A-Za-z0-9_]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?c>)/g;
  let rm: RegExpExecArray | null;
  let implicitRow = 0;

  while ((rm = rowRe.exec(xml)) !== null) {
    const rAttrs = parseAttrs(rm[1]);
    const rowNum = rAttrs.r ? parseInt(rAttrs.r, 10) : implicitRow + 1;
    implicitRow = rowNum;
    const body = rm[2];
    if (!body) continue;
    const cells: Record<string, string> = {};
    let cm: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(body)) !== null) {
      const attrs = parseAttrs(cm[1]);
      const inner = cm[2] ?? "";
      if (!inner) continue;
      const ref = attrs.r;
      if (!ref) continue;
      const refMatch = CELL_REF_RE.exec(ref);
      if (!refMatch) continue;
      const col = refMatch[1].toUpperCase();
      const normRef = `${col}${refMatch[2]}`;
      const type = attrs.t;
      let val: string | undefined;
      if (type === "inlineStr") {
        val = extractTextRuns(inner);
      } else {
        const vm = /<(?:[A-Za-z0-9_]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_]+:)?v>/.exec(inner);
        if (vm) {
          const raw = decodeXml(vm[1]);
          if (type === "s") {
            const idx = parseInt(raw, 10);
            val = sharedStrings[idx];
          } else if (type === "b") {
            val = raw === "1" ? "TRUE" : "FALSE";
          } else if (type === "e") {
            val = undefined;
          } else {
            val = raw;
          }
        }
      }
      if (val !== undefined && val !== "") {
        cells[col] = val;
        byRef.set(normRef, val);
      }
    }
    if (Object.keys(cells).length > 0) rows.push({ row: rowNum, cells });
  }

  return {
    name,
    rows,
    cell: (ref) => byRef.get(ref.toUpperCase()),
  };
}

export interface XlsxWorkbook {
  sheetNames: readonly string[];
  readSheet(name: string): Promise<XlsxSheet | undefined>;
}

/** Normalize a relative target from `xl/_rels/workbook.xml.rels` into its ZIP entry path, rejecting root traversal. */
function resolveXlPath(target: string): string | undefined {
  const raw = target.replace(/\\/g, "/");
  const rooted = raw.startsWith("/");
  const stripped = raw.replace(/^\/+/, "");
  const parts = rooted || stripped.startsWith("xl/") ? [] : ["xl"];
  for (const seg of stripped.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.length > 0 ? parts.join("/") : undefined;
}

/** Open an `.xlsx` workbook from raw bytes without inflating unused sheets or drawings. */
export async function readXlsxWorkbook(bytes: Uint8Array): Promise<XlsxWorkbook> {
  const entries = readZipDirectory(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let totalRead = 0;
  const chargeTotal = (delta: number) => {
    totalRead += delta;
    if (totalRead > XLSX_LIMITS.maxTotalReadBytes) {
      throw new Error("workbook exceeds the total uncompressed safety limit");
    }
  };

  async function readEntryText(path: string, isSheet = false): Promise<string | undefined> {
    const entry = entries.get(path);
    if (!entry) return undefined;
    // A sheet can be far bigger than the rows read from it. What's inflated is bounded either way.
    if (!isSheet && entry.uncompressedSize > XLSX_LIMITS.maxEntryBytes) {
      throw new Error(`workbook part '${path}' exceeds the safety limit`);
    }
    const off = entry.localHeaderOffset;
    if (off + 30 > bytes.length || view.getUint32(off, true) !== 0x04034b50) {
      throw new Error(`workbook part '${path}' has a damaged header`);
    }
    const localNameLen = view.getUint16(off + 26, true);
    const localExtraLen = view.getUint16(off + 28, true);
    const dataStart = off + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.length) throw new Error(`workbook part '${path}' is truncated`);
    const slice = bytes.subarray(dataStart, dataEnd);

    let inflated: Uint8Array;
    if (entry.method === 0) {
      if (slice.byteLength > XLSX_LIMITS.maxEntryBytes) throw new Error(`workbook part '${path}' exceeds the safety limit`);
      chargeTotal(slice.byteLength);
      inflated = slice;
    } else if (entry.method === 8) {
      inflated = await inflateRawBounded(slice, XLSX_LIMITS.maxEntryBytes, chargeTotal, isSheet ? rowCounter(XLSX_LIMITS.maxSheetRows) : undefined);
    } else {
      throw new Error(`workbook uses unsupported zip compression method ${entry.method}`);
    }
    return dec.decode(inflated);
  }

  const workbookXml = await readEntryText("xl/workbook.xml");
  const relsXml = await readEntryText("xl/_rels/workbook.xml.rels");
  if (!workbookXml || !relsXml) throw new Error("file is not a valid .xlsx workbook (missing xl/workbook.xml)");

  const relMap = new Map<string, string>();
  const relRe = /<(?:[A-Za-z0-9_]+:)?Relationship\b([^>]*?)\/?>/g;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(relsXml)) !== null) {
    const attrs = parseAttrs(rm[1]);
    const resolved = attrs.Target ? resolveXlPath(attrs.Target) : undefined;
    if (attrs.Id && resolved) relMap.set(attrs.Id, resolved);
  }

  const sheetTargets = new Map<string, string>();
  const sheetNames: string[] = [];
  const sheetRe = /<(?:[A-Za-z0-9_]+:)?sheet\b([^>]*?)\/?>/g;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(workbookXml)) !== null) {
    const attrs = parseAttrs(sm[1]);
    const name = attrs.name;
    const rid = attrs["r:id"] ?? Object.entries(attrs).find(([k]) => k.endsWith(":id"))?.[1];
    if (!name || !rid) continue;
    const target = relMap.get(rid);
    if (!target) continue;
    sheetNames.push(name);
    sheetTargets.set(name, target);
  }

  let sharedStringsPromise: Promise<readonly string[]> | undefined;
  const getSharedStrings = () => {
    if (!sharedStringsPromise) {
      sharedStringsPromise = readEntryText("xl/sharedStrings.xml").then((xml) => (xml ? parseSharedStrings(xml) : []));
    }
    return sharedStringsPromise;
  };

  const sheetCache = new Map<string, Promise<XlsxSheet | undefined>>();
  return {
    sheetNames,
    readSheet(name: string) {
      const target = sheetTargets.get(name);
      if (!target) return Promise.resolve(undefined);
      let cached = sheetCache.get(name);
      if (!cached) {
        cached = (async () => {
          const [xml, sst] = await Promise.all([readEntryText(target, true), getSharedStrings()]);
          return xml ? parseWorksheet(name, xml, sst) : undefined;
        })();
        sheetCache.set(name, cached);
      }
      return cached;
    },
  };
}
