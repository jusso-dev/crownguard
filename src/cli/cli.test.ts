// @vitest-environment node
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { exampleEntries } from "../engine/aiExamples";
import { loadCatalogueFromDisk } from "../content/disk";
import { toSaveFile } from "../format/saveFile";
import { buildXlsx } from "../lib/xlsx";
import { fixtureAssessment } from "../report/fixture";
import { buildReport } from "../report/model";
import { EXIT, run } from "./index";

const dir = () => mkdtempSync(join(tmpdir(), "cg-cli-"));

let catalogue: ReturnType<typeof loadCatalogueFromDisk>["catalogue"];
let contentHash: string;

beforeAll(() => {
  const loaded = loadCatalogueFromDisk();
  expect(loaded.errors).toEqual([]);
  catalogue = loaded.catalogue;
  contentHash = loaded.contentHash;
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function capture(argv: string[]) {
  const logs: string[] = [];
  const errs: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a) => {
    logs.push(a.map(String).join(" "));
  });
  const error = vi.spyOn(console, "error").mockImplementation((...a) => {
    errs.push(a.map(String).join(" "));
  });
  const code = await run(argv);
  log.mockRestore();
  error.mockRestore();
  return { code, stdout: logs.join("\n"), stderr: errs.join("\n") };
}

const writeAssessment = (path: string, a = fixtureAssessment(catalogue, ["microsoft"])) => {
  writeFileSync(path, toSaveFile(a, { contentHash }));
  return a;
};

describe("argument parsing / help", () => {
  it("prints top-level help", async () => {
    const r = await capture(["--help"]);
    expect(r.code).toBe(EXIT.OK);
    expect(r.stderr).toMatch(/Exit codes/);
  });

  it("rejects unknown commands", async () => {
    const r = await capture(["frobnicate"]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/unknown command/);
  });

  it("exits 1, not 3, on an unknown or malformed option", async () => {
    const r = await capture(["score", "x.json", "--fromat", "text"]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/--fromat/);
  });

  it("shows per-command help", async () => {
    const r = await capture(["score", "--help"]);
    expect(r.code).toBe(EXIT.OK);
    expect(r.stderr).toMatch(/cg score/);
  });
});

describe("cg catalogue", () => {
  it("writes platform JSON", async () => {
    const out = join(dir(), "cat.json");
    const r = await capture(["catalogue", "--platform", "microsoft", "--out", out]);
    expect(r.code).toBe(EXIT.OK);
    const data = JSON.parse(readFileSync(out, "utf8"));
    expect(data).toHaveLength(1);
    expect(data[0].platform.id).toBe("microsoft");
    expect(data[0].questions.length).toBeGreaterThan(10);
  });

  it("rejects unknown platform", async () => {
    const r = await capture(["catalogue", "--platform", "ibm"]);
    expect(r.code).toBe(EXIT.INVALID);
  });
});

describe("cg new", () => {
  it("writes a valid empty assessment", async () => {
    const out = join(dir(), "new.crownguard.json");
    const r = await capture(["new", "--org", "Acme", "--platforms", "microsoft,aws", "--out", out]);
    expect(r.code).toBe(EXIT.OK);
    const raw = JSON.parse(readFileSync(out, "utf8"));
    expect(raw.org.name).toBe("Acme");
    expect(raw.platforms).toEqual(["microsoft", "aws"]);
    expect(raw.schemaVersion).toBeTypeOf("number");
    const v = await capture(["validate", out]);
    expect(v.code).toBe(EXIT.OK);
  });

  it("deduplicates platforms and rejects empty platform lists or oversized org names", async () => {
    const out = join(dir(), "dedup.crownguard.json");
    const ok = await capture(["new", "--org", "Acme", "--platforms", "microsoft,microsoft", "--out", out]);
    expect(ok.code).toBe(EXIT.OK);
    expect(JSON.parse(readFileSync(out, "utf8")).platforms).toEqual(["microsoft"]);

    const empty = await capture(["new", "--org", "Acme", "--platforms", ",,,", "--out", join(dir(), "e.json")]);
    expect(empty.code).toBe(EXIT.INVALID);

    const longOrg = await capture(["new", "--org", "A".repeat(250), "--platforms", "aws", "--out", join(dir(), "l.json")]);
    expect(longOrg.code).toBe(EXIT.INVALID);
  });

  it("exits 1 (INVALID), not 3 (UNEXPECTED), when cg import receives an unrecognised scan file", async () => {
    const d = dir();
    const assessmentPath = join(d, "a.crownguard.json");
    const scanPath = join(d, "bad-scan.txt");
    writeAssessment(assessmentPath);
    writeFileSync(scanPath, "not any known scan output");
    const r = await capture(["import", assessmentPath, scanPath]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/could not detect/i);
  });

  it("refuses to replace an existing file without --force", async () => {
    const out = join(dir(), "new.crownguard.json");
    writeFileSync(out, "keep me");
    const r = await capture(["new", "--org", "Acme", "--platforms", "microsoft", "--out", out]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/already exists; pass --force/);
    expect(readFileSync(out, "utf8")).toBe("keep me");
    const forced = await capture(["new", "--org", "Acme", "--platforms", "microsoft", "--out", out, "--force"]);
    expect(forced.code).toBe(EXIT.OK);
    expect(JSON.parse(readFileSync(out, "utf8")).org.name).toBe("Acme");
  });

  it("requires --org", async () => {
    const r = await capture(["new", "--platforms", "microsoft"]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/--org/);
  });
});

