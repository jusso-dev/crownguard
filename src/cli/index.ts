/**
 * Headless crownguard CLI: `pnpm cg <command>`.
 *
 * JSON on stdout, human messages on stderr.
 * Exit codes: 0 ok, 1 invalid input, 2 content error, 3 unexpected.
 */
import { randomUUID } from "node:crypto";
import { assertImportBytes, ImportLimitError } from "../imports/limits";
import { readAssessmentFile, readScanFile, readXlsxFile, writeFileAtomically, writeTextAtomically } from "./readScanFile";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadCatalogueFromDisk } from "../content/disk";
import { answerableQuestionIds } from "../content/schema";
import { aboutRows, registerTable, toCsv } from "../engine/aiExport";
import { activeQuestions } from "../engine/risk";
import { diffAssessments, formatDiffMarkdown, formatDiffText } from "../engine/diff";
import { hasEncryptedMarker, isEncryptedEnvelope } from "../format/crypto";
import { emptyAssessment } from "../format/empty";
import { detectSchemaVersion, migrate } from "../format/migrations";
import { parseAssessment } from "../format/parse";
import { toSaveFile } from "../format/saveFile";
import { isSocGroupFile, parseSocGroupFile, socGroupLimits, type SocGroupInput } from "../format/socGroup";
import { andList } from "../format/vocab";
import { assessmentSchema, formatIssues, SCHEMA_VERSION, type Assessment } from "../format/schema";
import { applyScan } from "../imports/apply";
import { applySocWorkbook } from "../imports/applySoc";
import { groupApps, importedUseCase, readConsentExport } from "../imports/consent";
import { importSocCmmWorkbook } from "../imports/socCmm";
import { fileLabel, socEntryOf, socSetFile, uniqueLabel } from "../imports/socEntry";
import { detectImporter, readScan, resolveImporter, toolChoices } from "../imports";
import { scanLeftovers } from "../imports/aggregate";
import { buildReport } from "../report/model";
import { buildAiRegisterHtml, buildReportHtml, buildSocGroupHtml, buildSocHtml } from "../report/html";
import { renderPdfToBytes, renderPdfToFile } from "../report/nodePdf";
import { documentFor, socGroupDocument } from "../report/render";
import { buildRiskRegisterXlsx, riskRegisterCsv } from "../report/riskWorkbook";
import { buildSocDocx } from "../report/socDocx";
import { buildSocGroupDocx } from "../report/socGroupDocx";
import { buildSocXlsx, socAspectsCsv } from "../report/socWorkbook";
import { socAspectsTable } from "../engine/socExport";
import { buildXlsx } from "../lib/xlsx";
import { badOutput } from "./outputPath";
import { catalogueView, scoreSummary, scoreText } from "./views";

export const EXIT = { OK: 0, INVALID: 1, CONTENT: 2, UNEXPECTED: 3 } as const;

const err = (...args: unknown[]) => console.error(...args);
const out = (value: unknown) => {
  console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
};

const helpTop = `crownguard headless CLI: local files only, no network.

Usage:
  pnpm cg <command> [options]

Commands:
  catalogue [--platform aws|microsoft|google] [--out file.json]
  new --org "Name" --platforms microsoft,aws [--out a.crownguard.json] [--force]
  import <assessment> <scan-file> [--tool ${toolChoices.join("|")}] [--overwrite] [--licence]
  score <assessment> [--format json|text]
  diff <before.json> <after.json> [--format json|text|markdown] [--out file] [--force]
  render <assessment> <out.pdf|out.html> [--kind full|ai-register|soc]
  risk-register export <assessment> --format csv|xlsx --out file
  ai-register export <assessment> --format csv|xlsx --out file
  ai-register import-consent <file> [file2] [--into <assessment> | --out <file>] [--org "Name"] [--include known|high-reach|all] [--force]
  soc import <workbook.xlsx> (--into <assessment> | --out <file>) [--org "Name"] [--force]
  soc export <assessment> --format docx|csv|xlsx --out file
  soc combine <file> [file...] --out report.pdf|report.docx|report.html|set.json [--view teams|time] [--org "Name"] [--force]
  migrate <assessment> [--out file]
  validate <assessment>

Exit codes: 0 ok, 1 invalid input, 2 content error, 3 unexpected.
JSON on stdout; human messages on stderr. See docs/cli.md.
`;

