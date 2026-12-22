import { parse } from "yaml";
import { z } from "zod";
import { essentialsActionPrefix } from "../format/vocab";
import { aiRegisterSources } from "./aiRegisterSources";
import {
  aiQuestionSchema,
  aiRegisterModelSchema,
  knownAiAppsFileSchema,
  oauthScopesFileSchema,
  type AiQuestion,
  type AiRegisterModel,
  type KnownAiApp,
  type OAuthScope,
  socModelSchema,
  socQuestionSchema,
  assetFileSchema,
  frameworkSchema,
  importMappingSchema,
  platformSchema,
  questionFileSchema,
  sourceFileSchema,
  type Catalogue,
  type Framework,
  type PlatformBundle,
  type Question,
  type SocModel,
  type SocQuestion,
  ISM_FRAMEWORK,
} from "./schema";


/** Raw content files keyed by path relative to the repo root, e.g. `content/sources/microsoft.yaml`. */
export type ContentFiles = Record<string, string>;

interface LoadResult {
  catalogue: Catalogue;
  errors: string[];
  /** Things worth a maintainer's attention that don't make the content unusable: withdrawn or rescinded refs, E8 mapping gaps. */
  warnings: string[];
}

function parseFile<T>(path: string, text: string, schema: z.ZodType<T>, errors: string[]): T | undefined {
  let data: unknown;
  try {
    data = parse(text);
  } catch (e) {
    errors.push(`${path}: YAML parse error: ${(e as Error).message}`);
    return undefined;
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) errors.push(`${path}: ${issue.path.join(".")}: ${issue.message}`);
    return undefined;
  }
  return result.data;
}

const rel = (path: string) => {
  const normalized = path.replaceAll("\\", "/");
  const idx = normalized.indexOf("content/");
  return idx >= 0 ? normalized.slice(idx) : normalized;
};

