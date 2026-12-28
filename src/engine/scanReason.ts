import type { ImportMapping } from "../content/schema";
import { evidenceLimits, type Evidence } from "../format/schema";

export interface ScanReason {
  /** Every check passed, and the answer is still Partial because the checks see only part of the question. */
  partOnly: boolean;
  /** Sentences saying why the scan suggested what it did, and what it didn't look at. */
  lines: string[];
}

/** Checks named before the rest are counted. */
const NAMED = 4;

/** ScubaGoggles ids end in a policy version (`GWS.GMAIL.7.3v1`), which changes without the check changing. */
const unversioned = (id: string) => id.replace(/v[\d.]+$/, "");

function outcome(partial: boolean, failIsInconclusive: boolean, partOnly: boolean, statuses: Set<string>, suggested: Evidence["suggested"]): string | undefined {
  if (!suggested)
    return failIsInconclusive && statuses.has("fail")
      ? "These checks can fail when nothing is wrong, so a fail isn't read as No."
      : "None of these checks gave a clear pass or fail.";
  if (!partial) return undefined;
  if (partOnly) return "The checks passed, but they cover only part of this question, so a scan can't show Yes.";
  if (statuses.has("warning") || (statuses.has("fail") && !failIsInconclusive)) return statuses.has("pass") ? "Some checks passed and others didn't." : "The checks found this only partly in place.";
  return statuses.has("fail")
    ? "Some checks passed. The ones that failed can fail when nothing is wrong, so they need checking by hand."
    : "Some checks passed, but the scan couldn't settle the others.";
}

/**
 * Why a scan suggested this answer, worked out from the mapping and the saved evidence, so nothing extra is stored and
 * an older file is explained too. Empty when this build has no mapping for the question.
 */
export function scanReason(imports: Iterable<ImportMapping>, questionId: string, evidence: Evidence): ScanReason {
  const mapping = [...imports].find((m) => m.name === evidence.source)?.mappings.find((m) => m.question === questionId);
  if (!mapping) return { partOnly: false, lines: [] };
  const statuses = new Set<string>(evidence.checks.map((c) => c.status));
  const partOnly = mapping.cap === "partial" && evidence.suggested === "partial" && statuses.size === 1 && statuses.has("pass");
  const seen = new Set(evidence.checks.map((c) => unversioned(c.id)));
  // A full list may have been cut to fit the saved file, so what's missing from it can't be known.
  const missing = evidence.checks.length < evidenceLimits.checks ? mapping.checks.filter((c) => !seen.has(unversioned(c))) : [];
  const more = missing.length - NAMED;
  const why = outcome(evidence.suggested === "partial", !!mapping.failIsInconclusive, partOnly, statuses, evidence.suggested);
  return {
    partOnly,
    lines: [
      ...(why ? [why] : []),
      `About these checks: ${mapping.rationale.trim()}`,
      ...(missing.length
        ? [
            `${missing.length} of the ${mapping.checks.length} checks for this question ${missing.length === 1 ? "wasn't" : "weren't"} in the scan: ${missing.slice(0, NAMED).join(", ")}${more > 0 ? ` and ${more} more` : ""}. A scan can leave out checks for services it didn't find or wasn't set to look at, so check that the answer covers every service in use.`,
          ]
        : []),
    ],
  };
}