const helpFor: Record<string, string> = {
  catalogue: `cg catalogue [--platform aws|microsoft|google] [--out file.json]
  Dump questions, asset types, licence tiers and domains as JSON.`,
  new: `cg new --org "Name" --platforms microsoft,aws [--out a.crownguard.json] [--force]
  Write an empty assessment that parseAssessment accepts. Refuses to replace an existing file without --force.`,
  import: `cg import <assessment> <scan-file> [--tool ${toolChoices.join("|")}] [--overwrite] [--licence]
  Pre-fill answers from a local scan file. Writes the assessment back in place, so a file saved by a newer
  build (higher schemaVersion) is refused rather than rewritten as this build's schema.`,
  score: `cg score <assessment> [--format json|text]
  Posture, risks, domains, Essential Eight, roadmap, plus SOC/IDCF/AI when present.
  JSON is the default.`,
  diff: `cg diff <before.json> <after.json> [--format json|text|markdown] [--out file] [--force]
  Compare an earlier baseline assessment with a later one: posture delta, crown-jewel risk changes,
  closed gaps, regressions, Essential Eight shifts, and SOC / AI register deltas. JSON is the default.
  Pass --out to write the output to a file (needs --force to overwrite an existing file).`,
  render: `cg render <assessment> <out.pdf|out.html> [--kind full|ai-register|soc]
  Render a PDF, or with an .html file name an accessible web page. Without --kind, a file made for SOC maturity or the
  AI register alone renders that report, and any other file the full one.
  Branding comes from the assessment file only.`,
  "risk-register": `cg risk-register export <assessment> --format csv|xlsx --out file
  Export the crown-jewel risk register (CSV) or full risk register and roadmap workbook (XLSX).`,
  "ai-register": `cg ai-register export <assessment> --format csv|xlsx --out file
  Export the AI use-case register.

cg ai-register import-consent <file> [file2] [--into <assessment> | --out <file>] [--org "Name"] [--include known|high-reach|all] [--force]
  Classify a Microsoft Graph JSON consent export (1 or 2 files) or Google Workspace OAuth log CSV offline.
  Without --into or --out, prints the classified inventory as JSON (user identities are counted and dropped).
  With --into or --out, adds matched apps (--include known by default) as third-party AI connectors.
  An --out path pointing to the same file as --into is updated in place; other existing --out files need --force.`,
  soc: `cg soc import <workbook.xlsx> (--into <assessment> | --out <file>) [--org "Name"] [--force]
  Import an official SOC-CMM Excel workbook (.xlsx) into a standalone SOC assessment (--out) or an existing
  assessment (--into, updated in place unless a different --out is given; an --out path naming the same file as
  --into is updated in place). Refuses to rewrite a newer-schema file or replace another existing --out file
  without --force.

cg soc export <assessment> --format docx|csv|xlsx --out file
  Export the executive SOC maturity Word (.docx) report, aspect profile CSV or multi-sheet XLSX workbook.

cg soc combine <file> [file...] --out report.pdf|report.docx|report.html|set.json [--view teams|time] [--org "Name"] [--force]
  Put two or more SOC-CMM assessments in one executive report. Each file is an official workbook (.xlsx), an assessment
  with SOC answers, or one saved report set, which brings its own names, dates, context and view. Write a set (.json)
  to add context in the web app, or to edit it by hand, then combine that. --view time needs a date for every one.`,
  migrate: `cg migrate <assessment> [--out file]
  Write migrated JSON to stdout (or --out). Never overwrites the input without --out.`,
  validate: `cg validate <assessment>
  List every Zod issue and path. Exit 1 on failure.`,
};

/** What went wrong reading a file, without Node's error codes or a quote from the file. */
function readProblem(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return "there's no file there";
  if (code === "EISDIR") return "it's a folder";
  return e instanceof SyntaxError ? "it isn't a saved assessment (not JSON)" : (e as Error).message;
}

/** The scanner that wrote this JSON, when someone passes a scan where a saved assessment belongs. */
function scannerOf(raw: unknown): string | undefined {
  try {
    return detectImporter(JSON.stringify(raw))?.label;
  } catch {
    return undefined;
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readAssessmentFile(path));
  } catch (e) {
    throw Object.assign(new Error(`cannot read ${path}: ${readProblem(e)}`), { code: EXIT.INVALID });
  }
}

const ENCRYPTED_MSG =
  "assessment is encrypted with a passphrase; open it in the web or desktop app and save an unencrypted copy before using the CLI";

const PATH_ERRNOS = new Set(["ENOENT", "ENOTDIR", "EISDIR", "ENAMETOOLONG"]);

/** `writesBack`: the command saves the file in place, which would rewrite a newer file as this build's schema. */
function loadAssessment(path: string, questionIds?: ReadonlySet<string>, { writesBack = false } = {}): Assessment {
  const raw = readJson(path);
  if (isEncryptedEnvelope(raw) || hasEncryptedMarker(raw)) throw Object.assign(new Error(ENCRYPTED_MSG), { code: EXIT.INVALID });
  const result = parseAssessment(raw, { questionIds });
  if (result.kind === "error") {
    const scanner = detectSchemaVersion(raw) === undefined ? scannerOf(raw) : undefined;
    if (scanner)
      throw Object.assign(new Error(`${path} is a ${scanner} scan, not a saved assessment. To use it: cg import <assessment> ${path}`), { code: EXIT.INVALID });
    for (const i of result.issues) err(i);
    throw Object.assign(new Error(result.message), { code: EXIT.INVALID, issues: result.issues });
  }
  if (result.kind === "newer") {
    for (const n of result.notices) err(`${n.kind}: ${n.text}`);
    if (!result.assessment) {
      for (const i of result.issues) err(i);
      throw Object.assign(new Error(`assessment is schema ${result.schemaVersion}; this build cannot read it`), {
        code: EXIT.INVALID,
        issues: result.issues,
      });
    }
    if (writesBack)
      throw Object.assign(
        new Error(`assessment is schema ${result.schemaVersion}, newer than this build (schema ${SCHEMA_VERSION}); refusing to rewrite it. Use a newer crownguard build.`),
        { code: EXIT.INVALID },
      );
    err(`warn: file is schema ${result.schemaVersion} (newer than this build); using a best-effort parse`);
    return result.assessment;
  }
  for (const n of result.notices) err(`${n.kind}: ${n.text}`);
  return result.assessment;
}

let loadedCatalogue: ReturnType<typeof loadCatalogueFromDisk> | undefined;

/** The question catalogue. Parsing and checking every content file is slow, so a process does it once. */
function catalogueOrThrow() {
  const loaded = (loadedCatalogue ??= loadCatalogueFromDisk());
  if (loaded.errors.length) {
    for (const e of loaded.errors) err(e);
    throw Object.assign(new Error(`content has ${loaded.errors.length} error(s)`), { code: EXIT.CONTENT });
  }
  return loaded;
}

function hasHelp(argv: string[]) {
  return argv.includes("--help") || argv.includes("-h");
}