export function loadCatalogue(files: ContentFiles): LoadResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const catalogue: Catalogue = { sources: new Map(), frameworks: new Map(), platforms: new Map(), imports: new Map() };
  const entries = Object.entries(files)
    .map(([p, t]) => [rel(p), t] as const)
    .sort(([a], [b]) => a.localeCompare(b));

  for (const [path, text] of entries) {
    if (!path.startsWith("content/sources/")) continue;
    for (const s of parseFile(path, text, sourceFileSchema, errors) ?? []) {
      if (catalogue.sources.has(s.id)) errors.push(`${path}: duplicate source id ${s.id}`);
      catalogue.sources.set(s.id, s);
    }
  }

  for (const [path, text] of entries) {
    if (!path.startsWith("content/frameworks/")) continue;
    const f = parseFile(path, text, frameworkSchema, errors);
    if (!f) continue;
    if (catalogue.frameworks.has(f.id)) errors.push(`${path}: duplicate framework id ${f.id}`);
    catalogue.frameworks.set(f.id, f);
  }

  const platformDirs = new Set(
    entries.map(([p]) => p.match(/^content\/platforms\/([^/]+)\//)?.[1]).filter((d): d is string => !!d),
  );
  for (const dir of platformDirs) {
    const prefix = `content/platforms/${dir}/`;
    const platformText = entries.find(([p]) => p === `${prefix}platform.yaml`)?.[1];
    const assetsText = entries.find(([p]) => p === `${prefix}assets.yaml`)?.[1];
    if (!platformText || !assetsText) {
      errors.push(`${prefix}: needs platform.yaml and assets.yaml`);
      continue;
    }
    const platform = parseFile(`${prefix}platform.yaml`, platformText, platformSchema, errors);
    const assetTypes = parseFile(`${prefix}assets.yaml`, assetsText, assetFileSchema, errors);
    if (!platform || !assetTypes) continue;
    // Questions are listed in id order on every path (wizard, CLI, report), whatever file they are written in.
    const questions = entries
      .filter(([p]) => p.startsWith(`${prefix}questions/`))
      .flatMap(([p, t]) => parseFile(p, t, questionFileSchema, errors) ?? [])
      .sort((x, y) => x.id.localeCompare(y.id));
    if (platform.id !== dir) errors.push(`${prefix}platform.yaml: id ${platform.id} does not match its directory ${dir}`);
    if (catalogue.platforms.has(platform.id)) errors.push(`${prefix}platform.yaml: duplicate platform id ${platform.id}`);
    catalogue.platforms.set(platform.id, { platform, assetTypes, questions });
  }

  for (const [path, text] of entries) {
    if (!path.startsWith("content/imports/")) continue;
    const m = parseFile(path, text, importMappingSchema, errors);
    if (!m) continue;
    if (catalogue.imports.has(m.id)) errors.push(`${path}: duplicate import mapping id ${m.id}`);
    const bundle = catalogue.platforms.get(m.platform);
    if (!bundle) errors.push(`${path}: unknown platform ${m.platform}`);
    const seen = new Set<string>();
    for (const row of m.mappings) {
      if (seen.has(row.question)) errors.push(`${path}: ${row.question} mapped twice`);
      seen.add(row.question);
      if (bundle && !bundle.questions.some((q) => q.id === row.question)) errors.push(`${path}: unknown question ${row.question}`);
    }
    catalogue.imports.set(m.id, m);
  }

  const socModelText = entries.find(([p]) => p === "content/soc/model.yaml")?.[1];
  if (socModelText) {
    const model = parseFile("content/soc/model.yaml", socModelText, socModelSchema, errors);
    const questions = entries
      .filter(([p]) => p.startsWith("content/soc/questions"))
      .flatMap(([p, t]) => parseFile(p, t, z.array(socQuestionSchema), errors) ?? []);
    if (model) {
      catalogue.soc = { model, questions };
      errors.push(...checkSoc(model, questions, catalogue, warnings));
    }
  }

  const aiModelText = entries.find(([p]) => p === "content/ai-register/model.yaml")?.[1];
  if (aiModelText) {
    const model = parseFile("content/ai-register/model.yaml", aiModelText, aiRegisterModelSchema, errors);
    const questions = entries
      .filter(([p]) => p.startsWith("content/ai-register/questions"))
      .flatMap(([p, t]) => parseFile(p, t, z.array(aiQuestionSchema), errors) ?? []);
    const knownAppsText = entries.find(([p]) => p === "content/ai-register/known-ai-apps.yaml")?.[1];
    const scopesText = entries.find(([p]) => p === "content/ai-register/oauth-scopes.yaml")?.[1];
    const knownApps = knownAppsText ? (parseFile("content/ai-register/known-ai-apps.yaml", knownAppsText, knownAiAppsFileSchema, errors)?.entries ?? []) : [];
    const scopes = scopesText ? (parseFile("content/ai-register/oauth-scopes.yaml", scopesText, oauthScopesFileSchema, errors)?.scopes ?? []) : [];
    if (model) {
      catalogue.aiRegister = { model, questions, knownApps, scopes };
      errors.push(...checkAiRegister(model, questions, knownApps, scopes, catalogue, warnings));
    }
  }

  const { errors: crossErrors, warnings: crossWarnings } = crossCheck(catalogue);
  errors.push(...crossErrors);
  warnings.push(...crossWarnings);
  return { catalogue, errors, warnings };
}

/**
 * A question's ref against a framework: a withdrawn or rescinded control warns, a missing one on a closed framework
 * errors.
 */
function checkRef(where: string, f: Framework, ref: string, errors: string[], warnings: string[]): void {
  if (f.controls.some((c) => c.id === ref)) return;
  if (f.withdrawn.includes(ref)) warnings.push(`${where}: ${f.id} ref ${ref} names a control ASD has withdrawn`);
  else if (f.rescinded.includes(ref)) warnings.push(`${where}: ${f.id} ref ${ref} names a control ASD has rescinded`);
  else if (f.closed) errors.push(`${where}: ${f.id} has no control ${ref}`);
}

function checkAiRegister(
  model: AiRegisterModel,
  questions: AiQuestion[],
  knownApps: KnownAiApp[],
  scopes: OAuthScope[],
  catalogue: Catalogue,
  warnings: string[],
): string[] {
  const errors: string[] = [];
  for (const s of new Set(aiRegisterSources({ model, questions, knownApps, scopes }))) if (!catalogue.sources.has(s)) errors.push(`ai-register: unknown source ${s}`);
  const appIds = new Set<string>();
  const clientIds = new Set<string>();
  for (const a of knownApps) {
    const where = `ai-register: known app ${a.id}`;
    if (appIds.has(a.id)) errors.push(`${where}: duplicate app id`);
    appIds.add(a.id);
    if (!a.namePatterns.some((p) => p.trim())) errors.push(`${where}: empty name pattern`);
    for (const c of a.clientIds) {
      const key = c.trim().toLowerCase();
      if (clientIds.has(key)) errors.push(`${where}: client id ${c} listed twice`);
      clientIds.add(key);
    }
    if (!catalogue.sources.has(a.source)) errors.push(`${where}: unknown source ${a.source}`);
  }
  const scopeIds = new Set<string>();
  const scopeNames = new Set<string>();
  for (const s of scopes) {
    const where = `ai-register: scope ${s.id}`;
    if (scopeIds.has(s.id)) errors.push(`${where}: duplicate scope id`);
    scopeIds.add(s.id);
    const key = `${s.provider} ${s.scope.trim().toLowerCase()}`;
    if (scopeNames.has(key)) errors.push(`${where}: ${s.scope} listed twice for ${s.provider}`);
    scopeNames.add(key);
    if (!catalogue.sources.has(s.source)) errors.push(`${where}: unknown source ${s.source}`);
  }
  const themes = new Set(model.themes.map((t) => t.id));
  const platformIds = new Set([...catalogue.platforms.values()].flatMap((b) => b.questions.map((q) => q.id)));
  const kinds = new Set<string>();
  for (const k of model.kinds) {
    if (kinds.has(k.id)) errors.push(`ai-register: duplicate kind ${k.id}`);
    kinds.add(k.id);
    for (const q of k.relatedQuestions) if (!platformIds.has(q)) errors.push(`ai-register: kind ${k.id} has unknown related question ${q}`);
  }
  const seen = new Set<string>();
  const covered = new Set<string>();
  for (const q of questions) {
    const where = `ai-register: ${q.id}`;
    if (seen.has(q.id)) errors.push(`${where}: duplicate question id`);
    seen.add(q.id);
    if (!themes.has(q.theme)) errors.push(`${where}: unknown theme ${q.theme}`);
    covered.add(q.theme);
    for (const r of q.refs) {
      const f = catalogue.frameworks.get(r.framework);
      if (!f) errors.push(`${where}: unknown framework ${r.framework}`);
      else checkRef(where, f, r.ref, errors, warnings);
    }
  }
  for (const t of themes) if (!covered.has(t)) errors.push(`ai-register: theme ${t} has no questions`);
  return errors;
}

/** Question id prefix for each SOC domain, e.g. SOC-BUS-001 for business. */
const socPrefix: Record<string, string> = { business: "BUS", people: "PPL", process: "PRC", technology: "TEC", services: "SVC" };

function checkSoc(model: SocModel, questions: SocQuestion[], catalogue: Catalogue, warnings: string[]): string[] {
  const errors: string[] = [];
  for (const src of [model.source, model.licenceSource, ...model.sources])
    if (!catalogue.sources.has(src)) errors.push(`soc: unknown source ${src}`);
  const domainOf = new Map<string, SocModel["domains"][number]>();
  for (const d of model.domains) {
    if (!socPrefix[d.id]) errors.push(`soc: unknown domain ${d.id} (expected ${Object.keys(socPrefix).join(", ")})`);
    for (const a of d.aspects) {
      if (domainOf.has(a.id)) errors.push(`soc: duplicate aspect id ${a.id}`);
      domainOf.set(a.id, d);
    }
  }
  const platformIds = new Set([...catalogue.platforms.values()].flatMap((b) => b.questions.map((q) => q.id)));
  const seen = new Set<string>();
  const covered = { maturity: new Set<string>(), capability: new Set<string>() };
  for (const q of questions) {
    const where = `soc: ${q.id}`;
    if (seen.has(q.id) || platformIds.has(q.id)) errors.push(`${where}: duplicate question id`);
    seen.add(q.id);
    const d = domainOf.get(q.aspect);
    if (!d) {
      errors.push(`${where}: unknown aspect ${q.aspect}`);
      continue;
    }
    if (!q.id.startsWith(`SOC-${socPrefix[d.id]}-`)) errors.push(`${where}: id should start SOC-${socPrefix[d.id]}- for the ${d.name} domain`);
    if (q.kind === "capability" && !d.capability) errors.push(`${where}: capability questions belong only in capability domains`);
    covered[q.kind].add(q.aspect);
    for (const r of q.refs) {
      const f = catalogue.frameworks.get(r.framework);
      if (!f) errors.push(`${where}: unknown framework ${r.framework}`);
      else checkRef(where, f, r.ref, errors, warnings);
    }
  }
  for (const [a, d] of domainOf) {
    if (!covered.maturity.has(a)) errors.push(`soc: aspect ${a} has no maturity question`);
    if (d.capability && !covered.capability.has(a)) errors.push(`soc: aspect ${a} has no capability question`);
  }
  return errors;
}

/** URL identity for duplicate detection: case-insensitive host (and path on Microsoft sites), no trailing slash. */
function pageKey(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    let path = u.pathname.length > 1 ? u.pathname.replace(/\/$/, "") : u.pathname;
    if (host === "learn.microsoft.com" || host === "www.microsoft.com") path = path.toLowerCase();
    return `${host}${path}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

function crossCheck({ sources, frameworks, platforms, soc, aiRegister }: Catalogue): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const cited = new Set<string>();
  for (const f of frameworks.values()) {
    if (!sources.has(f.source)) errors.push(`framework ${f.id}: unknown source ${f.source}`);
    for (const s of f.sources) if (!sources.has(s)) errors.push(`framework ${f.id}: unknown source ${s}`);
    if (f.closed && f.controls.length === 0) errors.push(`framework ${f.id}: closed framework has no controls`);
    cited.add(f.source);
    for (const s of f.sources) cited.add(s);
  }
  for (const { platform, questions } of platforms.values()) {
    for (const s of platform.sources) cited.add(s);
    for (const q of questions) for (const s of q.sources) cited.add(s);
  }
  if (soc) for (const s of [soc.model.source, soc.model.licenceSource, ...soc.model.sources]) cited.add(s);
  if (aiRegister) for (const s of aiRegisterSources(aiRegister)) cited.add(s);
  const byPage = new Map<string, string>();
  for (const s of sources.values()) {
    if (!cited.has(s.id)) errors.push(`source ${s.id}: not cited by any question, framework or platform`);
    const key = pageKey(s.url);
    const twin = byPage.get(key);
    if (twin) errors.push(`source ${s.id}: same page as ${twin}`);
    else byPage.set(key, s.id);
  }
  const questionIds = new Set<string>();
  const assetIds = new Set<string>();
  for (const bundle of platforms.values()) errors.push(...checkPlatform(bundle, sources, frameworks, questionIds, assetIds, warnings));
  // E8 cross-check: every question tagged for the Essential Eight should map to at least one control in the ISM's
  // E8 profile for that level, so the two views of the same requirement agree. A gap warns, never fails: the
  // Essential Eight Maturity Model remains the source of truth and the question stands on its own. A release with no
  // E8 levels on any control (ASD's December 2026 ISM dropped them) has no profile to check against, so that is
  // reported once rather than as a gap on every tag.
  const hasE8Profile = [...frameworks.values()].some((f) => f.controls.some((c) => c.e8?.length));
  const tagged = [...platforms.values()].some(({ questions }) => questions.some((q) => q.e8.length));
  if (tagged && !hasE8Profile) warnings.push("e8: no framework control carries Essential Eight levels, so e8 tags were not cross-checked against an E8 profile");
  if (hasE8Profile)
    for (const { questions } of platforms.values())
      for (const q of questions)
        for (const tag of q.e8) {
          const level = `ML${tag.level}`;
          const mapped = q.refs.some((r) =>
            frameworks
              .get(r.framework)
              ?.controls.some((c) => c.id === r.ref && (c.e8 as string[] | undefined)?.includes(level)),
          );
          if (!mapped) warnings.push(`${q.id}: e8 ${tag.strategy} ${level} maps to no ISM control in the E8 ${level} profile`);
        }
  const essentials = [...frameworks.values()].filter((f) => f.essentials);
  for (const f of essentials) errors.push(...checkEssentialsFramework(f, frameworks.get(ISM_FRAMEWORK)));
  for (const { questions } of platforms.values()) for (const q of questions) checkEssentialsTags(q, essentials, errors, warnings);
  return { errors, warnings };
}

/** An Essentials chapter file: actions sit in known principles and domains, capability actions stay in GC or VR. */
function checkEssentialsFramework(f: Framework, ism: Framework | undefined): string[] {
  const errors: string[] = [];
  const meta = f.essentials!;
  const at = `framework ${f.id}`;
  const domains = new Map(meta.domains.map((d) => [d.id, d]));
  const principles = new Set(meta.principles.map((p) => p.id));
  const prefix = essentialsActionPrefix[meta.chapter];
  const pattern = meta.provisional ? new RegExp(`^${prefix}\\.[A-Z]{3}-\\d{2}\\.x\\d+$`) : new RegExp(`^${prefix}\\.[A-Z]{3}-\\d{2}\\.\\d+$`);
  const ismIds = new Set([...(ism?.controls.map((c) => c.id) ?? []), ...(ism?.withdrawn ?? []), ...(ism?.rescinded ?? [])]);
  for (const p of principles) if (!f.controls.some((c) => c.principle === p)) errors.push(`${at}: principle ${p} has no actions`);
  for (const c of f.controls) {
    const where = `${at}: ${c.id}`;
    if (!pattern.test(c.id)) errors.push(`${where}: id should match ${pattern.source}`);
    if (!c.principle || !principles.has(c.principle)) errors.push(`${where}: unknown principle ${c.principle}`);
    else if (!c.id.startsWith(`${prefix}.${c.principle}.`)) errors.push(`${where}: id doesn't match its principle ${c.principle}`);
    if (!c.domains?.length) errors.push(`${where}: applies to no domain`);
    const types = new Set<string>();
    for (const d of c.domains ?? []) {
      const domain = domains.get(d);
      if (!domain) errors.push(`${where}: unknown domain ${d}`);
      else types.add(domain.type);
    }
    if (types.size > 1) errors.push(`${where}: mixes capability and technical domains`);
    if (ism) for (const id of [...(c.evidence?.ism ?? []), ...(c.evidence?.e8 ?? [])]) if (!ismIds.has(id)) errors.push(`${where}: evidence ${id} is not in the ISM`);
  }
  return errors;
}

