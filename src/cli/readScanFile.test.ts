import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ImportLimitError, importLimits } from "../imports/limits";
import { readAssessmentFile, readScanFile, readXlsxFile, writeFileAtomically, writeTextAtomically } from "./readScanFile";

vi.mock("node:fs", async (original) => ({ ...await original<typeof import("node:fs")>() }));
vi.mock("../imports/limits", async (original) => {
  const actual = await original<typeof import("../imports/limits")>();
  Object.assign(actual.importLimits, { maxBytes: 8 });
  return actual;
});
vi.mock("../lib/xlsxRead", async (original) => {
  const actual = await original<typeof import("../lib/xlsxRead")>();
  Object.assign(actual.XLSX_LIMITS, { maxArchiveBytes: 8 });
  return actual;
});
const dirs: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });
const file = (content: string | Buffer) => {
  const dir = fs.mkdtempSync(join(tmpdir(), "cg-scan-read-"));
  dirs.push(dir);
  const path = join(dir, "scan");
  fs.writeFileSync(path, content);
  return path;
};

it("accepts exactly N bytes, follows regular symlinks and closes the same descriptor", () => {
  const path = file("12345678");
  fs.symlinkSync(path, path + "-link");
  const open = vi.spyOn(fs, "openSync");
  const close = vi.spyOn(fs, "closeSync");
  expect(readScanFile(path + "-link")).toBe("12345678");
  expect(open).toHaveBeenCalledExactlyOnceWith(path + "-link", fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  expect(close).toHaveBeenCalledExactlyOnceWith(open.mock.results[0].value);
});

it("rejects N+1 before reading and closes the descriptor", () => {
  const path = file("123456789");
  const read = vi.spyOn(fs, "readSync");
  const close = vi.spyOn(fs, "closeSync");
  expect(() => readScanFile(path)).toThrow(ImportLimitError);
  expect(read).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it("rejects non-regular descriptors without reading, using a nonblocking open", () => {
  const path = file("");
  vi.spyOn(fs, "fstatSync").mockReturnValue({ size: 0, isFile: () => false } as fs.Stats);
  const open = vi.spyOn(fs, "openSync");
  const read = vi.spyOn(fs, "readSync");
  const close = vi.spyOn(fs, "closeSync");
  expect(() => readScanFile(path)).toThrow(/regular file/);
  expect(open.mock.calls[0][1]).toBe(fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  expect(read).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it("counts BOM bytes before stripping and retains UTF-8 replacement decoding", () => {
  expect(readScanFile(file("\uFEFF12345"))).toBe("12345");
  expect(() => readScanFile(file("\uFEFF123456"))).toThrow(ImportLimitError);
  expect(readScanFile(file(Buffer.from([0xff])))).toBe("�");
});

it("continues short reads through EOF without reopening by path", () => {
  const path = file("12345678");
  const original = fs.readSync;
  const read = vi.spyOn(fs, "readSync").mockImplementation((fd, buffer, options) => original(fd, buffer, { ...options, length: Math.min(options?.length ?? buffer.byteLength, 2) }));
  const open = vi.spyOn(fs, "openSync");
  expect(readScanFile(path)).toBe("12345678");
  expect(read).toHaveBeenCalledTimes(5);
  expect(open).toHaveBeenCalledTimes(1);
});

it("bounds growth after stat to the sentinel byte", () => {
  const path = file("123456789");
  vi.spyOn(fs, "fstatSync").mockReturnValue({ size: 2, isFile: () => true } as fs.Stats);
  const read = vi.spyOn(fs, "readSync");
  const close = vi.spyOn(fs, "closeSync");
  expect(() => readScanFile(path)).toThrow(ImportLimitError);
  expect(read.mock.calls[0][1].byteLength).toBe(9);
  expect(read.mock.results.reduce((n, r) => n + Number(r.value), 0)).toBe(9);
  expect(close).toHaveBeenCalledTimes(1);
});

it("closes on stat or read failures", () => {
  const path = file("abc");
  const close = vi.spyOn(fs, "closeSync");
  vi.spyOn(fs, "fstatSync").mockImplementationOnce(() => { throw new Error("stat failed"); });
  expect(() => readScanFile(path)).toThrow("stat failed");
  vi.spyOn(fs, "readSync").mockImplementationOnce(() => { throw new Error("read failed"); });
  expect(() => readScanFile(path)).toThrow("read failed");
  expect(close).toHaveBeenCalledTimes(2);
});

it("readXlsxFile reads bounded regular files and rejects non-regular or oversized workbooks before reading", () => {
  const okPath = file(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]));
  expect(Array.from(readXlsxFile(okPath))).toEqual([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);

  const bigPath = file("123456789");
  const read = vi.spyOn(fs, "readSync");
  expect(() => readXlsxFile(bigPath)).toThrow(/too large/);
  expect(read).not.toHaveBeenCalled();

  vi.spyOn(fs, "fstatSync").mockReturnValueOnce({ size: 0, isFile: () => false } as fs.Stats);
  expect(() => readXlsxFile(okPath)).toThrow(/regular file/);

  vi.spyOn(fs, "fstatSync").mockReturnValueOnce({ size: 2, isFile: () => true } as fs.Stats);
  expect(() => readXlsxFile(bigPath)).toThrow(/too large/);
});

it("writeTextAtomically enforces exclusive creation and preserves existing content on rename or write failure", () => {
  const existing = file("original content");
  const dir = fs.mkdtempSync(join(tmpdir(), "cg-atomic-write-"));
  dirs.push(dir);
  const fresh = join(dir, "fresh.json");

  writeTextAtomically(fresh, "created", false);
  expect(fs.readFileSync(fresh, "utf8")).toBe("created");
  expect(() => writeTextAtomically(fresh, "clobber", false)).toThrow(/EEXIST/);
  expect(fs.readFileSync(fresh, "utf8")).toBe("created");

  writeTextAtomically(existing, "updated content", true);
  expect(fs.readFileSync(existing, "utf8")).toBe("updated content");

  vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
    throw new Error("EXDEV simulated failure");
  });
  expect(() => writeTextAtomically(existing, "partial", true)).toThrow(/EXDEV/);
  expect(fs.readFileSync(existing, "utf8")).toBe("updated content");
  // Temporary sibling file is cleaned up on failure.
  const siblings = fs.readdirSync(join(existing, "..")).filter((name) => name.endsWith(".tmp"));
  expect(siblings).toEqual([]);

  if (process.platform !== "win32") {
    const privatePath = join(dir, "private.json");
    fs.writeFileSync(privatePath, "v1", { mode: 0o600 });
    fs.chmodSync(privatePath, 0o600);
    writeTextAtomically(privatePath, "v2", true);
    expect(fs.statSync(privatePath).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(privatePath, "utf8")).toBe("v2");

    // Newly created files also default to owner-only 0600 permissions.
    const ownerOnly = join(dir, "owner-only.json");
    writeTextAtomically(ownerOnly, "secret", false);
    expect(fs.statSync(ownerOnly).mode & 0o777).toBe(0o600);
  }

  // Binary payloads (XLSX/DOCX) write atomically too.
  const binPath = join(dir, "report.xlsx");
  const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  writeFileAtomically(binPath, bytes, true);
  expect(Array.from(fs.readFileSync(binPath))).toEqual([0x50, 0x4b, 0x03, 0x04]);

  // Empty paths and directory targets fail cleanly without leaving temp files behind.
  const nestedDir = join(dir, "nested");
  fs.mkdirSync(nestedDir);
  expect(() => writeFileAtomically("   ", "x", true)).toThrow(/empty/);
  expect(() => writeFileAtomically(nestedDir, "x", false)).toThrow(/directory/);
  expect(() => writeFileAtomically(nestedDir, "x", true)).toThrow(/directory/);
  expect(fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
});

it("a new file whose write fails is removed, so a retry works, and one that was already there never is", () => {
  const dir = fs.mkdtempSync(join(tmpdir(), "cg-partial-"));
  dirs.push(dir);
  const path = join(dir, "set.json");
  const write = fs.writeFileSync;
  vi.spyOn(fs, "writeFileSync").mockImplementationOnce((fd) => {
    write(fd, "{ half");
    throw new Error("ENOSPC simulated failure");
  });
  expect(() => writeTextAtomically(path, "whole", false)).toThrow(/ENOSPC/);
  expect(fs.existsSync(path)).toBe(false);
  writeTextAtomically(path, "whole", false);
  expect(() => writeTextAtomically(path, "other", false)).toThrow(/EEXIST/);
  expect(fs.readFileSync(path, "utf8")).toBe("whole");
});

it.skipIf(process.platform === "win32")("replacing a file keeps its links and never lets another group in", () => {
  const path = file("v1");
  const link = `${path}.link`;
  fs.symlinkSync(path, link);
  writeTextAtomically(link, "v2", true);
  expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  expect(fs.readFileSync(path, "utf8")).toBe("v2");

  // Another group this user belongs to, when there is one, so the group really has to be carried over.
  const other = process.getgroups!().find((g) => g !== fs.statSync(path).gid);
  if (other === undefined) return;
  fs.chownSync(path, process.getuid!(), other);
  fs.chmodSync(path, 0o640);
  writeTextAtomically(path, "v3", true);
  expect([fs.statSync(path).gid, fs.statSync(path).mode & 0o777]).toEqual([other, 0o640]);

  // When the group can't be carried over, its access goes rather than passing to a different group.
  vi.spyOn(fs, "chownSync").mockImplementation(() => {
    throw Object.assign(new Error("not permitted"), { code: "EPERM" });
  });
  writeTextAtomically(path, "v4", true);
  expect(fs.statSync(path).mode & 0o777).toBe(0o600);
  expect(fs.readFileSync(path, "utf8")).toBe("v4");
});

it("readAssessmentFile enforces the byte limit, counts BOM bytes, rejects non-regular files and checks decoded UTF-8", () => {
  const saved = importLimits.maxAssessmentBytes;
  Object.assign(importLimits, { maxAssessmentBytes: 8 });
  try {
    expect(readAssessmentFile(file("12345678"))).toBe("12345678");
    expect(readAssessmentFile(file("\uFEFF12345"))).toBe("12345");

    const big = file("123456789");
    const read = vi.spyOn(fs, "readSync");
    expect(() => readAssessmentFile(big)).toThrow(ImportLimitError);
    expect(read).not.toHaveBeenCalled();

    expect(() => readAssessmentFile(file("\uFEFF123456"))).toThrow(ImportLimitError);
    // 3 bytes of 0xff expand to 9 UTF-8 bytes of U+FFFD after decoding.
    expect(() => readAssessmentFile(file(Buffer.from([0xff, 0xff, 0xff])))).toThrow(ImportLimitError);

    vi.spyOn(fs, "fstatSync").mockReturnValueOnce({ size: 0, isFile: () => false } as fs.Stats);
    expect(() => readAssessmentFile(file("{}"))).toThrow(/regular file/);
  } finally {
    Object.assign(importLimits, { maxAssessmentBytes: saved });
  }
});