const commands: Record<string, ((argv: string[]) => number | Promise<number>) | undefined> = {
  catalogue: (argv) => cmdCatalogue(argv),
  new: (argv) => cmdNew(argv),
  import: (argv) => cmdImport(argv),
  score: (argv) => cmdScore(argv),
  diff: (argv) => cmdDiff(argv),
  render: (argv) => cmdRender(argv),
  migrate: (argv) => cmdMigrate(argv),
  validate: (argv) => cmdValidate(argv),
};

export async function run(argv: string[]): Promise<number> {
  try {
    if (!argv.length || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
      err(helpTop);
      return EXIT.OK;
    }

    const command = argv[0];
    const rest = argv.slice(1);

    if (command === "risk-register") {
      if (!rest.length || hasHelp(rest)) {
        err(helpFor["risk-register"]);
        return EXIT.OK;
      }
      if (rest[0] !== "export") {
        err(`unknown risk-register subcommand '${rest[0]}'`);
        err(helpFor["risk-register"]);
        return EXIT.INVALID;
      }
      return cmdRiskRegisterExport(rest.slice(1));
    }

    if (command === "ai-register") {
      if (!rest.length || hasHelp(rest)) {
        err(helpFor["ai-register"]);
        return EXIT.OK;
      }
      if (rest[0] === "export") return cmdAiRegisterExport(rest.slice(1));
      if (rest[0] === "import-consent") return cmdAiRegisterImportConsent(rest.slice(1));
      err(`unknown ai-register subcommand '${rest[0]}'`);
      err(helpFor["ai-register"]);
      return EXIT.INVALID;
    }

    if (command === "soc") {
      if (!rest.length || hasHelp(rest)) {
        err(helpFor.soc);
        return EXIT.OK;
      }
      if (rest[0] === "import") return await cmdSocImport(rest.slice(1));
      if (rest[0] === "export") return cmdSocExport(rest.slice(1));
      if (rest[0] === "combine") return await cmdSocCombine(rest.slice(1));
      err(`unknown soc subcommand '${rest[0]}'`);
      err(helpFor.soc);
      return EXIT.INVALID;
    }

    const handler = commands[command];
    if (!handler) {
      err(`unknown command '${command}'`);
      err(helpTop);
      return EXIT.INVALID;
    }
    if (hasHelp(rest)) {
      err(helpFor[command]);
      return EXIT.OK;
    }
    // catalogue and new run on flags alone; the others need a file, so running them bare shows how to use them.
    if (rest.length === 0 && command !== "catalogue" && command !== "new") {
      err(helpFor[command]);
      return EXIT.INVALID;
    }
    return await handler(rest);
  } catch (e) {
    const raw = typeof e === "object" && e && "code" in e ? (e as { code: unknown }).code : undefined;
    // node:util parseArgs rejects unknown or malformed options with ERR_PARSE_ARGS_* codes: that's bad input.
    const code =
      e instanceof ImportLimitError
        ? EXIT.INVALID
        : typeof raw === "number"
          ? raw
          : typeof raw === "string" && (raw.startsWith("ERR_PARSE_ARGS_") || PATH_ERRNOS.has(raw))
            ? EXIT.INVALID
            : EXIT.UNEXPECTED;
    err((e as Error).message ?? String(e));
    return code === EXIT.INVALID || code === EXIT.CONTENT ? code : EXIT.UNEXPECTED;
  }
}

function cmdCatalogue(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      platform: { type: "string" },
      out: { type: "string" },
    },
    allowPositionals: false,
  });
  const { catalogue } = catalogueOrThrow();
  if (values.platform !== undefined && !catalogue.platforms.has(values.platform)) {
    err(`unknown platform '${values.platform}' (want aws|microsoft|google)`);
    return EXIT.INVALID;
  }
  if (values.out !== undefined && !values.out.trim()) {
    err("invalid --out path");
    return EXIT.INVALID;
  }
  const view = catalogueView(catalogue, values.platform);
  const json = JSON.stringify(view, null, 2);
  if (values.out !== undefined) {
    writeTextAtomically(values.out, json, true);
    err(`Wrote ${view.reduce((n, p) => n + p.questions.length, 0)} questions to ${values.out}`);
  } else out(view);
  return EXIT.OK;
}

function cmdNew(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      org: { type: "string" },
      platforms: { type: "string" },
      out: { type: "string", default: "assessment.crownguard.json" },
      force: { type: "boolean", default: false },
    },
    allowPositionals: false,
  });
  if (!values.org?.trim()) {
    err("missing --org");
    err(helpFor.new);
    return EXIT.INVALID;
  }
  if (!values.platforms?.trim()) {
    err("missing --platforms (comma-separated: aws,microsoft,google)");
    return EXIT.INVALID;
  }
  if (!values.out?.trim()) {
    err("invalid --out path");
    return EXIT.INVALID;
  }
  const { catalogue, contentHash } = catalogueOrThrow();
  const platforms = [...new Set(values.platforms.split(",").map((s) => s.trim()).filter(Boolean))];
  if (!platforms.length) {
    err("missing --platforms (comma-separated: aws,microsoft,google)");
    return EXIT.INVALID;
  }
  for (const p of platforms) {
    if (!catalogue.platforms.has(p)) {
      err(`unknown platform '${p}' (want aws, microsoft or google; Azure is part of microsoft)`);
      return EXIT.INVALID;
    }
  }
  const a = emptyAssessment();
  a.org = { ...a.org, name: values.org.trim() };
  a.platforms = platforms;
  const checked = assessmentSchema.safeParse(a);
  if (!checked.success) {
    err(`invalid assessment: ${formatIssues(checked.error.issues).join("; ")}`);
    return EXIT.INVALID;
  }
  const path = values.out!;
  try {
    writeTextAtomically(path, toSaveFile(a, { contentHash }), Boolean(values.force));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    err(`${path} already exists; pass --force to replace it`);
    return EXIT.INVALID;
  }
  err(`Wrote ${path}`);
  out({ out: path, schemaVersion: a.schemaVersion, org: a.org.name, platforms });
  return EXIT.OK;
}