describe("cg import", () => {
  it("applies an m365-secure fixture", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    // Empty answers so suggestions apply without --overwrite.
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.answers = {};
    a.notes = {};
    writeFileSync(assessmentPath, toSaveFile(a, { contentHash }));
    const scan = join(process.cwd(), "e2e/fixtures/m365-secure-scan.json");
    const r = await capture(["import", assessmentPath, scan, "--tool", "m365-secure", "--licence"]);
    expect(r.code).toBe(EXIT.OK);
    const summary = JSON.parse(r.stdout);
    expect(summary.applied).toBeGreaterThan(0);
    expect(summary.importer).toBe("m365-secure");
    const saved = JSON.parse(readFileSync(assessmentPath, "utf8"));
    expect(Object.keys(saved.answers).length).toBeGreaterThan(0);
    expect(saved.imports?.length).toBe(1);
  });

  it("reads assessment and scan files that start with a UTF-8 byte order mark", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.answers = {};
    a.notes = {};
    writeFileSync(assessmentPath, `\uFEFF${toSaveFile(a, { contentHash })}`);
    const scan = join(root, "scan.json");
    writeFileSync(scan, `\uFEFF${readFileSync(join(process.cwd(), "e2e/fixtures/m365-secure-scan.json"), "utf8")}`);
    const r = await capture(["import", assessmentPath, scan, "--tool", "m365-secure"]);
    expect(r.code).toBe(EXIT.OK);
    expect(JSON.parse(r.stdout).applied).toBeGreaterThan(0);
  });

  it("refuses to rewrite a file saved by a newer build", async () => {
    const root = dir();
    const assessmentPath = join(root, "future.crownguard.json");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.answers = {};
    const text = JSON.stringify({ ...a, schemaVersion: 99 }, null, 2);
    writeFileSync(assessmentPath, text);
    const scan = join(process.cwd(), "e2e/fixtures/m365-secure-scan.json");
    const r = await capture(["import", assessmentPath, scan, "--tool", "m365-secure"]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/schema 99, newer than this build/);
    expect(readFileSync(assessmentPath, "utf8")).toBe(text);
  });

  it("imports a Prowler scan with an 83 character check id into a file that still validates", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    const a = fixtureAssessment(catalogue, ["aws"]);
    a.answers = {};
    a.notes = {};
    writeFileSync(assessmentPath, toSaveFile(a, { contentHash }));
    const id = "cloudwatch_log_metric_filter_and_alarm_for_cloudtrail_configuration_changes_enabled";
    const scan = join(root, "prowler.csv");
    writeFileSync(
      scan,
      ["CHECK_ID;CHECK_TITLE;STATUS;MUTED;ACCOUNT_UID;RESOURCE_UID;TIMESTAMP", `${id};A check;PASS;False;123456789012;arn:aws:cloudtrail:ap-southeast-2:123456789012:trail/main;2026-10-08T22:00:00Z`].join("\n"),
    );
    const r = await capture(["import", assessmentPath, scan, "--tool", "prowler"]);
    expect(r.code).toBe(EXIT.OK);
    expect(JSON.parse(readFileSync(assessmentPath, "utf8")).evidence["AWS-LOG-006"].checks[0].id).toBe(id);
    const v = await capture(["validate", assessmentPath]);
    expect(v.code).toBe(EXIT.OK);
  });

  it("fails when the scan file is missing", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    writeAssessment(assessmentPath);
    const r = await capture(["import", assessmentPath, join(root, "nope.json")]);
    expect(r.code).toBe(EXIT.INVALID);
  });
});