/**
 * A question's `essentials:` tags name real actions and only domains those actions apply to. When the question's ISM
 * refs are evidence ASD lists for an action the question isn't tagged with, and no reviewer has recorded why, warn:
 * ASD says to check controls "rather than assume they are equivalent", so the overlap is a prompt, not a mapping.
 */
function checkEssentialsTags(q: Question, chapters: Framework[], errors: string[], warnings: string[]): void {
  const actions = new Map(chapters.flatMap((f) => f.controls.map((c) => [c.id, c] as const)));
  const seen = new Set<string>();
  for (const t of q.essentials) {
    const where = `${q.id}: essentials ${t.action}`;
    if (seen.has(t.action)) errors.push(`${where}: tagged twice`);
    seen.add(t.action);
    const a = actions.get(t.action);
    if (!a) {
      errors.push(`${where}: unknown action`);
      continue;
    }
    for (const d of t.domains) if (!a.domains?.includes(d)) errors.push(`${where}: action doesn't apply to domain ${d}`);
  }
  if (q.essentialsReviewed) return;
  const ismRefs = new Set(q.refs.filter((r) => r.framework === ISM_FRAMEWORK).map((r) => r.ref));
  const it = chapters.find((f) => f.essentials?.chapter === "enterprise-it");
  const suggested = (it?.controls ?? []).filter((c) => !seen.has(c.id) && [...(c.evidence?.ism ?? []), ...(c.evidence?.e8 ?? [])].some((id) => ismRefs.has(id)));
  if (suggested.length) warnings.push(`${q.id}: ISM refs suggest Essentials ${suggested.map((c) => c.id).join(", ")}; tag them or record essentialsReviewed`);
}