function cmdImport(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      tool: { type: "string", default: "auto" },
      overwrite: { type: "boolean", default: false },
      licence: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const [assessmentPath, scanPath] = positionals;
  if (positionals.length !== 2 || !assessmentPath || !scanPath) {
    err(`usage: cg import <assessment> <scan-file> [--tool ${toolChoices.join("|")}] [--overwrite] [--licence]`);
    return EXIT.INVALID;
  }
  const tool = values.tool ?? "auto";
  if (!toolChoices.includes(tool)) {
    err(`unknown --tool '${tool}'`);
    return EXIT.INVALID;
  }
  const { catalogue, contentHash } = catalogueOrThrow();
  const assessment = loadAssessment(assessmentPath, new Set(answerableQuestionIds(catalogue)), { writesBack: true });
  let text: string;
  try {
    text = readScanFile(scanPath);
  } catch (e) {
    err(`cannot read ${scanPath}: ${readProblem(e)}`);
    return EXIT.INVALID;
  }
  let importer: ReturnType<typeof resolveImporter>;
  let scan: ReturnType<typeof readScan>;
  try {
    importer = resolveImporter(tool, text, assessment);
    scan = readScan(catalogue, importer, text, assessment);
  } catch (e) {
    err((e as Error).message ?? String(e));
    return EXIT.INVALID;
  }
  const { assessment: next, applied } = applyScan(assessment, scan, {
    platform: importer.platform,
    overwrite: !!values.overwrite,
    licence: !!values.licence,
  });
  writeTextAtomically(assessmentPath, toSaveFile(next, { contentHash }), true);
  const decisive = scan.suggestions.filter((s) => s.evidence.suggested);
  const kept = decisive.length - applied;
  const active = new Set(activeQuestions(catalogue, next).map((q) => q.id));
  const waiting = decisive.filter((s) => !active.has(s.question) && next.answers[s.question] === s.evidence.suggested).length;
  err(`Imported ${applied} ${applied === 1 ? "answer" : "answers"} from ${scan.tool} (${scan.tenant}).`);
  if (kept) err(`${kept} ${kept === 1 ? "question was" : "questions were"} already answered and left alone. Pass --overwrite to use the scan's answers.`);
  if (waiting) err(`${waiting} ${waiting === 1 ? "answer isn't" : "answers aren't"} scored yet: ${waiting === 1 ? "it's" : "they're"} for crown jewels this assessment doesn't have. Add those in the web or desktop app.`);
  for (const line of scanLeftovers(scan, "The full list is in unmappedFailing")) err(line);
  out({
    tool: scan.tool,
    importer: importer.id,
    tenant: scan.tenant,
    mapped: scan.suggestions.length,
    applied,
    needReview: scan.suggestions.filter((s) => !s.evidence.suggested).map((s) => s.question),
    unmappedChecks: scan.unmapped,
    unmappedFailing: scan.unmappedFailing,
    licence: scan.licence ?? null,
    warnings: scan.warnings ?? [],
  });
  return EXIT.OK;
}

function cmdScore(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      format: { type: "string", default: "json" },
    },
    allowPositionals: true,
  });
  const [assessmentPath] = positionals;
  if (positionals.length !== 1 || !assessmentPath) {
    err("usage: cg score <assessment> [--format json|text]");
    return EXIT.INVALID;
  }
  const format = values.format ?? "json";
  if (format !== "json" && format !== "text") {
    err(`unknown --format '${format}'`);
    return EXIT.INVALID;
  }
  const { catalogue } = catalogueOrThrow();
  const assessment = loadAssessment(assessmentPath, new Set(answerableQuestionIds(catalogue)));
  const model = buildReport(catalogue, assessment);
  if (format === "text") out(scoreText(model));
  else out(scoreSummary(model));
  return EXIT.OK;
}

function cmdDiff(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      format: { type: "string", default: "json" },
      out: { type: "string" },
      force: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });
  const [beforePath, afterPath] = positionals;
  if (positionals.length !== 2 || !beforePath || !afterPath) {
    err("usage: cg diff <before.json> <after.json> [--format json|text|markdown] [--out file] [--force]");
    return EXIT.INVALID;
  }
  const format = values.format ?? "json";
  if (format !== "json" && format !== "text" && format !== "markdown") {
    err(`unknown --format '${format}'`);
    return EXIT.INVALID;
  }
  if (values.out !== undefined && !values.out.trim()) {
    err("invalid --out path");
    return EXIT.INVALID;
  }
  const refused = badOutput(values.out ?? "", [beforePath, afterPath]);
  if (refused) {
    err(refused);
    return EXIT.INVALID;
  }
  const { catalogue } = catalogueOrThrow();
  const ids = new Set(answerableQuestionIds(catalogue));
  const before = loadAssessment(beforePath, ids);
  const after = loadAssessment(afterPath, ids);
  const diff = diffAssessments(catalogue, before, after);
  const rendered =
    format === "text" ? formatDiffText(diff) : format === "markdown" ? formatDiffMarkdown(diff) : JSON.stringify(diff, null, 2);
  if (values.out) {
    try {
      writeTextAtomically(values.out, `${rendered}\n`, Boolean(values.force));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      err(`${values.out} already exists; pass --force to replace it`);
      return EXIT.INVALID;
    }
    err(`Wrote ${values.out}`);
    out({ out: values.out, format });
    return EXIT.OK;
  }
  out(format === "json" ? diff : rendered);
  return EXIT.OK;
}

