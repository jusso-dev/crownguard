// @vitest-environment node
import { copyFileSync, existsSync, linkSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { toSaveFile } from "../format/saveFile";
import { fixtureAssessment } from "../report/fixture";
import { EXIT, run } from "./index";

const FIXTURES = join(process.cwd(), "e2e/fixtures");
let loaded: ReturnType<typeof loadCatalogueFromDisk>;
let root: string;
let saved: string;
let text: string;

beforeAll(() => {
  loaded = loadCatalogueFromDisk();
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cg-first-"));
  saved = join(root, "a.crownguard.json");
  text = toSaveFile(fixtureAssessment(loaded.catalogue, ["microsoft"]), { contentHash: loaded.contentHash });
  writeFileSync(saved, text);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function cg(...argv: string[]) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void stdout.push(a.map(String).join(" ")));
  vi.spyOn(console, "error").mockImplementation((...a) => void stderr.push(a.map(String).join(" ")));
  const code = await run(argv);
  return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

describe("where an export can be written", () => {
  it("never replaces the assessment it reads, however the path is written", async () => {
    const link = join(root, "link.csv");
    const hard = join(root, "hard.pdf");
    const plain = join(root, "assessment");
    symlinkSync(saved, link);
    linkSync(saved, hard);
    copyFileSync(saved, plain);
    for (const args of [
      ["risk-register", "export", saved, "--format", "csv", "--out", saved],
      ["risk-register", "export", saved, "--format", "csv", "--out", link],
      ["risk-register", "export", plain, "--format", "xlsx", "--out", plain],
      ["ai-register", "export", saved, "--format", "csv", "--out", saved],
      ["soc", "export", saved, "--format", "docx", "--out", saved],
      ["render", saved, saved],
      ["render", saved, hard],
      ["diff", saved, plain, "--format", "text", "--out", plain, "--force"],
    ]) {
      const r = await cg(...args);
      expect(r.code, args.join(" ")).toBe(EXIT.INVALID);
      expect(r.stderr, args.join(" ")).toContain("is a file this command reads");
    }
    expect(readFileSync(saved, "utf8")).toBe(text);
    expect(readFileSync(plain, "utf8")).toBe(text);
  });

  it("doesn't put one kind of file under another kind's name", async () => {
    const word = await cg("render", saved, join(root, "report.docx"));
    expect(word.code).toBe(EXIT.INVALID);
    expect(word.stderr).toBe("report.docx would hold the wrong kind of file. Use a name ending in .pdf or .html.\nFor Word, use cg soc export --format docx (SOC maturity only).");
    const other = join(root, "other.crownguard.json");
    copyFileSync(saved, other);
    expect((await cg("risk-register", "export", saved, "--format", "csv", "--out", other)).code).toBe(EXIT.INVALID);
    expect(readFileSync(other, "utf8")).toBe(text);
    expect((await cg("risk-register", "export", saved, "--format", "csv", "--out", join(root, "r.xlsx"))).stderr).toContain("Use a name ending in .csv.");
    expect(existsSync(join(root, "report.docx"))).toBe(false);
    expect((await cg("risk-register", "export", saved, "--format", "csv", "--out", join(root, "register"))).code).toBe(EXIT.OK);
  });
});

describe("what the commands say", () => {
  it("says what a scan left open and what isn't scored yet", async () => {
    const path = join(root, "new.crownguard.json");
    await cg("new", "--org", "Riverbend Health", "--platforms", "aws", "--out", path);
    expect((await cg("score", path, "--format", "text")).stdout).toContain("Risks: no crown jewels are recorded, so none are scored.");

    // Crown jewels that are recorded, but on a platform that has since been deselected, aren't called missing.
    const elsewhere = join(root, "elsewhere.crownguard.json");
    writeFileSync(elsewhere, JSON.stringify({ ...(JSON.parse(text) as object), platforms: ["aws"] }));
    expect((await cg("score", elsewhere, "--format", "text")).stdout).toContain("Risks: none of the crown jewels is on a platform selected");

    const r = await cg("import", path, join(FIXTURES, "prowler-aws.csv"));
    const result = JSON.parse(r.stdout) as { applied: number; mapped: number; needReview: string[]; unmappedFailing: string[] };
    expect(result.needReview).toHaveLength(result.mapped - result.applied);
    expect(result.unmappedFailing.length).toBeGreaterThan(0);
    expect(r.stderr).toContain(`Imported ${result.applied} answers from Prowler (AWS) (Example Co).`);
    expect(r.stderr).toMatch(/\d answers aren't scored yet: they're for crown jewels this assessment doesn't have/);
    expect(r.stderr).toContain(`${result.needReview.length} questions need your review`);
    expect(r.stderr).toContain("no question in crownguard");

    const again = await cg("import", path, join(FIXTURES, "prowler-aws.csv"));
    expect(again.stderr).toContain("already answered and left alone. Pass --overwrite");
  });

  it("explains a file that isn't a saved assessment", async () => {
    const scan = await cg("score", join(FIXTURES, "ScubaResults.json"));
    expect(scan.code).toBe(EXIT.INVALID);
    expect(scan.stderr).toMatch(/is a ScubaGoggles.* scan, not a saved assessment\. To use it: cg import <assessment> /);
    expect((await cg("score", join(root, "none.json"))).stderr).toMatch(/cannot read .*none\.json: there's no file there$/);
    writeFileSync(join(root, "notes.json"), "# secret notes");
    const notes = await cg("score", join(root, "notes.json"));
    expect(notes.stderr).toMatch(/it isn't a saved assessment \(not JSON\)$/);
    expect(notes.stderr).not.toContain("secret");
    expect((await cg("new", "--org", "A", "--platforms", "azure", "--out", join(root, "x.json"))).stderr).toContain("Azure is part of microsoft");
  });
});
