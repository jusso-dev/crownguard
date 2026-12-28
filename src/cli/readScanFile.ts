import { randomUUID } from "node:crypto";
import { chmodSync, chownSync, closeSync, constants, fstatSync, openSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync, type Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { assertAssessmentBytes, assertAssessmentText, assertImportBytes, importLimits, stripBom } from "../imports/limits";
import { assertXlsxBytes, XLSX_LIMITS } from "../lib/xlsxRead";

const CHUNK_BYTES = 64 * 1024;

/** Scan sources only. One descriptor prevents pathname swaps; the sentinel bounds growth after stat. */
export function readScanFile(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("scan input must be a regular file");
    assertImportBytes(stat.size);
    const buffer = Buffer.alloc(importLimits.maxBytes + 1);
    let bytes = 0;
    while (bytes < buffer.length) {
      const read = readSync(fd, buffer, { offset: bytes, length: buffer.length - bytes, position: null });
      if (read === 0) break;
      bytes += read;
    }
    assertImportBytes(bytes);
    const text = buffer.toString("utf8", 0, bytes);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } finally {
    closeSync(fd);
  }
}

/** Local .crownguard.json reader. Single fd prevents pathname swaps; bounded chunks enforce the 32 MiB limit. */
export function readAssessmentFile(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("assessment input must be a regular file");
    assertAssessmentBytes(stat.size);
    const limit = importLimits.maxAssessmentBytes;
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= limit) {
      const want = Math.min(CHUNK_BYTES, limit + 1 - total);
      const buf = Buffer.allocUnsafe(want);
      const n = readSync(fd, buf, { offset: 0, length: want, position: null });
      if (n === 0) break;
      chunks.push(n === want ? buf : buf.subarray(0, n));
      total += n;
    }
    assertAssessmentBytes(total);
    const text = Buffer.concat(chunks, total).toString("utf8");
    assertAssessmentText(text);
    return stripBom(text);
  } finally {
    closeSync(fd);
  }
}

/** Local .xlsx workbook reader. Single fd prevents pathname swaps; bounded chunks cap growth after stat. */
export function readXlsxFile(path: string): Uint8Array {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("workbook input must be a regular file");
    assertXlsxBytes(stat.size);
    const limit = XLSX_LIMITS.maxArchiveBytes;
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= limit) {
      const want = Math.min(CHUNK_BYTES, limit + 1 - total);
      const buf = Buffer.allocUnsafe(want);
      const n = readSync(fd, buf, { offset: 0, length: want, position: null });
      if (n === 0) break;
      chunks.push(n === want ? buf : buf.subarray(0, n));
      total += n;
    }
    assertXlsxBytes(total);
    return new Uint8Array(Buffer.concat(chunks, total));
  } finally {
    closeSync(fd);
  }
}

/** Give the replacement the same access as the file it replaces. */
function keepAccess(tmp: string, old: Stats) {
  let mode = old.mode & 0o777;
  // Group access is for the old file's group. If this user can't pass the file to it, nobody else's group gets in.
  if (statSync(tmp).gid !== old.gid) {
    try {
      chownSync(tmp, statSync(tmp).uid, old.gid);
    } catch {
      mode &= ~0o070;
    }
  }
  if (mode !== 0o600) chmodSync(tmp, mode);
}

/**
 * Write UTF-8 text or binary bytes safely. When `allowOverwrite` is false, creates exclusively (`wx`) with
 * restrictive permissions (`0600`) so an existing file is never clobbered. When `allowOverwrite` is true, writes to a
 * restrictive (`0600`) sibling temporary file, preserves the existing destination's permissions (when present), and
 * atomically renames it into place so a mid-write I/O or disk-full error leaves the existing file intact without
 * widening access.
 */
export function writeFileAtomically(target: string, content: string | Uint8Array, allowOverwrite: boolean): void {
  if (!target.trim()) {
    throw Object.assign(new Error("output path cannot be empty"), { code: "ENOENT" });
  }
  if (!allowOverwrite) {
    let fd: number;
    try {
      fd = openSync(target, "wx", 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") {
        try {
          if (statSync(target).isDirectory()) {
            throw Object.assign(new Error(`${target} is a directory`), { code: "EISDIR" });
          }
        } catch (statErr) {
          if ((statErr as NodeJS.ErrnoException).code === "EISDIR") throw statErr;
        }
      }
      throw e;
    }
    try {
      writeFileSync(fd, content);
    } catch (e) {
      // This call created the file, so half of one is never left behind to be mistaken for the whole or block a retry.
      try {
        unlinkSync(target);
      } catch {
        // Already gone.
      }
      throw e;
    } finally {
      closeSync(fd);
    }
    return;
  }
  let existing: Stats | undefined;
  // Through a link, replace the file it points to and leave the link.
  let real = target;
  try {
    existing = statSync(target);
    if (existing.isDirectory()) {
      throw Object.assign(new Error(`${target} is a directory`), { code: "EISDIR" });
    }
    real = realpathSync(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const tmp = join(dirname(real), `.${basename(real)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
    if (process.platform !== "win32" && existing) keepAccess(tmp, existing);
    renameSync(tmp, real);
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // Temp file may not have been created or may already have been moved.
    }
    throw e;
  }
}

export function writeTextAtomically(target: string, content: string, allowOverwrite: boolean): void {
  writeFileAtomically(target, content, allowOverwrite);
}