async function cmdRender(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      kind: { type: "string" },
    },
    allowPositionals: true,
  });
  const [assessmentPath, outPath] = positionals;
  if (positionals.length !== 2 || !assessmentPath || !outPath?.trim()) {
    err("usage: cg render <assessment> <out.pdf|out.html> [--kind full|ai-register|soc]");
    return EXIT.INVALID;
  }
  if (values.kind !== undefined && values.kind !== "full" && values.kind !== "ai-register" && values.kind !== "soc") {
    err(`unknown --kind '${values.kind}'`);
    return EXIT.INVALID;
  }
  const refused = badOutput(outPath, [assessmentPath], [".pdf", ".html", ".htm"]);
  if (refused) {
    err(refused);
    if (/\.docx?$/i.test(outPath.trim())) err("For Word, use cg soc export --format docx (SOC maturity only).");
    return EXIT.INVALID;
  }
  const webPage = /\.html?$/i.test(outPath.trim());
  const { catalogue } = catalogueOrThrow();
  const assessment = loadAssessment(assessmentPath, new Set(answerableQuestionIds(catalogue)));
  const dest = resolve(outPath);
  // As in the app: a file made for SOC maturity or the AI register alone has nothing for the full report to say.
  const kind = values.kind ?? assessment.mode ?? "full";
  if (kind === "ai-register" && !assessment.aiRegister?.entries.length) {
    err("assessment has no AI register entries");
    return EXIT.INVALID;
  }
  if (kind === "soc" && !assessment.soc) {
    err("assessment has no SOC maturity answers");
    return EXIT.INVALID;
  }
  if (webPage) writeFileAtomically(dest, { full: buildReportHtml, "ai-register": buildAiRegisterHtml, soc: buildSocHtml }[kind](catalogue, assessment), true);
  else await renderPdfToFile(documentFor(catalogue, kind === "full" ? "report" : kind, assessment), dest);
  err(`Wrote ${dest}`);
  out({ out: dest, kind });
  return EXIT.OK;
}

function cmdRiskRegisterExport(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      format: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    err(helpFor["risk-register"]);
    return EXIT.OK;
  }
  const [assessmentPath] = positionals;
  if (positionals.length !== 1 || !assessmentPath || !values.format || !values.out?.trim()) {
    err("usage: cg risk-register export <assessment> --format csv|xlsx --out file");
    return EXIT.INVALID;
  }
  if (values.format !== "csv" && values.format !== "xlsx") {
    err(`unknown --format '${values.format}'`);
    return EXIT.INVALID;
  }
  const refused = badOutput(values.out, [assessmentPath], [`.${values.format}`]);
  if (refused) {
    err(refused);
    return EXIT.INVALID;
  }
  const { catalogue } = catalogueOrThrow();
  const assessment = loadAssessment(assessmentPath, new Set(answerableQuestionIds(catalogue)));
  const inScopeJewels = assessment.jewels.filter((j) => assessment.platforms.includes(j.platform));
  if (!inScopeJewels.length) {
    err("assessment has no crown jewels on its selected platforms");
    return EXIT.INVALID;
  }
  if (values.format === "csv") {
    writeFileAtomically(values.out, riskRegisterCsv(catalogue, assessment), true);
  } else {
    writeFileAtomically(values.out, buildRiskRegisterXlsx(catalogue, assessment), true);
  }
  err(`Wrote ${values.out}`);
  out({ out: values.out, format: values.format, rows: inScopeJewels.length });
  return EXIT.OK;
}

function cmdAiRegisterExport(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      format: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    err(helpFor["ai-register"]);
    return EXIT.OK;
  }
  const [assessmentPath] = positionals;
  if (positionals.length !== 1 || !assessmentPath || !values.format || !values.out?.trim()) {
    err("usage: cg ai-register export <assessment> --format csv|xlsx --out file");
    return EXIT.INVALID;
  }
  if (values.format !== "csv" && values.format !== "xlsx") {
    err(`unknown --format '${values.format}'`);
    return EXIT.INVALID;
  }
  const refused = badOutput(values.out, [assessmentPath], [`.${values.format}`]);
  if (refused) {
    err(refused);
    return EXIT.INVALID;
  }
  const { catalogue } = catalogueOrThrow();
  const assessment = loadAssessment(assessmentPath, new Set(answerableQuestionIds(catalogue)));
  if (!assessment.aiRegister?.entries.length) {
    err("assessment has no AI register entries");
    return EXIT.INVALID;
  }
  const table = registerTable(catalogue, assessment);
  if (values.format === "csv") {
    writeFileAtomically(values.out, toCsv(table), true);
  } else {
    const bytes = buildXlsx([
      {
        name: "Register",
        rows: [table.headers, ...table.rows],
        header: true,
        widths: table.headers.map((h) => (/Description|gaps|missing/i.test(h) ? 48 : 22)),
      },
      { name: "About", rows: aboutRows(catalogue, assessment), widths: [18, 110] },
    ]);
    writeFileAtomically(values.out, bytes, true);
  }
  err(`Wrote ${values.out}`);
  out({ out: values.out, format: values.format, rows: table.rows.length });
  return EXIT.OK;
}