function checkPlatform(
  { platform, assetTypes, questions }: PlatformBundle,
  sources: Catalogue["sources"],
  frameworks: Catalogue["frameworks"],
  questionIds: Set<string>,
  assetIds: Set<string>,
  warnings: string[],
): string[] {
  const errors: string[] = [];
  const at = `platform ${platform.id}`;
  const modules = new Set(platform.modules.map((m) => m.id));
  const domains = new Set(platform.domains.map((d) => d.id));
  const features = new Set(platform.licenceFeatures.map((f) => f.id));
  for (const src of platform.sources) if (!sources.has(src)) errors.push(`${at}: unknown source ${src}`);
  for (const t of platform.licenceTiers)
    for (const f of t.features) if (!features.has(f)) errors.push(`${at}: tier ${t.id} has unknown feature ${f}`);

  const localAssets = new Set<string>();
  for (const a of assetTypes) {
    if (assetIds.has(a.id)) errors.push(`${at}: duplicate asset type ${a.id}`);
    assetIds.add(a.id);
    localAssets.add(a.id);
    if (!modules.has(a.module)) errors.push(`${at}: asset ${a.id} unknown module ${a.module}`);
  }

  const covered = new Set<string>();
  for (const q of questions) {
    const where = `${at}: ${q.id}`;
    if (questionIds.has(q.id)) errors.push(`${where}: duplicate question id`);
    questionIds.add(q.id);
    if (!modules.has(q.module)) errors.push(`${where}: unknown module ${q.module}`);
    if (!domains.has(q.domain)) errors.push(`${where}: unknown domain ${q.domain}`);
    for (const a of q.appliesTo) {
      if (a === "*") localAssets.forEach((x) => covered.add(x));
      else if (!localAssets.has(a)) errors.push(`${where}: appliesTo unknown asset type ${a}`);
      else covered.add(a);
    }
    for (const l of q.licence) if (!features.has(l)) errors.push(`${where}: unknown licence feature ${l}`);
    for (const s of q.sources) if (!sources.has(s)) errors.push(`${where}: unknown source ${s}`);
    for (const r of q.refs) {
      const f = frameworks.get(r.framework);
      if (!f) errors.push(`${where}: unknown framework ${r.framework}`);
      else checkRef(where, f, r.ref, errors, warnings);
    }
  }
  for (const a of localAssets) if (!covered.has(a)) errors.push(`${at}: asset type ${a} has no questions`);
  return errors;
}