describe("cg score", () => {
  it("reports posture, a band and score for each crown jewel, and E8 levels", async () => {
    const root = dir();
    const path = join(root, "a.crownguard.json");
    const assessment = writeAssessment(path);
    const r = await capture(["score", path]);
    expect(r.code).toBe(EXIT.OK);
    const got = JSON.parse(r.stdout);
    expect(got.posture.score).toBeGreaterThan(0);
    expect(got.posture.score).toBeLessThan(1);
    expect(got.risks.map((x: { jewel: string }) => x.jewel).sort()).toEqual(assessment.jewels.map((j) => j.name).sort());
    for (const x of got.risks) expect(["Low", "Medium", "High", "Extreme"]).toContain(x.band);
    expect(got.e8).toHaveLength(8);
  });

  it("adds an action's owner and due date to the roadmap only when they are recorded", async () => {
    const path = join(dir(), "a.crownguard.json");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    writeAssessment(path, a);
    const [first, second] = JSON.parse((await capture(["score", path])).stdout).roadmap as Record<string, unknown>[];
    expect(first).not.toHaveProperty("owner");
    a.actions = { [String(first.id)]: { owner: "Alex Chen", due: "2027-01-15" }, [String(second.id)]: { owner: "Priya Nair" } };
    writeAssessment(path, a);
    const planned = JSON.parse((await capture(["score", path])).stdout).roadmap as Record<string, unknown>[];
    expect(planned[0]).toEqual({ ...first, owner: "Alex Chen", due: "2027-01-15" });
    expect(planned[1]).toEqual({ ...second, owner: "Priya Nair" });
  });

  it("adds Essentials per domain, with not assessed kept apart, only when the assessment asks for it", async () => {
    const root = dir();
    const plainPath = join(root, "plain.crownguard.json");
    writeAssessment(plainPath);
    const plain = JSON.parse((await capture(["score", plainPath])).stdout);
    expect(plain.essentials).toBeUndefined();
    const path = join(root, "e.crownguard.json");
    writeAssessment(path, { ...fixtureAssessment(catalogue, ["microsoft"]), essentials: { chapter: "enterprise-it" } });
    const got = JSON.parse((await capture(["score", path])).stdout);
    expect(got.e8).toEqual(plain.e8);
    expect(got.essentials.indicative).toBe(true);
    expect(got.essentials.domains.map((d: { id: string }) => d.id).slice(0, 2)).toEqual(["BS", "IS"]);
    for (const d of got.essentials.domains) expect(Object.keys(d.counts).sort()).toEqual(["fully-effective", "not-assessed", "not-effective", "partially-effective"]);
    const text = (await capture(["score", path, "--format", "text"])).stdout;
    expect(text).toMatch(/Essentials \(enterprise-it, indicative\): BS=/);
  });

  it("text format is a short human summary", async () => {
    const path = join(dir(), "a.crownguard.json");
    writeAssessment(path);
    const r = await capture(["score", path, "--format", "text"]);
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).toMatch(/Riverbend Health/);
    expect(r.stdout).toMatch(/posture/);
  });

  it("rejects a missing assessment", async () => {
    const r = await capture(["score", join(dir(), "missing.json")]);
    expect(r.code).toBe(EXIT.INVALID);
  });
});

describe("cg diff", () => {
  it("reports posture, crown-jewel risk, closed gap and regression deltas in JSON and text", async () => {
    const root = dir();
    const beforePath = join(root, "q1.crownguard.json");
    const afterPath = join(root, "q2.crownguard.json");
    const before = fixtureAssessment(catalogue, ["microsoft"]);
    const after = structuredClone(before);
    const closedId = Object.entries(before.answers).find(([, ans]) => ans === "no")![0];
    const regressedId = Object.entries(before.answers).find(([, ans]) => ans === "yes")![0];
    after.answers[closedId] = "yes";
    after.answers[regressedId] = "no";
    writeAssessment(beforePath, before);
    writeAssessment(afterPath, after);

    const jsonRes = await capture(["diff", beforePath, afterPath]);
    expect(jsonRes.code).toBe(EXIT.OK);
    const got = JSON.parse(jsonRes.stdout);
    expect(got.controls.closed.map((c: { id: string }) => c.id)).toContain(closedId);
    expect(got.controls.regressed.map((c: { id: string }) => c.id)).toContain(regressedId);

    const textRes = await capture(["diff", beforePath, afterPath, "--format", "text"]);
    expect(textRes.code).toBe(EXIT.OK);
    expect(textRes.stdout).toContain("Riverbend Health comparison");
    expect(textRes.stdout).toContain("Regressed controls:");
    expect(textRes.stdout).toContain(regressedId);

    const mdPath = join(root, "diff.md");
    const mdRes = await capture(["diff", beforePath, afterPath, "--format", "markdown", "--out", mdPath]);
    expect(mdRes.code).toBe(EXIT.OK);
    expect(JSON.parse(mdRes.stdout)).toEqual({ out: mdPath, format: "markdown" });
    const mdContent = readFileSync(mdPath, "utf8");
    expect(mdContent).toContain("# Riverbend Health assessment comparison");
    expect(mdContent).toContain(`\`${regressedId}\``);
    expect(mdContent).toContain(`\`${closedId}\``);

    // Refuses to overwrite an existing --out file without --force, succeeds with --force.
    const clash = await capture(["diff", beforePath, afterPath, "--format", "markdown", "--out", mdPath]);
    expect(clash.code).toBe(EXIT.INVALID);
    expect(clash.stderr).toMatch(/already exists/);
    const forced = await capture(["diff", beforePath, afterPath, "--format", "markdown", "--out", mdPath, "--force"]);
    expect(forced.code).toBe(EXIT.OK);
  });

  it("rejects missing arguments or unknown format", async () => {
    const path = join(dir(), "a.crownguard.json");
    writeAssessment(path);
    expect((await capture(["diff", path])).code).toBe(EXIT.INVALID);
    expect((await capture(["diff", path, path, "--format", "yaml"])).code).toBe(EXIT.INVALID);
  });
});