function cmdAiRegisterImportConsent(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      into: { type: "string" },
      out: { type: "string" },
      org: { type: "string" },
      include: { type: "string", default: "known" },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    err(helpFor["ai-register"]);
    return EXIT.OK;
  }
  if (positionals.length < 1 || positionals.length > 2) {
    err('usage: cg ai-register import-consent <file> [file2] [--into <assessment> | --out <file>] [--org "Name"] [--include known|high-reach|all] [--force]');
    return EXIT.INVALID;
  }
  const include = values.include ?? "known";
  if (include !== "known" && include !== "high-reach" && include !== "all") {
    err(`unknown --include '${include}' (expected known, high-reach or all)`);
    return EXIT.INVALID;
  }
  if (values.into !== undefined && !values.into.trim()) {
    err("invalid --into path");
    return EXIT.INVALID;
  }
  if (values.out !== undefined && !values.out.trim()) {
    err("invalid --out path");
    return EXIT.INVALID;
  }
  const { catalogue, contentHash } = catalogueOrThrow();
  if (!catalogue.aiRegister) {
    err("this build's catalogue does not include the AI register module");
    return EXIT.CONTENT;
  }

  const texts: string[] = [];
  let combinedBytes = 0;
  for (const filePath of positionals) {
    try {
      const text = readScanFile(filePath);
      combinedBytes += Buffer.byteLength(text, "utf8");
      assertImportBytes(combinedBytes, "consent export selection");
      texts.push(text);
    } catch (e) {
      err(`cannot read ${filePath}: ${(e as Error).message}`);
      return EXIT.INVALID;
    }
  }

  let inventory;
  try {
    inventory = readConsentExport(texts, catalogue.aiRegister.knownApps, catalogue.aiRegister.scopes);
  } catch (e) {
    err(`cannot read consent export: ${(e as Error).message}`);
    return EXIT.INVALID;
  }
  for (const w of inventory.warnings) err(`warn: ${w}`);
  const groups = groupApps(inventory.apps);

  if (!values.into && !values.out) {
    err(`Classified ${inventory.apps.length} app(s) (${groups.known.length} known AI, ${groups.highReach.length} high-reach, ${groups.other.length} other) from ${inventory.label}`);
    out({
      source: inventory.source,
      label: inventory.label,
      grants: inventory.grants,
      users: inventory.users,
      warnings: inventory.warnings,
      summary: { known: groups.known.length, highReach: groups.highReach.length, other: groups.other.length },
      groups,
    });
    return EXIT.OK;
  }

  const kind = catalogue.aiRegister.model.kinds.find((k) => k.id === "ai-connector");
  if (!kind) {
    err("AI register catalogue is missing the ai-connector kind");
    return EXIT.CONTENT;
  }
  const selected =
    include === "all"
      ? [...groups.known, ...groups.highReach, ...groups.other]
      : include === "high-reach"
        ? [...groups.known, ...groups.highReach]
        : groups.known;

  const target = values.out ?? values.into!;
  const inPlace = Boolean(values.into && (!values.out || resolve(values.out) === resolve(values.into)));
  const base = values.into
    ? loadAssessment(values.into, new Set(answerableQuestionIds(catalogue)), { writesBack: true })
    : {
        ...emptyAssessment(),
        mode: "ai-register" as const,
        ...(values.org?.trim() ? { org: { ...emptyAssessment().org, name: values.org.trim().slice(0, 200) } } : {}),
      };
  const existingEntries = base.aiRegister?.entries ?? [];
  const existingNames = new Set(existingEntries.filter((e) => e.foundBy).map((e) => e.name.trim().toLowerCase()));

  const additions = [];
  let skipped = 0;
  for (const app of selected) {
    const entry = importedUseCase(kind, randomUUID(), app, inventory.source);
    const key = entry.name.trim().toLowerCase();
    if (existingNames.has(key)) {
      skipped++;
      continue;
    }
    existingNames.add(key);
    additions.push(entry);
  }

  const entries = [...existingEntries, ...additions];
  if (entries.length > 200) {
    err(`importing ${additions.length} app(s) would bring the AI register to ${entries.length} entries (limit is 200)`);
    return EXIT.INVALID;
  }

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const next: Assessment = {
    ...base,
    ...(values.org?.trim() && values.into ? { org: { ...base.org, name: values.org.trim().slice(0, 200) } } : {}),
    aiRegister: {
      ...(base.aiRegister ?? { createdAt: today }),
      entries,
    },
    updatedAt: now.toISOString(),
  };
  const checked = assessmentSchema.safeParse(next);
  if (!checked.success) {
    err(`invalid assessment: ${formatIssues(checked.error.issues).join("; ")}`);
    return EXIT.INVALID;
  }

  try {
    writeTextAtomically(target, toSaveFile(next, { contentHash, now }), inPlace || Boolean(values.force));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    err(`${target} already exists; pass --force to replace it`);
    return EXIT.INVALID;
  }
  err(`Added ${additions.length} app(s) (${skipped} duplicate skipped) from ${inventory.label} into ${target}`);
  out({
    out: target,
    mode: next.mode ?? "full",
    source: inventory.source,
    grants: inventory.grants,
    users: inventory.users,
    include,
    added: additions.length,
    skipped,
    totalEntries: entries.length,
    warnings: inventory.warnings,
  });
  return EXIT.OK;
}