/** FNV-1a over UTF-16 code units. A change detector, not a security hash. */
function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * A digest of what the catalogue asks about: question, asset type, framework and source ids in a stable order.
 * It goes into every saved file so a later build can tell whether the questions have moved on since the assessor
 * last saved. It says "the content changed", not what changed.
 */
export function contentDigest(catalogue: Catalogue): string {
  const parts: string[] = [];
  for (const id of [...catalogue.sources.keys()].sort()) parts.push(`source:${id}`);
  for (const [id, f] of [...catalogue.frameworks].sort(([a], [b]) => a.localeCompare(b))) {
    parts.push(`framework:${id}:${f.controls.map((c) => c.id).join(",")}`);
  }
  for (const [id, b] of [...catalogue.platforms].sort(([a], [b]) => a.localeCompare(b))) {
    parts.push(`platform:${id}`);
    for (const a of b.assetTypes) parts.push(`asset:${a.id}`);
    for (const q of b.questions.slice().sort((x, y) => x.id.localeCompare(y.id))) {
      parts.push(`question:${q.id}:${q.licence.join(",")}:${q.sources.join(",")}`);
    }
  }
  for (const q of (catalogue.soc?.questions ?? []).slice().sort((x, y) => x.id.localeCompare(y.id))) parts.push(`soc:${q.id}`);
  return fnv1a64(parts.join("\n"));
}
