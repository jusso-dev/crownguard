// @vitest-environment node
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleSocCmmXlsx } from "../imports/socCmmSample";
import { EXIT, run } from "./index";

let root: string;
const at = (name: string) => join(root, name);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cg-combine-"));
  writeFileSync(at("sydney.xlsx"), sampleSocCmmXlsx({ department: "Sydney SOC", people: "3.60" }));
  writeFileSync(at("perth.xlsx"), sampleSocCmmXlsx({ department: "Perth SOC", people: "1.20" }));
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function combine(...argv: string[]) {
  const [stdout, stderr]: string[][] = [[], []];
  vi.spyOn(console, "log").mockImplementation((...a) => void stdout.push(a.map(String).join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a) => void stderr.push(a.map(String).join(" ")));
  const code = await run(["soc", "combine", ...argv]);
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}
const word = (name: string) => readFileSync(at(name), "utf8");

describe("cg soc combine", () => {
  it("puts two workbooks in one Word report or PDF", async () => {
    const r = await combine(at("sydney.xlsx"), at("perth.xlsx"), "--org", "Riverbend Health", "--out", at("report.docx"));
    expect(r.code, r.stderr).toBe(EXIT.OK);
    expect(JSON.parse(r.stdout)).toEqual({ out: at("report.docx"), view: "teams", assessments: [{ label: "Sydney SOC", date: "2026-04-16" }, { label: "Perth SOC", date: "2026-04-16" }] });
    for (const text of ["Riverbend Health", "They differ most in People (2.40 apart)"]) expect(word("report.docx")).toContain(text);
    expect((await combine(at("sydney.xlsx"), at("perth.xlsx"), "--out", at("report.pdf"))).code).toBe(EXIT.OK);
    expect(readFileSync(at("report.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
    expect((await combine(at("sydney.xlsx"), at("perth.xlsx"), "--out", at("report.html"))).code).toBe(EXIT.OK);
    expect(readFileSync(at("report.html"), "utf8")).toContain("They differ most in People (2.40 apart)");
  }, 120_000);

  it("writes a set to add context to, reports from it, and won't replace it by accident", async () => {
    expect((await combine(at("sydney.xlsx"), at("perth.xlsx"), "--out", at("set.json"))).code).toBe(EXIT.OK);
    const set = JSON.parse(readFileSync(at("set.json"), "utf8"));
    set.about = "Decide where the funding goes.";
    set.entries[1].context = "Two analysts left.";
    set.entries[1].date = "2025-03-04";
    set.view = "time";
    writeFileSync(at("set.json"), JSON.stringify(set));

    expect((await combine(at("set.json"), "--out", at("report.docx"))).code).toBe(EXIT.OK);
    for (const text of ["Decide where the funding goes.", "Two analysts left.", "Change, first to last"]) expect(word("report.docx")).toContain(text);

    const again = await combine(at("sydney.xlsx"), "--out", at("set.json"));
    expect([again.code, again.stderr]).toEqual([EXIT.INVALID, expect.stringContaining("already exists; pass --force")]);
    expect((await combine(at("set.json"), "--force", "--out", at("set.json"))).stderr).toContain("is a file this command reads");
    // Nor through a link that names it as a report.
    if (process.platform !== "win32") {
      symlinkSync(at("set.json"), at("link.docx"));
      expect((await combine(at("sydney.xlsx"), at("perth.xlsx"), "--out", at("link.docx"))).stderr).toContain("leads to set.json, a different kind of file");
    }
    expect(JSON.parse(readFileSync(at("set.json"), "utf8")).about).toBe("Decide where the funding goes.");
  });

  it("says what's wrong with what it was given", async () => {
    writeFileSync(at("notes.json"), "hello");
    writeFileSync(at("fake.xlsx"), "not a workbook");
    const cases: [string[], RegExp][] = [
      [[at("sydney.xlsx"), "--out", at("r.pdf")], /at least two assessments/],
      [[at("sydney.xlsx"), at("perth.xlsx"), "--out", at("r.txt")], /ending in \.pdf, \.docx, \.html or \.json/],
      [[at("sydney.xlsx"), at("perth.xlsx"), "--view", "sideways", "--out", at("r.pdf")], /want teams or time/],
      [[at("sydney.xlsx"), at("notes.json"), "--out", at("r.pdf")], /it isn't a saved assessment/],
      [[at("sydney.xlsx"), at("fake.xlsx"), "--out", at("r.pdf")], /cannot read .*fake\.xlsx/],
      [[at("sydney.xlsx"), at("perth.xlsx"), "--org", "x".repeat(201), "--out", at("r.json")], /--org can be up to 200 characters/],
      [["--out", at("r.pdf")], /^usage: cg soc combine/],
    ];
    for (const [args, message] of cases) {
      const r = await combine(...args);
      expect(r.code, args.join(" ")).toBe(EXIT.INVALID);
      expect(r.stderr).toMatch(message);
    }
    await combine(at("sydney.xlsx"), at("perth.xlsx"), "--out", at("set.json"));
    const set = JSON.parse(readFileSync(at("set.json"), "utf8"));
    delete set.entries[0].date;
    writeFileSync(at("undated.json"), JSON.stringify(set));
    expect((await combine(at("undated.json"), "--view", "time", "--out", at("r.pdf"))).stderr).toMatch(/--view time needs a date for Sydney SOC\./);
    expect((await combine(at("undated.json"), at("perth.xlsx"), "--out", at("r.pdf"))).stderr).toMatch(/is a saved report set\. Combine it on its own/);
  });
});