async function cmdSocImport(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      into: { type: "string" },
      out: { type: "string" },
      org: { type: "string" },
      force: { type: "boolean", default: false },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    err(helpFor.soc);
    return EXIT.OK;
  }
  const [workbookPath] = positionals;
  if (positionals.length !== 1 || !workbookPath || (!values.into && !values.out)) {
    err('usage: cg soc import <workbook.xlsx> (--into <assessment> | --out <file>) [--org "Name"] [--force]');
    return EXIT.INVALID;
  }
  if (values.into !== undefined && !values.into.trim()) {
    err("invalid --into path");
    return EXIT.INVALID;
  }
  if (values.out !== undefined && !values.out.trim()) {
    err("invalid --out path");
    return EXIT.INVALID;
  }
  const { catalogue, contentHash } = catalogueOrThrow();
  if (!catalogue.soc) {
    err("this build's catalogue does not include the SOC maturity module");
    return EXIT.CONTENT;
  }

  let bytes: Uint8Array;
  try {
    bytes = readXlsxFile(workbookPath);
  } catch (e) {
    err(`cannot read ${workbookPath}: ${(e as Error).message}`);
    return EXIT.INVALID;
  }

  let imported;
  try {
    imported = await importSocCmmWorkbook(bytes, basename(workbookPath), catalogue.soc);
  } catch (e) {
    err(`cannot import SOC-CMM workbook: ${(e as Error).message}`);
    return EXIT.INVALID;
  }

  const target = values.out ?? values.into!;
  const inPlace = Boolean(values.into && (!values.out || resolve(values.out) === resolve(values.into)));
  const base = values.into
    ? loadAssessment(values.into, new Set(answerableQuestionIds(catalogue)), { writesBack: true })
    : { ...emptyAssessment(), mode: "soc" as const };
  const now = new Date();
  const next: Assessment = {
    ...applySocWorkbook(base, imported, { orgName: values.org }),
    updatedAt: now.toISOString(),
  };
  const checked = assessmentSchema.safeParse(next);
  if (!checked.success) {
    err(`invalid assessment: ${formatIssues(checked.error.issues).join("; ")}`);
    return EXIT.INVALID;
  }

  try {
    writeTextAtomically(target, toSaveFile(next, { contentHash, now }), inPlace || Boolean(values.force));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    err(`${target} already exists; pass --force to replace it`);
    return EXIT.INVALID;
  }
  if (imported.allZero) {
    err("warn: all in-scope scores in this workbook are 0; if edited outside Excel, open and save it in Excel first so cached formula values are written");
  }
  err(`Imported ${imported.inScopeCount} in-scope aspects from ${imported.workbook.fileName} into ${target}`);
  out({
    out: target,
    mode: next.mode ?? "full",
    org: next.org.name,
    fileName: imported.workbook.fileName,
    ...(imported.workbook.version ? { version: imported.workbook.version } : {}),
    aspects: imported.aspectCount,
    inScope: imported.inScopeCount,
    comments: imported.commentCount,
    allZero: imported.allZero,
  });
  return EXIT.OK;
}

/** Several SOC-CMM assessments, or a saved set of them, in one report. */
async function cmdSocCombine(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { out: { type: "string" }, view: { type: "string" }, org: { type: "string" }, force: { type: "boolean", default: false } },
    allowPositionals: true,
  });
  const refuse = (message: string) => {
    err(message);
    return EXIT.INVALID;
  };
  if (!positionals.length || !values.out?.trim()) return refuse('usage: cg soc combine <file> [file...] --out report.pdf|report.docx|report.html|set.json [--view teams|time] [--org "Name"] [--force]');
  if (values.view !== undefined && values.view !== "teams" && values.view !== "time") return refuse(`unknown --view '${values.view}' (want teams or time)`);
  if ((values.org?.trim().length ?? 0) > socGroupLimits.org) return refuse(`--org can be up to ${socGroupLimits.org} characters`);
  const dest = values.out;
  const kind = /\.(pdf|docx|html|json)$/i.exec(dest.trim())?.[1].toLowerCase();
  if (!kind) return refuse("--out needs a name ending in .pdf, .docx, .html or .json");
  const bad = badOutput(dest, positionals, [`.${kind}`]);
  if (bad) return refuse(bad);
  const { catalogue } = catalogueOrThrow();
  if (!catalogue.soc) {
    err("this build's catalogue does not include the SOC maturity module");
    return EXIT.CONTENT;
  }

  let input: SocGroupInput = { org: "", branding: emptyAssessment().branding, view: "teams", about: "", entries: [] };
  for (const path of positionals) {
    let from: Assessment;
    if (/\.xlsx$/i.test(path)) {
      try {
        const imported = await importSocCmmWorkbook(readXlsxFile(path), basename(path), catalogue.soc);
        if (imported.allZero) err(`warn: every score in ${path} reads 0. If it was saved outside Excel, open it in Excel and save it first.`);
        from = applySocWorkbook(emptyAssessment(), imported);
        from.org.name = "";
      } catch (e) {
        return refuse(`cannot read ${path}: ${readProblem(e)}`);
      }
    } else {
      const raw = readJson(path);
      if (isSocGroupFile(raw)) {
        if (positionals.length > 1) return refuse(`${path} is a saved report set. Combine it on its own; add more assessments to it in the web app.`);
        try {
          input = parseSocGroupFile(raw);
        } catch (e) {
          return refuse(`cannot read ${path}: ${(e as Error).message}`);
        }
        break;
      }
      from = loadAssessment(path, new Set(answerableQuestionIds(catalogue)));
    }
    const entry = socEntryOf(from, fileLabel(basename(path)));
    if (!entry) return refuse(`${path} has no SOC maturity answers`);
    if (input.entries.length >= socGroupLimits.entries) return refuse(`a report can hold up to ${socGroupLimits.entries} assessments`);
    if (!input.entries.length) input = { ...input, org: from.org.name, branding: { ...from.branding, ...(entry.soc.workbook ? { preparedBy: "" } : {}) } };
    input.entries.push({ ...entry, label: uniqueLabel(entry, input.entries.map((e) => e.label)) });
  }
  input = { ...input, ...(values.view ? { view: values.view } : {}), ...(values.org?.trim() ? { org: values.org.trim() } : {}) };

  if (kind !== "json") {
    if (input.entries.length < 2) return refuse("a combined report needs at least two assessments");
    const undated = input.entries.filter((e) => !e.date).map((e) => e.label);
    if (input.view === "time" && undated.length) return refuse(`--view time needs a date for ${andList(undated)}. Write a set with --out set.json, add the dates, then combine that.`);
  }
  const now = new Date();
  const contents =
    kind === "json" ? socSetFile(input, now) : kind === "docx" ? buildSocGroupDocx(catalogue, input, now) : kind === "html" ? buildSocGroupHtml(catalogue, input, now) : await renderPdfToBytes(socGroupDocument(catalogue, input, now));
  try {
    // A set can hold someone's written context, so replacing one is always deliberate. Reports can be made again.
    writeFileAtomically(dest, contents, kind !== "json" || Boolean(values.force));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    return refuse(`${dest} already exists; pass --force to replace it`);
  }
  err(`Wrote ${dest}`);
  out({ out: dest, view: input.view, assessments: input.entries.map((e) => ({ label: e.label, date: e.date ?? null })) });
  return EXIT.OK;
}

