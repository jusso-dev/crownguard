import { describe, expect, it } from "vitest";
import { parseCsv, readTable } from "./csv";
import { ImportLimitError } from "./limits";

describe("logical CSV record budget", () => {
  it.each([",", ";", "\t", "|"])("preserves %s, quotes, blank records and embedded line endings", (d) => {
    const text = `\r\nname${d}status\r\n"first\r\nsecond"${d}PASS\r\n  ${d} \r\n"escaped ""quote"""${d}FAIL\r\n`;
    // Delimiter sniffing stays caller-owned; leading blanks are tested separately.
    expect(parseCsv(text.trimStart(), { maxRows: 2 })).toEqual([
      ["name", "status"], ["first\r\nsecond", "PASS"], ['escaped "quote"', "FAIL"],
    ]);
  });

  it.each(["", "\n", "\r\n"])("counts every nonblank data record at EOF with suffix %j", (end) => {
    expect(parseCsv("\n\nheader\na" + end, { maxRows: 2 })).toHaveLength(2);
    expect(parseCsv("\n\nheader\na\na" + end, { maxRows: 2 })).toHaveLength(3);
    expect(() => parseCsv("\n\nheader\na\na\nunmapped" + end, { maxRows: 2 })).toThrow(ImportLimitError);
  });

  it("does not count quoted LF or blank rows, and excludes the first nonblank header", () => {
    expect(parseCsv('h\n"a\nb"\n\n\t\n', { maxRows: 1 })).toEqual([["h"], ["a\nb"]]);
    expect(() => parseCsv('h\n"a\nb"\nlast', { maxRows: 1 })).toThrow(ImportLimitError);
    expect(parseCsv("\n \n", { maxRows: 0 })).toEqual([]);
    expect(parseCsv("header", { maxRows: 0 })).toEqual([["header"]]);
  });

  it("strips a leading UTF-8 BOM before quoted headers and matches column aliases case-insensitively", () => {
    const bom = '\uFEFF"CHECK_ID","STATUS"\n"s3_check","PASS"\n';
    const { found, records } = readTable(parseCsv(bom), { check: ["check_id"], status: ["status"] });
    expect([...found].sort()).toEqual(["check", "status"]);
    expect(records).toEqual([{ check: "s3_check", status: "PASS" }]);
  });

  it("handles standalone CR line endings and ignores delimiters inside quoted headers", () => {
    expect(parseCsv("CHECK_ID,STATUS\rcheck_1,PASS\rcheck_2,FAIL\r")).toEqual([
      ["CHECK_ID", "STATUS"],
      ["check_1", "PASS"],
      ["check_2", "FAIL"],
    ]);
    const quotedHeader = '"Application, name, (full)";Scope;Event\nFathom;openid;Grant\n';
    expect(parseCsv(quotedHeader)).toEqual([
      ["Application, name, (full)", "Scope", "Event"],
      ["Fathom", "openid", "Grant"],
    ]);
  });
});
