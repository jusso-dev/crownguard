/**
 * Importer for official SOC-CMM® Excel workbooks (.xlsx): both Basic and Advanced editions (v2.3.x and v2.4.x).
 * Reads `Results - OVR`, `General - PRO`, `Introduction - INT`, `Results - CSF2`/`Results - CSF`, and the aspect
 * sheets' completeness & comments sections directly in the browser without uploading anything.
 */
import type { SocModel, SocQuestion } from "../content/schema";
import { formatIssues, socWorkbookSchema, type SocWorkbookImport } from "../format/schema";
import type { SocAnswer, SocProvider, SocRating } from "../format/vocab";
import { assertXlsxBytes, readXlsxWorkbook, type XlsxSheet, type XlsxWorkbook } from "../lib/xlsxRead";

const two = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const trimCap = (s: string | undefined, max: number): string | undefined => {
  const t = s?.replace(/\r\n?/g, "\n").trim();
  return t ? t.slice(0, max) : undefined;
};

/** Normalise labels for fuzzy comparison across SOC-CMM v2.3 / v2.4 spelling variations. */
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/^\d+\.\s*/, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Map SOC-CMM domain labels to Crownguard canonical domain ids. */
const DOMAIN_ALIASES = new Map<string, { id: string; name: string; capability: boolean }>(
  Object.entries({
    business: { id: "business", name: "Business", capability: false },
    "business domain": { id: "business", name: "Business", capability: false },
    people: { id: "people", name: "People", capability: false },
    "people domain": { id: "people", name: "People", capability: false },
    process: { id: "process", name: "Process", capability: false },
    "process domain": { id: "process", name: "Process", capability: false },
    technology: { id: "technology", name: "Technology", capability: true },
    "technology domain": { id: "technology", name: "Technology", capability: true },
    services: { id: "services", name: "Services", capability: true },
    "services domain": { id: "services", name: "Services", capability: true },
  }),
);

/** Map SOC-CMM aspect labels (both v2.4 and v2.3 names) to Crownguard canonical aspect ids. */
const ASPECT_ALIASES = new Map<string, string>(
  Object.entries({
    "business drivers": "business-drivers",
    customers: "customers-stakeholders",
    "customers and stakeholders": "customers-stakeholders",
    charter: "charter",
    "soc charter": "charter",
    governance: "governance",
    "privacy and policy": "privacy-policy",
    employees: "employees",
    "roles and hierarchy": "roles-hierarchy",
    "people management": "people-management",
    "people and team management": "people-management",
    "knowledge management": "knowledge-management",
    "training and education": "training-education",
    "soc management": "soc-management",
    "operations and facilities": "operations-facilities",
    "reporting and communication": "reporting-communication",
    "use case management": "use-case-management",
    "detection engineering and validation": "detection-engineering",
    "automation engineering": "automation-engineering",
    "log management": "log-management",
    "log monitoring": "log-monitoring",
    "siem ueba": "log-monitoring",
    "siem ueba tooling": "log-monitoring",
    "network monitoring": "network-monitoring",
    ndr: "network-monitoring",
    "ndr tooling": "network-monitoring",
    "endpoint monitoring": "endpoint-monitoring",
    edr: "endpoint-monitoring",
    "edr tooling": "endpoint-monitoring",
    "secops automation": "secops-automation",
    soar: "secops-automation",
    "soar tooling": "secops-automation",
    "security monitoring": "security-monitoring",
    "security incident management": "incident-management",
    "forensic analysis": "forensic-analysis",
    "security analysis": "forensic-analysis",
    "security analysis and forensics": "forensic-analysis",
    "cyber threat intelligence": "threat-intelligence",
    "threat intelligence": "threat-intelligence",
    "threat hunting": "threat-hunting",
    "vulnerability management": "vulnerability-management",
  }),
);

/** Sheet prefix / code -> canonical aspect id for reading completeness & comments from aspect tabs. */
const ASPECT_SHEET_CODES = new Map<string, string>(
  Object.entries({
    "business - bsd": "business-drivers",
    "business - cst": "customers-stakeholders",
    "business - cht": "charter",
    "business - gov": "governance",
    "business - prv": "privacy-policy",
    "people - emp": "employees",
    "people - r&h": "roles-hierarchy",
    "people - pem": "people-management",
    "people - knm": "knowledge-management",
    "people - t&e": "training-education",
    "process - mgt": "soc-management",
    "process - o&f": "operations-facilities",
    "process - rpt": "reporting-communication",
    "process - ucm": "use-case-management",
    "process - dte": "detection-engineering",
    "process - ate": "automation-engineering",
    "process - log": "log-management",
    "technology - log": "log-monitoring",
    "technology - sie": "log-monitoring",
    "technology - net": "network-monitoring",
    "technology - ndr": "network-monitoring",
    "technology - end": "endpoint-monitoring",
    "technology - edr": "endpoint-monitoring",
    "technology - aut": "secops-automation",
    "technology - soa": "secops-automation",
    "services - scm": "security-monitoring",
    "services - sim": "incident-management",
    "services - a&f": "forensic-analysis",
    "services - thr": "threat-intelligence",
    "services - hnt": "threat-hunting",
    "services - vul": "vulnerability-management",
    "services - log": "log-management",
  }),
);