describe("cg render", () => {
  it("PDF text contains org name and a top risk; AI register when present", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    const pdfPath = join(root, "out.pdf");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.aiRegister = { entries: exampleEntries(a) };
    writeFileSync(assessmentPath, toSaveFile(a, { contentHash }));

    const r = await capture(["render", assessmentPath, pdfPath]);
    expect(r.code).toBe(EXIT.OK);
    expect(readFileSync(pdfPath).subarray(0, 5).toString()).toBe("%PDF-");

    const doc = await getDocument({ data: new Uint8Array(readFileSync(pdfPath)) }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++)
      pages.push((await (await doc.getPage(i)).getTextContent()).items.map((it) => ("str" in it ? it.str : "")).join(" "));
    const text = pages.join("\n").replace(/\s+/g, " ");
    expect(text).toContain("Riverbend Health");
    const top = buildReport(catalogue, a).risks[0];
    expect(text).toContain(top.jewel.name);
    expect(text).toContain("AI use-case register");
  }, 120_000);

  it("writes the full report as an accessible web page for an .html file name", async () => {
    const path = join(dir(), "a.crownguard.json");
    const a = writeAssessment(path);
    const page = join(dir(), "report.html");
    const r = await capture(["render", path, page]);
    expect(r.code).toBe(EXIT.OK);
    const text = readFileSync(page, "utf8");
    expect(text.startsWith("<!doctype html>")).toBe(true);
    expect(text).toContain(`Crown-jewel risk assessment: ${a.org.name}`);
    expect(text).toContain('<h2 id="risk-register">Risk register</h2>');

    const other = join(dir(), "other.html");
    writeFileSync(path, toSaveFile({ ...a, soc: { answers: { "SOC-BUS-001": 2 }, outOfScope: [] } }, { contentHash: "test" }));
    expect((await capture(["render", path, other, "--kind", "soc"])).code).toBe(EXIT.OK);
    expect(readFileSync(other, "utf8")).toContain(`<h1>SOC maturity assessment: ${a.org.name}</h1>`);

    writeFileSync(path, toSaveFile({ ...a, aiRegister: { entries: exampleEntries(a) } }, { contentHash: "test" }));
    expect((await capture(["render", path, other, "--kind", "ai-register"])).code).toBe(EXIT.OK);
    expect(readFileSync(other, "utf8")).toContain(`<h1>AI use-case register: ${a.org.name}</h1>`);
  });

  it("renders the kind of report the file was made for unless told otherwise", async () => {
    const path = join(dir(), "a.crownguard.json");
    const a = writeAssessment(path);
    writeFileSync(path, toSaveFile({ ...a, mode: "soc", soc: { answers: { "SOC-BUS-001": 2 }, outOfScope: [] } }, { contentHash: "test" }));
    const page = join(dir(), "report.html");
    const r = await capture(["render", path, page]);
    expect(r.code, r.stderr).toBe(EXIT.OK);
    expect(JSON.parse(r.stdout).kind).toBe("soc");
    expect(readFileSync(page, "utf8")).toContain(`<h1>SOC maturity assessment: ${a.org.name}</h1>`);
    expect(JSON.parse((await capture(["render", path, page, "--kind", "full"])).stdout).kind).toBe("full");
  });

  it("rejects unknown --kind", async () => {
    const path = join(dir(), "a.crownguard.json");
    writeAssessment(path);
    const r = await capture(["render", path, join(dir(), "x.pdf"), "--kind", "slides"]);
    expect(r.code).toBe(EXIT.INVALID);
  });
});

describe("cg risk-register export", () => {
  it("writes CSV and XLSX risk register exports", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    const csvPath = join(root, "risk.csv");
    const xlsxPath = join(root, "risk.xlsx");
    const a = writeAssessment(assessmentPath);

    const csvRes = await capture(["risk-register", "export", assessmentPath, "--format", "csv", "--out", csvPath]);
    expect(csvRes.code).toBe(EXIT.OK);
    const csv = readFileSync(csvPath, "utf8");
    expect(csv.startsWith("\uFEFFCrown jewel,")).toBe(true);
    for (const j of a.jewels) expect(csv).toContain(j.name);

    const xlsxRes = await capture(["risk-register", "export", assessmentPath, "--format", "xlsx", "--out", xlsxPath]);
    expect(xlsxRes.code).toBe(EXIT.OK);
    const bytes = readFileSync(xlsxPath);
    expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(bytes.toString("utf8")).toContain('name="Remediation roadmap"');
  });

  it("fails when there are no crown jewels on selected platforms", async () => {
    const root = dir();
    const assessmentPath = join(root, "empty.crownguard.json");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.jewels = [];
    writeAssessment(assessmentPath, a);
    const r = await capture(["risk-register", "export", assessmentPath, "--format", "csv", "--out", join(root, "x.csv")]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/no crown jewels/);
  });
});

describe("cg ai-register export", () => {
  it("writes CSV", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    const csvPath = join(root, "reg.csv");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.aiRegister = { entries: exampleEntries(a) };
    writeFileSync(assessmentPath, toSaveFile(a, { contentHash }));
    const r = await capture(["ai-register", "export", assessmentPath, "--format", "csv", "--out", csvPath]);
    expect(r.code).toBe(EXIT.OK);
    const csv = readFileSync(csvPath, "utf8");
    expect(csv.startsWith("\uFEFFUse case name,")).toBe(true);
    for (const e of a.aiRegister.entries) expect(csv).toContain(e.name);
  });

  it("fails without AI entries", async () => {
    const root = dir();
    const assessmentPath = join(root, "a.crownguard.json");
    writeAssessment(assessmentPath);
    const r = await capture(["ai-register", "export", assessmentPath, "--format", "csv", "--out", join(root, "x.csv")]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/no AI register/);
  });
});

