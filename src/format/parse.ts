import { assessmentSchema, formatIssues, knownKeys, SCHEMA_VERSION, type Assessment, type OrphanAnswer } from "./schema";
import { detectSchemaVersion, migrate } from "./migrations";

interface ParseNotice {
  kind: "info" | "warn";
  text: string;
}

type ParseResult =
  /** The file is current and valid. */
  | { kind: "ok"; assessment: Assessment; notices: ParseNotice[] }
  /** The file was written by a newer crownguard. `assessment` is only set when this build could still make sense of it. */
  | { kind: "newer"; schemaVersion: number; assessment?: Assessment; issues: string[]; notices: ParseNotice[] }
  /** The file isn't a crownguard assessment, or isn't one this build can read. */
  | { kind: "error"; message: string; issues: string[] };

interface ParseOptions {
  /**
   * Ids of every question in this build's catalogue. Answers that name a question outside this set are moved to
   * `orphans` and reported, so they survive into the next save instead of being quietly ignored. Omit to skip.
   */
  questionIds?: ReadonlySet<string>;
}


const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/**
 * Read a parsed `.crownguard.json`: migrate it forward, validate it, and report anything the user should know.
 *
 * This is the one place that turns untrusted JSON into an `Assessment`. The "Open file" flow, the autosave
 * rehydrate and the headless CLI all go through it, so a file behaves the same however it arrives.
 */
export function parseAssessment(raw: unknown, opts: ParseOptions = {}): ParseResult {
  const record = asRecord(raw);
  if (!record) return { kind: "error", message: "not a crownguard assessment", issues: [] };

  const from = detectSchemaVersion(record);
  if (from === undefined)
    return { kind: "error", message: "unrecognised format", issues: ["file: no schemaVersion (or version: 1)"] };

  const notices: ParseNotice[] = [];

  // A file from a newer crownguard is never rewritten or migrated: show what this build understands, read-only.
  if (from > SCHEMA_VERSION) {
    const ahead = assessmentSchema.safeParse(record);
    const issues = ahead.success ? [] : formatIssues(ahead.error.issues);
    return {
      kind: "newer",
      schemaVersion: from,
      assessment: ahead.success ? finish(ahead.data, record, opts.questionIds, notices) : undefined,
      issues,
      notices,
    };
  }

  const { raw: migrated, from: writtenAt } = migrate(record, from);
  const parsed = assessmentSchema.safeParse(migrated);
  if (!parsed.success) {
    const issues = formatIssues(parsed.error.issues);
    return {
      kind: "error",
      message: issues[0] ?? "unrecognised format",
      issues,
    };
  }
  if (writtenAt < SCHEMA_VERSION)
    notices.push({ kind: "info", text: `Opened a file saved in the older ${writtenAt} format and brought it up to schema ${SCHEMA_VERSION}.` });

  return { kind: "ok", assessment: finish(parsed.data, migrated, opts.questionIds, notices), notices };
}

/** Report unknown fields and move answers for questions this build no longer asks into `orphans`. */
function finish(
  assessment: Assessment,
  source: Record<string, unknown>,
  questionIds: ReadonlySet<string> | undefined,
  notices: ParseNotice[],
): Assessment {
  // `__proto__` never survives validation, so don't claim to have kept it. `constructor` and `prototype` do survive,
  // as plain fields, and are reported like any other.
  const unknown = Object.keys(source).filter((k) => !knownKeys.has(k) && k !== "__proto__");
  if (unknown.length)
    notices.push({
      kind: "warn",
      text: `Kept ${unknown.length} field${unknown.length === 1 ? "" : "s"} this version doesn't understand: ${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? "…" : ""}. Save the file only if you mean to keep them.`,
    });

  if (!questionIds) return assessment;
  const priorOrphans = assessment.orphans ?? {};
  const orphans: Record<string, OrphanAnswer> = { ...priorOrphans };
  const answers = { ...assessment.answers };
  const notes = { ...assessment.notes };
  const used = new Set(Object.keys(orphans));
  const mapped = new Map<string, string>();
  for (const k of Object.keys(orphans)) {
    const entry = orphans[k] as OrphanAnswer & { originalId?: unknown };
    mapped.set(typeof entry.originalId === "string" ? entry.originalId : k, k);
  }
  for (const id of [...Object.keys(answers), ...Object.keys(notes)]) {
    if (!questionIds.has(id) && id.length <= 80 && !Object.hasOwn(orphans, id)) used.add(id);
  }
  const orphanKeyFor = (id: string) => {
    const hit = mapped.get(id);
    if (hit) return hit;
    if (id.length <= 80 && !Object.hasOwn(orphans, id)) {
      mapped.set(id, id);
      used.add(id);
      return id;
    }
    let key = id.slice(0, 80);
    for (let n = 2; used.has(key); n++) {
      const suffix = `-${n}`;
      key = `${id.slice(0, 80 - suffix.length)}${suffix}`;
    }
    used.add(key);
    mapped.set(id, key);
    return key;
  };
  const setOwn = <T>(obj: Record<string, T>, key: string, value: T) => {
    if (key === "__proto__") Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
    else obj[key] = value;
  };
  const movedIds = new Set<string>();
  for (const id of Object.keys(answers)) {
    if (questionIds.has(id)) continue;
    const key = orphanKeyFor(id);
    const existing = Object.hasOwn(orphans, key) ? orphans[key] : undefined;
    let next: OrphanAnswer = { ...existing, answer: answers[id], ...(key !== id ? { originalId: id } : {}) };
    delete answers[id];
    if (Object.hasOwn(notes, id)) {
      next = { ...next, note: notes[id] };
      delete notes[id];
    }
    setOwn(orphans, key, next);
    movedIds.add(key);
  }
  for (const id of Object.keys(notes)) {
    if (questionIds.has(id)) continue;
    const key = orphanKeyFor(id);
    const existing = Object.hasOwn(orphans, key) ? orphans[key] : undefined;
    setOwn(orphans, key, { ...existing, note: notes[id], ...(key !== id ? { originalId: id } : {}) });
    delete notes[id];
    movedIds.add(key);
  }
  const moved = [...movedIds];
  if (moved.length)
    notices.push({
      kind: "warn",
      text: `${moved.length} saved answer${moved.length === 1 ? "" : "s"} refer${moved.length === 1 ? "s" : ""} to questions this version no longer asks (${moved.slice(0, 5).join(", ")}${moved.length > 5 ? "…" : ""}). They are kept in the file as orphans.`,
    });
  return Object.keys(orphans).length ? { ...assessment, answers, notes, orphans } : { ...assessment, answers, notes };
}

export type { Assessment, OrphanAnswer };