function parseNumber(raw: string | undefined, max: number): number | null {
  if (!raw) return null;
  const t = raw.trim();
  if (!t || /^n\/?a$/i.test(t) || t === "-" || t === "–") return null;
  // Support comma decimal separator from European Excel locales.
  const n = Number(t.replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return two(clamp(n, 0, max));
}

/** Convert an Excel serial date number (1900 date system) or string into a readable ISO date. */
function parseExcelDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim();
  if (!t || t === "0") return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const serial = Number(t);
  if (Number.isFinite(serial) && serial > 25_000 && serial < 90_000) {
    // Excel epoch is 1899-12-30 (accounting for the Lotus 1-2-3 1900 leap-year bug).
    const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  return t.slice(0, 60);
}

/** Map SOC-CMM's organisational model strings to Crownguard's SocProvider enum when clear. */
function inferProvider(modelText: string | undefined): SocProvider | undefined {
  if (!modelText) return undefined;
  const lower = modelText.toLowerCase();
  if (lower.includes("hybrid") || lower.includes("co-managed") || lower.includes("co managed")) return "hybrid";
  if (lower.includes("outsource") || lower.includes("mssp") || lower.includes("mdr") || lower.includes("managed") || lower.includes("external") || lower.includes("virtual")) return "outsourced";
  if (lower.includes("in-house") || lower.includes("in house") || lower.includes("inhouse") || lower.includes("internal") || lower.includes("dedicated") || lower.includes("distributed") || lower.includes("central")) return "in-house";
  if (lower.includes("none") || lower.includes("no soc")) return "none";
  return undefined;
}

function readVersion(intro: XlsxSheet | undefined): string | undefined {
  if (!intro) return undefined;
  for (const r of intro.rows) {
    const label = r.cells.B?.trim().toLowerCase();
    if (label === "version") return trimCap(r.cells.G ?? r.cells.C, 120);
  }
  return undefined;
}

function readProfile(pro: XlsxSheet | undefined): SocWorkbookImport["profile"] {
  if (!pro) return undefined;
  const profile: NonNullable<SocWorkbookImport["profile"]> = {};
  for (const r of pro.rows) {
    const label = r.cells.B?.trim().toLowerCase();
    if (!label) continue;
    // Value sits in column G on General - PRO across both Basic and Advanced workbooks.
    const val = r.cells.G;
    if (!val || val.trim() === "" || val.trim() === "0") continue;
    if (label.startsWith("date of assessment")) profile.assessmentDate = parseExcelDate(val);
    else if (label.startsWith("name(s)") || label === "names") profile.assessors = trimCap(val, 400);
    else if (label.startsWith("department")) profile.departments = trimCap(val, 400);
    else if (label.startsWith("intended purpose")) profile.purpose = trimCap(val, 2000);
    else if (label.startsWith("assessment scope")) profile.scope = trimCap(val, 2000);
    else if (label === "assessment type") profile.assessmentType = trimCap(val, 120);
    else if (label === "assessment style") profile.assessmentStyle = trimCap(val, 120);
    else if (label.startsWith("business size")) profile.businessSize = trimCap(val, 120);
    else if (label === "sector") profile.sector = trimCap(val, 200);
    else if (label.startsWith("number of years")) profile.yearsOperating = trimCap(val, 80);
    else if (label.startsWith("soc size")) profile.socSize = trimCap(val, 120);
    else if (label.startsWith("soc organisational model") || label.startsWith("soc organizational model")) profile.organisationalModel = trimCap(val, 200);
    else if (label === "soc region") profile.region = trimCap(val, 120);
    else if (label.startsWith("geographic")) profile.geographicOperation = trimCap(val, 120);
    else if (label.startsWith("notes or comments")) profile.notes = trimCap(val, 4000);
  }
  return Object.keys(profile).length > 0 ? profile : undefined;
}

function findHeaderColumns(sheet: XlsxSheet, required: readonly string[]): { headerRow: number; cols: Map<string, string> } | undefined {
  for (const r of sheet.rows) {
    const found = new Map<string, string>();
    for (const [col, val] of Object.entries(r.cells)) {
      const k = val.trim().toLowerCase();
      if (k) found.set(k, col);
    }
    if (required.every((req) => [...found.keys()].some((k) => k.includes(req)))) {
      return { headerRow: r.row, cols: found };
    }
  }
  return undefined;
}

const colMatching = (cols: ReadonlyMap<string, string>, needle: string): string | undefined => {
  for (const [k, col] of cols) {
    if (k.includes(needle)) return col;
  }
  return undefined;
};

function readResultsOverview(ovr: XlsxSheet): SocWorkbookImport["domains"] {
  const header = findHeaderColumns(ovr, ["domain", "aspect", "maturity score"]);
  if (!header) throw new Error("couldn't find the SOC-CMM 'Results - OVR' score table");

  const cDomain = colMatching(header.cols, "domain") ?? "B";
  const cAspect = colMatching(header.cols, "aspect") ?? "D";
  const cMat = colMatching(header.cols, "maturity score") ?? "H";
  const cMatTarget = colMatching(header.cols, "maturity target") ?? "J";
  const cCap = colMatching(header.cols, "capability score") ?? "L";
  const cCapTarget = colMatching(header.cols, "capability target") ?? "N";
  const cScope = colMatching(header.cols, "in scope") ?? "P";

  const domains: SocWorkbookImport["domains"] = [];
  let current: SocWorkbookImport["domains"][number] | undefined;

  for (const r of ovr.rows) {
    if (r.row <= header.headerRow) continue;
    const rawDomain = r.cells[cDomain]?.trim();
    const rawOverallMarker = r.cells.C?.trim().toLowerCase();
    const rawAspect = r.cells[cAspect]?.trim();

    if (rawDomain) {
      const alias = DOMAIN_ALIASES.get(norm(rawDomain));
      if (alias) {
        current = {
          id: alias.id,
          name: alias.name,
          maturity: null,
          targetMaturity: 3,
          capability: null,
          ...(alias.capability ? { targetCapability: 2 } : {}),
          aspects: [],
        };
        domains.push(current);
      }
    }

    if (!current) continue;

    if (rawOverallMarker === "overall") {
      current.maturity = parseNumber(r.cells[cMat], 5);
      current.targetMaturity = parseNumber(r.cells[cMatTarget], 5) ?? current.targetMaturity;
      const cap = parseNumber(r.cells[cCap], 3);
      const capTarget = parseNumber(r.cells[cCapTarget], 3);
      if (cap !== null || capTarget !== null) {
        current.capability = cap;
        if (capTarget !== null) current.targetCapability = capTarget;
      }
      continue;
    }

    if (!rawAspect) continue;
    const cleanName = rawAspect.replace(/^\d+\.\s*/, "").trim();
    if (!cleanName) continue;
    const normalizedAspect = norm(cleanName);
    if (!normalizedAspect) continue;
    const aspectId = ASPECT_ALIASES.get(normalizedAspect) ?? normalizedAspect.replace(/\s+/g, "-").slice(0, 60);
    const scopeRaw = r.cells[cScope]?.trim().toLowerCase();
    const inScope = scopeRaw !== "no" && scopeRaw !== "false" && scopeRaw !== "n";
    const maturity = inScope ? parseNumber(r.cells[cMat], 5) : null;
    const capability = inScope ? parseNumber(r.cells[cCap], 3) : null;

    current.aspects.push({
      id: aspectId,
      name: cleanName.slice(0, 120),
      maturity,
      capability,
      inScope,
    });
  }

  if (domains.length === 0 || domains.every((d) => d.aspects.length === 0)) {
    throw new Error("no SOC-CMM domain scores were found in 'Results - OVR'");
  }

  return domains;
}

function readNistCsf(sheet: XlsxSheet | undefined, sheetName: string): SocWorkbookImport["nistCsf"] {
  if (!sheet) return undefined;
  const header =
    findHeaderColumns(sheet, ["function", "category", "maturity"]) ??
    findHeaderColumns(sheet, ["domain", "aspect", "maturity"]);
  if (!header) return undefined;
  const cFn = colMatching(header.cols, "function") ?? colMatching(header.cols, "domain") ?? "B";
  const cCat = colMatching(header.cols, "category") ?? colMatching(header.cols, "aspect") ?? "D";
  const cMat = colMatching(header.cols, "maturity") ?? "J";
  const cCap = colMatching(header.cols, "capability") ?? "L";

  const versionCell = sheet.cell("G3")?.trim();
  const version = versionCell && /csf/i.test(versionCell) ? versionCell.slice(0, 40) : sheetName.includes("2") ? "NIST CSF 2.0" : "NIST CSF";

  const functions: NonNullable<SocWorkbookImport["nistCsf"]>["functions"] = [];
  let current: (typeof functions)[number] | undefined;

  for (const r of sheet.rows) {
    if (r.row <= header.headerRow) continue;
    const rawFn = r.cells[cFn]?.trim();
    const marker = r.cells.C?.trim().toLowerCase();
    const rawCat = r.cells[cCat]?.trim();

    if (rawFn) {
      current = {
        name: rawFn.slice(0, 80),
        maturity: null,
        capability: null,
        categories: [],
      };
      functions.push(current);
    }
    if (!current) continue;

    if (marker === "overall") {
      current.maturity = parseNumber(r.cells[cMat], 5);
      current.capability = parseNumber(r.cells[cCap], 3);
      continue;
    }

    if (rawCat) {
      current.categories.push({
        name: rawCat.trim().slice(0, 160),
        maturity: parseNumber(r.cells[cMat], 5),
        capability: parseNumber(r.cells[cCap], 3),
      });
    }
  }

  return functions.length > 0 ? { version, functions } : undefined;
}

/** Extract completeness % and any assessor comments from an aspect sheet. */
function readAspectSheetExtras(sheet: XlsxSheet): { completeness?: number; comments: { ref: string; text: string }[] } {
  let completeness: number | undefined;
  const comments: { ref: string; text: string }[] = [];
  let inComments = false;

  for (const r of sheet.rows) {
    const colC = r.cells.C?.trim().toLowerCase();
    if (colC?.startsWith("completeness")) {
      const raw = r.cells.L ?? r.cells.M ?? r.cells.D;
      const trimmed = raw?.trim();
      const hasPct = trimmed?.endsWith("%") ?? false;
      const cleaned = trimmed?.replace(/%$/, "").trim().replace(",", ".");
      const n = cleaned ? Number(cleaned) : NaN;
      if (Number.isFinite(n)) {
        // The workbook rounds this to whole percent, so a bare 1 is 1%. Only a part of 1 can be a fraction.
        completeness = two(clamp(hasPct || n >= 1 ? n / 100 : n, 0, 1));
      }
      continue;
    }
    if (r.cells.B?.trim().toLowerCase().includes("comments and/or remarks")) {
      inComments = true;
      continue;
    }
    if (!inComments) continue;
    const ref = r.cells.L?.trim();
    const text = trimCap(r.cells.N ?? r.cells.M, 1500);
    if (ref && text && comments.length < 60) {
      comments.push({ ref: ref.slice(0, 40), text });
    }
  }

  return { completeness, comments };
}

async function enrichAspectsFromSheets(wb: XlsxWorkbook, domains: SocWorkbookImport["domains"]) {
  const aspectById = new Map<string, SocWorkbookImport["domains"][number]["aspects"][number]>();
  for (const d of domains) {
    for (const a of d.aspects) aspectById.set(a.id, a);
  }

  for (const sheetName of wb.sheetNames) {
    const aspectId = ASPECT_SHEET_CODES.get(sheetName.trim().toLowerCase());
    if (!aspectId) continue;
    const aspect = aspectById.get(aspectId);
    if (!aspect) continue;
    const sheet = await wb.readSheet(sheetName);
    if (!sheet) continue;
    const extras = readAspectSheetExtras(sheet);
    if (extras.completeness !== undefined) aspect.completeness = extras.completeness;
    if (extras.comments.length > 0) aspect.comments = extras.comments;
  }
}

export interface SocCmmImportResult {
  workbook: SocWorkbookImport;
  /** Mapped answers (rounded to nearest integer level) so manual editing stays roughly aligned if the user switches. */
  answers: Record<string, SocAnswer>;
  notes: Record<string, string>;
  outOfScope: string[];
  provider?: SocProvider;
  /** Best-effort organisation / department / sector hints from `General - PRO`. */
  suggestedOrgName?: string;
  suggestedSector?: string;
  suggestedPreparedBy?: string;
  /** True when every in-scope aspect score in the workbook is 0 (likely an empty/unfilled template). */
  allZero: boolean;
  aspectCount: number;
  inScopeCount: number;
  commentCount: number;
}

export { assertXlsxBytes };

/** Parse an official SOC-CMM `.xlsx` workbook into Crownguard's SOC structure. */
export async function importSocCmmWorkbook(
  bytes: Uint8Array,
  fileName: string,
  socModule?: { model: SocModel; questions: SocQuestion[] },
  now = new Date(),
): Promise<SocCmmImportResult> {
  assertXlsxBytes(bytes.byteLength);
  const wb = await readXlsxWorkbook(bytes);
  const ovrName = wb.sheetNames.find((n) => n.trim().toLowerCase() === "results - ovr");
  if (!ovrName) {
    throw new Error("this workbook doesn't have a 'Results - OVR' sheet; choose an official SOC-CMM Excel workbook (.xlsx)");
  }

  const [ovr, pro, intro] = await Promise.all([
    wb.readSheet(ovrName),
    wb.readSheet(wb.sheetNames.find((n) => n.trim().toLowerCase() === "general - pro") ?? ""),
    wb.readSheet(wb.sheetNames.find((n) => n.trim().toLowerCase() === "introduction - int") ?? ""),
  ]);
  if (!ovr) throw new Error("couldn't read 'Results - OVR' from this workbook");

  const domains = readResultsOverview(ovr);
  await enrichAspectsFromSheets(wb, domains);

  const csfName =
    wb.sheetNames.find((n) => /^results\s*-\s*csf2$/i.test(n.trim())) ??
    wb.sheetNames.find((n) => /^results\s*-\s*csf$/i.test(n.trim()));
  const csfSheet = csfName ? await wb.readSheet(csfName) : undefined;
  const nistCsf = csfName ? readNistCsf(csfSheet, csfName) : undefined;

  const profile = readProfile(pro);
  const version = readVersion(intro);
  const rawWorkbook: SocWorkbookImport = {
    fileName: fileName.slice(0, 240),
    importedAt: now.toISOString(),
    ...(version ? { version } : {}),
    ...(profile ? { profile } : {}),
    domains,
    ...(nistCsf ? { nistCsf } : {}),
  };
  const checked = socWorkbookSchema.safeParse(rawWorkbook);
  if (!checked.success) {
    const details = formatIssues(checked.error.issues, 3).join("; ");
    throw new Error(`workbook structure exceeds supported limits (${details})`);
  }
  const workbook = checked.data;

  // Derive mapped answers/outOfScope/notes for Crownguard's standard SOC fields as well.
  const answers: Record<string, SocAnswer> = {};
  const notes: Record<string, string> = {};
  const outOfScope: string[] = [];
  const aspectMap = new Map<string, SocWorkbookImport["domains"][number]["aspects"][number]>();
  for (const d of domains) {
    for (const a of d.aspects) {
      aspectMap.set(a.id, a);
      if (!a.inScope) outOfScope.push(a.id);
    }
  }

  if (socModule) {
    for (const q of socModule.questions) {
      const a = aspectMap.get(q.aspect);
      if (!a || !a.inScope) continue;
      const raw = q.kind === "maturity" ? a.maturity : a.capability;
      if (raw !== null) {
        const top = q.kind === "maturity" ? 5 : 3;
        answers[q.id] = clamp(Math.round(raw), 0, top) as SocRating;
      }
      if (q.kind === "maturity" && a.comments?.length) {
        notes[q.id] = a.comments.map((c) => `[${c.ref}] ${c.text}`).join("\n").slice(0, 4000);
      }
    }
  }

  const allAspects = domains.flatMap((d) => d.aspects);
  const inScopeAspects = allAspects.filter((a) => a.inScope);
  const uniqueOutOfScope = [...new Set(outOfScope)].sort();
  if (uniqueOutOfScope.length > 60) {
    throw new Error("workbook structure exceeds supported limits (soc.outOfScope: more than 60 out-of-scope aspects)");
  }
  const allZero = inScopeAspects.length > 0 && inScopeAspects.every((a) => (a.maturity ?? 0) === 0 && (a.capability ?? 0) === 0);
  const commentCount = allAspects.reduce((n, a) => n + (a.comments?.length ?? 0), 0);

  return {
    workbook,
    answers,
    notes,
    outOfScope: uniqueOutOfScope,
    provider: inferProvider(profile?.organisationalModel),
    suggestedOrgName: profile?.departments?.split(/[,;\n]/)[0]?.trim() || undefined,
    suggestedSector: profile?.sector,
    suggestedPreparedBy: profile?.assessors,
    allZero,
    aspectCount: allAspects.length,
    inScopeCount: inScopeAspects.length,
    commentCount,
  };
}