function cmdSocExport(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      format: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    err(helpFor.soc);
    return EXIT.OK;
  }
  const [assessmentPath] = positionals;
  if (positionals.length !== 1 || !assessmentPath || !values.format || !values.out?.trim()) {
    err("usage: cg soc export <assessment> --format docx|csv|xlsx --out file");
    return EXIT.INVALID;
  }
  if (values.format !== "docx" && values.format !== "csv" && values.format !== "xlsx") {
    err(`unknown --format '${values.format}'`);
    return EXIT.INVALID;
  }
  const refused = badOutput(values.out, [assessmentPath], [`.${values.format}`]);
  if (refused) {
    err(refused);
    return EXIT.INVALID;
  }
  const { catalogue } = catalogueOrThrow();
  const assessment = loadAssessment(assessmentPath, new Set(answerableQuestionIds(catalogue)));
  if (!assessment.soc) {
    err("assessment has no SOC maturity answers");
    return EXIT.INVALID;
  }
  if (values.format === "docx") {
    writeFileAtomically(values.out, buildSocDocx(catalogue, assessment), true);
    err(`Wrote ${values.out}`);
    out({ out: values.out, format: values.format });
    return EXIT.OK;
  }
  if (!catalogue.soc) {
    err("this build's catalogue does not include the SOC maturity module");
    return EXIT.CONTENT;
  }
  const rows = socAspectsTable(catalogue, assessment).rows.length;
  if (values.format === "csv") {
    writeFileAtomically(values.out, socAspectsCsv(catalogue, assessment), true);
  } else {
    writeFileAtomically(values.out, buildSocXlsx(catalogue, assessment), true);
  }
  err(`Wrote ${values.out}`);
  out({ out: values.out, format: values.format, rows });
  return EXIT.OK;
}

/**
 * Read a file, bring it up to the current schema and check it, listing every issue on stderr and stdout. Undefined
 * when the file can't be used; the caller returns EXIT.INVALID.
 */
function readCurrent(path: string, { allowNewer }: { allowNewer: boolean }): Assessment | undefined {
  const fail = (issues: string[]) => {
    for (const i of issues) err(i);
    out({ ok: false, issues });
    return undefined;
  };
  let raw: unknown;
  try {
    raw = readJson(path);
  } catch (e) {
    return fail([`file: ${(e as Error).message}`]);
  }
  if (isEncryptedEnvelope(raw) || hasEncryptedMarker(raw)) return fail([`file: ${ENCRYPTED_MSG}`]);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail(["file: not a crownguard assessment"]);
  const from = detectSchemaVersion(raw);
  if (from === undefined) return fail(["file: no schemaVersion (or version: 1)"]);
  if (from > SCHEMA_VERSION && !allowNewer) return fail([`file: schema ${from}; this build only knows schema ${SCHEMA_VERSION}`]);
  const parsed = assessmentSchema.safeParse(migrate(raw as Record<string, unknown>, from).raw);
  if (!parsed.success) return fail(formatIssues(parsed.error.issues, Number.POSITIVE_INFINITY));
  return parsed.data;
}

function cmdMigrate(argv: string[]): number {
  const { values, positionals } = parseArgs({ args: argv, options: { out: { type: "string" } }, allowPositionals: true });
  const [assessmentPath] = positionals;
  if (positionals.length !== 1 || !assessmentPath) {
    err("usage: cg migrate <assessment> [--out file]");
    return EXIT.INVALID;
  }
  if (values.out !== undefined && !values.out.trim()) {
    err("invalid --out path");
    return EXIT.INVALID;
  }
  const assessment = readCurrent(assessmentPath, { allowNewer: false });
  if (!assessment) return EXIT.INVALID;
  const text = toSaveFile(assessment, { contentHash: catalogueOrThrow().contentHash });
  if (values.out !== undefined) {
    writeTextAtomically(values.out, text, true);
    err(`Wrote ${values.out}`);
  } else {
    console.log(text);
  }
  return EXIT.OK;
}

function cmdValidate(argv: string[]): number {
  const { positionals } = parseArgs({ args: argv, options: {}, allowPositionals: true });
  const [assessmentPath] = positionals;
  if (positionals.length !== 1 || !assessmentPath) {
    err("usage: cg validate <assessment>");
    return EXIT.INVALID;
  }
  const assessment = readCurrent(assessmentPath, { allowNewer: true });
  if (!assessment) return EXIT.INVALID;
  if (assessment.schemaVersion > SCHEMA_VERSION) {
    err(`warn: file is schema ${assessment.schemaVersion} (newer than this build); validated against schema ${SCHEMA_VERSION}`);
  }
  out({ ok: true, schemaVersion: assessment.schemaVersion });
  return EXIT.OK;
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = await run(process.argv.slice(2));
}