describe("cg ai-register import-consent", () => {
  it("classifies a Google OAuth consent CSV offline without keeping user identities", async () => {
    const csv = join(process.cwd(), "e2e/fixtures/consent-google-oauth.csv");
    const r = await capture(["ai-register", "import-consent", csv]);
    expect(r.code).toBe(EXIT.OK);
    expect(r.stdout).not.toContain("ana.ivanovic");
    expect(r.stdout).not.toContain("bo.chen");
    expect(r.stdout).not.toContain("chi.nguyen");
    const got = JSON.parse(r.stdout);
    expect(got.source).toBe("google");
    expect(got.users).toBe(3);
    expect(got.summary).toEqual({ known: 1, highReach: 1, other: 1 });
    expect(got.groups.known[0].name).toBe("Fathom Meeting Assistant");
  });

  it("imports a Microsoft Graph export into a standalone AI register and merges with deduplication via --into", async () => {
    const root = dir();
    const graph = join(process.cwd(), "e2e/fixtures/consent-graph.json");
    const google = join(process.cwd(), "e2e/fixtures/consent-google-oauth.csv");
    const outPath = join(root, "ai.crownguard.json");

    const standalone = await capture(["ai-register", "import-consent", graph, "--org", "Riverbend Health", "--out", outPath]);
    expect(standalone.code).toBe(EXIT.OK);
    const created = JSON.parse(standalone.stdout);
    expect(created.mode).toBe("ai-register");
    expect(created.added).toBeGreaterThan(0);
    const createdFile = JSON.parse(readFileSync(outPath, "utf8")) as { aiRegister?: { createdAt?: string } };
    expect(createdFile.aiRegister?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const clash = await capture(["ai-register", "import-consent", graph, "--out", outPath]);
    expect(clash.code).toBe(EXIT.INVALID);
    expect(clash.stderr).toMatch(/already exists/);

    const validated = await capture(["validate", outPath]);
    expect(validated.code).toBe(EXIT.OK);

    const existing = join(root, "full.crownguard.json");
    writeAssessment(existing);
    const merged = await capture(["ai-register", "import-consent", google, "--into", existing, "--include", "high-reach"]);
    expect(merged.code).toBe(EXIT.OK);
    expect(JSON.parse(merged.stdout)).toMatchObject({ mode: "full", added: 2, skipped: 0, totalEntries: 2 });
    const savedText = readFileSync(existing, "utf8");
    const savedJson = JSON.parse(savedText) as { aiRegister?: { createdAt?: string } };
    expect(savedJson.aiRegister?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(savedText).toContain("Fathom Meeting Assistant");
    expect(savedText).toContain("Contoso Backup Tool");
    expect(savedText).not.toContain("ana.ivanovic");

    // Re-running the same import skips already imported connectors instead of duplicating them.
    const again = await capture(["ai-register", "import-consent", google, "--into", existing, "--include", "high-reach"]);
    expect(again.code).toBe(EXIT.OK);
    expect(JSON.parse(again.stdout)).toMatchObject({ added: 0, skipped: 2, totalEntries: 2 });

    // An app whose name exceeds 200 characters is deduplicated against its truncated saved name on re-import,
    // and existing register dates (createdAt) are preserved.
    const longName = `${"A".repeat(205)} Suffix`;
    const longCsv = join(root, "long-name.csv");
    writeFileSync(
      longCsv,
      `Application name,Application ID,Scope,Event,User\n"${longName}",long-app-1,https://www.googleapis.com/auth/drive.readonly,Authorize,alex@riverbend.example\n`,
    );
    const prior = JSON.parse(readFileSync(existing, "utf8")) as Record<string, unknown>;
    (prior.aiRegister as Record<string, unknown>).createdAt = "2026-01-15";
    writeFileSync(existing, JSON.stringify(prior));

    const firstLong = await capture(["ai-register", "import-consent", longCsv, "--into", existing, "--include", "all"]);
    expect(firstLong.code).toBe(EXIT.OK);
    expect(JSON.parse(firstLong.stdout)).toMatchObject({ added: 1, skipped: 0 });
    const afterFirstLong = JSON.parse(readFileSync(existing, "utf8")) as { aiRegister?: { createdAt?: string } };
    expect(afterFirstLong.aiRegister?.createdAt).toBe("2026-01-15");

    const secondLong = await capture(["ai-register", "import-consent", longCsv, "--into", existing, "--include", "all"]);
    expect(secondLong.code).toBe(EXIT.OK);
    expect(JSON.parse(secondLong.stdout)).toMatchObject({ added: 0, skipped: 1 });

    const badInclude = await capture(["ai-register", "import-consent", google, "--include", "unknown"]);
    expect(badInclude.code).toBe(EXIT.INVALID);
    expect(badInclude.stderr).toMatch(/unknown --include/);
  }, 15_000);
});

describe("cg soc export", () => {
  it("writes an executive SOC Word (.docx) report", async () => {
    const root = dir();
    const assessmentPath = join(root, "soc.crownguard.json");
    const docxPath = join(root, "soc-report.docx");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.soc = {
      provider: "hybrid",
      answers: { "SOC-BUS-001": 3, "SOC-TEC-001": 2 },
      notes: { "SOC-BUS-001": "Board-approved charter." },
      outOfScope: [],
    };
    writeAssessment(assessmentPath, a);
    const r = await capture(["soc", "export", assessmentPath, "--format", "docx", "--out", docxPath]);
    expect(r.code).toBe(EXIT.OK);
    expect(JSON.parse(r.stdout)).toEqual({ out: docxPath, format: "docx" });
    const bytes = readFileSync(docxPath);
    expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
    const text = bytes.toString("utf8");
    expect(text).toContain("word/document.xml");
    expect(text).toContain("Board-approved charter.");
  });

  it("writes CSV and XLSX SOC maturity exports", async () => {
    const root = dir();
    const assessmentPath = join(root, "soc.crownguard.json");
    const csvPath = join(root, "soc.csv");
    const xlsxPath = join(root, "soc.xlsx");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    a.soc = {
      provider: "hybrid",
      answers: { "SOC-BUS-001": 3, "SOC-TEC-001": 2 },
      notes: { "SOC-BUS-001": "Board-approved charter." },
      outOfScope: [],
    };
    writeAssessment(assessmentPath, a);

    const csvRes = await capture(["soc", "export", assessmentPath, "--format", "csv", "--out", csvPath]);
    expect(csvRes.code).toBe(EXIT.OK);
    expect(JSON.parse(csvRes.stdout).rows).toBeGreaterThan(10);
    const csv = readFileSync(csvPath, "utf8");
    expect(csv.startsWith("\uFEFFDomain,Aspect,Scope,")).toBe(true);
    expect(csv).toContain("Board-approved charter.");

    const xlsxRes = await capture(["soc", "export", assessmentPath, "--format", "xlsx", "--out", xlsxPath]);
    expect(xlsxRes.code).toBe(EXIT.OK);
    expect(JSON.parse(xlsxRes.stdout).format).toBe("xlsx");
    const xlsxBytes = readFileSync(xlsxPath);
    expect(xlsxBytes.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(xlsxBytes.toString("utf8")).toContain("Aspect profile");
  });

  it("fails without SOC answers or with an unsupported format", async () => {
    const root = dir();
    const assessmentPath = join(root, "plain.crownguard.json");
    writeAssessment(assessmentPath);
    const missing = await capture(["soc", "export", assessmentPath, "--format", "docx", "--out", join(root, "x.docx")]);
    expect(missing.code).toBe(EXIT.INVALID);
    expect(missing.stderr).toMatch(/no SOC maturity answers/);

    const badFormat = await capture(["soc", "export", assessmentPath, "--format", "pdf", "--out", join(root, "x.pdf")]);
    expect(badFormat.code).toBe(EXIT.INVALID);
    expect(badFormat.stderr).toMatch(/unknown --format/);
  });
});

describe("cg soc import", () => {
  const sparseRow = (cells: Record<number, string>): string[] => {
    const max = Math.max(-1, ...Object.keys(cells).map(Number));
    const out = Array<string>(max + 1).fill("");
    for (const [col, val] of Object.entries(cells)) out[Number(col)] = val;
    return out;
  };

  const makeWorkbook = () =>
    buildXlsx([
      { name: "Introduction - INT", rows: [sparseRow({ 1: "Version", 6: "2.4.2, advanced version" })] },
      {
        name: "General - PRO",
        rows: [
          sparseRow({ 1: "Department(s)", 6: "Riverbend Cyber Operations" }),
          sparseRow({ 1: "Sector", 6: "Health" }),
          sparseRow({ 1: "Name(s)", 6: "Alex Chen" }),
          sparseRow({ 1: "SOC organisational model", 6: "Hybrid SOC" }),
        ],
      },
      {
        name: "Results - OVR",
        rows: [
          sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
          sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "3.20" }),
          sparseRow({ 2: "overall", 3: "Business", 7: "3.20", 9: "3.0" }),
          sparseRow({ 1: "Technology", 3: "1. Log monitoring", 7: "2.80", 11: "2.20", 15: "Yes" }),
          sparseRow({ 3: "2. Network Monitoring", 7: "0", 11: "0", 15: "No" }),
          sparseRow({ 2: "overall", 3: "Technology", 7: "2.80", 9: "3.0", 11: "2.20", 13: "2.0" }),
        ],
      },
    ]);

  it("imports a SOC-CMM workbook into a standalone SOC assessment and exports DOCX", async () => {
    const root = dir();
    const xlsxPath = join(root, "riverbend-soc.xlsx");
    const outPath = join(root, "soc.crownguard.json");
    const docxPath = join(root, "soc.docx");
    writeFileSync(xlsxPath, makeWorkbook());

    const res = await capture(["soc", "import", xlsxPath, "--org", "Riverbend Health", "--out", outPath]);
    expect(res.code).toBe(EXIT.OK);
    expect(JSON.parse(res.stdout)).toMatchObject({
      out: outPath,
      mode: "soc",
      org: "Riverbend Health",
      fileName: "riverbend-soc.xlsx",
      version: "2.4.2, advanced version",
      aspects: 3,
      inScope: 2,
      allZero: false,
    });

    // Refuses to replace an existing --out file without --force.
    const clash = await capture(["soc", "import", xlsxPath, "--out", outPath]);
    expect(clash.code).toBe(EXIT.INVALID);
    expect(clash.stderr).toMatch(/already exists/);

    const score = await capture(["score", outPath]);
    expect(score.code).toBe(EXIT.OK);
    expect(JSON.parse(score.stdout).soc).toMatchObject({ overall: 3, provider: "hybrid" });

    const docx = await capture(["soc", "export", outPath, "--format", "docx", "--out", docxPath]);
    expect(docx.code).toBe(EXIT.OK);
    expect(readFileSync(docxPath).toString("utf8")).toContain("riverbend-soc.xlsx");
  }, 15_000);

  it("merges a workbook into an existing assessment via --into while preserving jewels and unknown fields", async () => {
    const root = dir();
    const xlsxPath = join(root, "soc.xlsx");
    const assessmentPath = join(root, "full.crownguard.json");
    writeFileSync(xlsxPath, makeWorkbook());
    const base = fixtureAssessment(catalogue, ["microsoft"]);
    const raw = JSON.parse(toSaveFile(base, { contentHash })) as Record<string, unknown>;
    raw.soc = { answers: {}, outOfScope: [], customSocExtension: "keep-me" };
    writeFileSync(assessmentPath, JSON.stringify(raw, null, 2));

    const res = await capture(["soc", "import", xlsxPath, "--into", assessmentPath]);
    expect(res.code).toBe(EXIT.OK);
    expect(JSON.parse(res.stdout)).toMatchObject({ out: assessmentPath, mode: "full", org: "Riverbend Health" });

    const updated = JSON.parse(readFileSync(assessmentPath, "utf8")) as Record<string, unknown>;
    expect((updated.jewels as unknown[]).length).toBeGreaterThan(0);
    expect((updated.soc as Record<string, unknown>).customSocExtension).toBe("keep-me");
    expect(((updated.soc as Record<string, unknown>).workbook as Record<string, unknown>).fileName).toBe("soc.xlsx");
  });

  it("rejects missing targets, non-SOC-CMM files and newer-schema in-place updates", async () => {
    const root = dir();
    const xlsxPath = join(root, "soc.xlsx");
    const badPath = join(root, "not-soc.xlsx");
    const futurePath = join(root, "future.crownguard.json");
    writeFileSync(xlsxPath, makeWorkbook());
    writeFileSync(badPath, buildXlsx([{ name: "Sheet1", rows: [["hello"]] }]));
    const future = JSON.parse(toSaveFile(fixtureAssessment(catalogue, ["microsoft"]), { contentHash })) as Record<string, unknown>;
    future.schemaVersion = 999;
    writeFileSync(futurePath, JSON.stringify(future));

    expect((await capture(["soc", "import", xlsxPath])).code).toBe(EXIT.INVALID);
    const bad = await capture(["soc", "import", badPath, "--out", join(root, "bad.json")]);
    expect(bad.code).toBe(EXIT.INVALID);
    expect(bad.stderr).toMatch(/Results - OVR/);

    const newer = await capture(["soc", "import", xlsxPath, "--into", futurePath]);
    expect(newer.code).toBe(EXIT.INVALID);
    expect(newer.stderr).toMatch(/newer than this build/);
  });
});

describe("cg migrate", () => {
  it("writes migrated JSON to --out without touching the input", async () => {
    const root = dir();
    const input = join(root, "old.json");
    const output = join(root, "new.json");
    // schema 1 shape: version marker only
    const legacy = {
      version: 1,
      org: { name: "Legacy Co", sector: "", size: "", jurisdiction: "Australia", regulations: [] },
      platforms: ["microsoft"],
      modules: {},
      licence: {},
      jewels: [],
      answers: {},
      notes: {},
      branding: { primary: "#1f3a5f", accent: "#d97706", marking: "OFFICIAL: Sensitive", preparedBy: "", preparedFor: "" },
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    };
    writeFileSync(input, JSON.stringify(legacy));
    const before = readFileSync(input, "utf8");
    const r = await capture(["migrate", input, "--out", output]);
    expect(r.code).toBe(EXIT.OK);
    expect(readFileSync(input, "utf8")).toBe(before);
    const migrated = JSON.parse(readFileSync(output, "utf8"));
    expect(migrated.schemaVersion).toBeGreaterThanOrEqual(2);
    expect(migrated.version).toBeUndefined();
  });

  it("refuses a newer schema", async () => {
    const root = dir();
    const input = join(root, "future.json");
    const a = fixtureAssessment(catalogue, ["microsoft"]);
    // toSaveFile always stamps the current schemaVersion; write the raw object instead.
    writeFileSync(input, JSON.stringify({ ...a, schemaVersion: 99_999 }, null, 2));
    const r = await capture(["migrate", input, "--out", join(root, "out.json")]);
    expect(r.code).toBe(EXIT.INVALID);
    expect(r.stderr).toMatch(/schema 99999/);
  });
});

describe("cg validate", () => {
  it("accepts a valid file", async () => {
    const path = join(dir(), "ok.json");
    writeAssessment(path);
    const r = await capture(["validate", path]);
    expect(r.code).toBe(EXIT.OK);
    expect(JSON.parse(r.stdout).ok).toBe(true);
  });

  it("exits 1 and lists every issue path", async () => {
    const path = join(dir(), "bad.json");
    writeFileSync(
      path,
      JSON.stringify({
        schemaVersion: 4,
        org: { name: 123, sector: "", size: "", jurisdiction: "Australia", regulations: [] },
        platforms: "microsoft",
        modules: {},
        licence: {},
        jewels: [],
        answers: { "MS-ID-001": "maybe" },
        notes: {},
        branding: { primary: "#1f3a5f", accent: "#d97706", marking: "OFFICIAL: Sensitive", preparedBy: "", preparedFor: "" },
        createdAt: "nope",
        updatedAt: "nope",
      }),
    );
    const r = await capture(["validate", path]);
    expect(r.code).toBe(EXIT.INVALID);
    const body = JSON.parse(r.stdout);
    expect(body.ok).toBe(false);
    expect(body.issues.length).toBeGreaterThan(1);
    for (const issue of body.issues as string[]) {
      expect(issue).toMatch(/:/);
      expect(r.stderr).toContain(issue);
    }
    expect(body.issues.some((i: string) => i.startsWith("org.name") || i.startsWith("platforms") || i.startsWith("answers"))).toBe(true);
  });

  it("refuses passphrase-encrypted assessments with a clear message across commands", async () => {
    const encrypted = join(process.cwd(), "e2e/fixtures/encrypted-file-v1.json");
    const root = dir();

    const validated = await capture(["validate", encrypted]);
    expect(validated.code).toBe(EXIT.INVALID);
    expect(validated.stderr).toMatch(/encrypted with a passphrase/);
    expect(JSON.parse(validated.stdout).issues[0]).toMatch(/encrypted with a passphrase/);

    const scored = await capture(["score", encrypted]);
    expect(scored.code).toBe(EXIT.INVALID);
    expect(scored.stderr).toMatch(/encrypted with a passphrase/);

    const migrated = await capture(["migrate", encrypted, "--out", join(root, "out.json")]);
    expect(migrated.code).toBe(EXIT.INVALID);
    expect(migrated.stderr).toMatch(/encrypted with a passphrase/);

    const exported = await capture(["risk-register", "export", encrypted, "--format", "csv", "--out", join(root, "risk.csv")]);
    expect(exported.code).toBe(EXIT.INVALID);
    expect(exported.stderr).toMatch(/encrypted with a passphrase/);

    // Future encryption envelope versions also produce the clear encrypted-file message.
    const futureEnc = join(root, "future-enc.json");
    writeFileSync(futureEnc, JSON.stringify({ crownguardEncrypted: 2, kdf: "Argon2id" }));
    const futureValidated = await capture(["validate", futureEnc]);
    expect(futureValidated.code).toBe(EXIT.INVALID);
    expect(futureValidated.stderr).toMatch(/encrypted with a passphrase/);
    expect((await capture(["score", futureEnc])).stderr).toMatch(/encrypted with a passphrase/);
  }, 15_000);

  it("emits JSON errors for malformed/missing files and warns when validating a newer-schema file", async () => {
    const root = dir();
    const missing = await capture(["validate", join(root, "missing.json")]);
    expect(missing.code).toBe(EXIT.INVALID);
    expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, issues: [expect.stringMatching(/cannot read/)] });

    const broken = join(root, "broken.json");
    writeFileSync(broken, "{not-json");
    const bad = await capture(["validate", broken]);
    expect(bad.code).toBe(EXIT.INVALID);
    expect(JSON.parse(bad.stdout).ok).toBe(false);

    const future = join(root, "future.json");
    writeFileSync(future, JSON.stringify({ ...fixtureAssessment(catalogue, ["microsoft"]), schemaVersion: 99 }));
    const ahead = await capture(["validate", future]);
    expect(ahead.code).toBe(EXIT.OK);
    expect(JSON.parse(ahead.stdout)).toEqual({ ok: true, schemaVersion: 99 });
    expect(ahead.stderr).toMatch(/newer than this build/);
  });

  it("rejects extra positional arguments, blank flag values and invalid output paths with EXIT.INVALID", async () => {
    const root = dir();
    const path = join(root, "a.crownguard.json");
    const out = join(root, "out.csv");
    const google = join(process.cwd(), "e2e/fixtures/consent-google-oauth.csv");
    writeAssessment(path);

    for (const argv of [
      ["score", path, "extra"],
      ["diff", path, path, "extra"],
      ["validate", path, "extra"],
      ["migrate", path, "extra"],
      ["import", path, path, "extra"],
      ["soc", "export", path, "--format", "csv", "--out", out, "extra"],
      ["risk-register", "export", path, "--format", "csv", "--out", out, "extra"],
      ["ai-register", "export", path, "--format", "csv", "--out", out, "extra"],
      ["catalogue", "--platform", ""],
      ["catalogue", "--out", "   "],
      ["new", "--org", "Acme", "--platforms", "aws", "--out", "   "],
      ["diff", path, path, "--out", ""],
      ["migrate", path, "--out", ""],
      ["ai-register", "import-consent", google, "--out", ""],
    ]) {
      expect((await capture(argv)).code, argv.join(" ")).toBe(EXIT.INVALID);
    }

    const dirOut = await capture(["new", "--org", "Acme", "--platforms", "aws", "--out", root]);
    expect(dirOut.code).toBe(EXIT.INVALID);
    expect(dirOut.stderr).toMatch(/directory/);
    expect(dirOut.stderr).not.toMatch(/pass --force/);

    const dirForced = await capture(["new", "--org", "Acme", "--platforms", "aws", "--out", root, "--force"]);
    expect(dirForced.code).toBe(EXIT.INVALID);

    const missingParent = await capture(["new", "--org", "Acme", "--platforms", "aws", "--out", join(root, "missing-dir", "out.json")]);
    expect(missingParent.code).toBe(EXIT.INVALID);
  });
});

