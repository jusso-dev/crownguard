import type { ImportMapping } from "../content/schema";
import { evidenceLimits, type Evidence } from "../format/schema";
import type { ScanStatus } from "../format/vocab";

export interface ScanReason {
  /** Every check passed, and the answer is still Partial because the checks see only part of the question. */
  partOnly: boolean;
  /** Sentences saying why the scan suggested what it did, and what it didn't look at. */
  lines: string[];
}

const COVERS_PART = "The checks passed, but they cover only part of this question, so a scan can't show Yes.";

/** Checks named before the rest are counted. */
const NAMED = 4;

/** ScubaGoggles ids end in a policy version (`GWS.GMAIL.7.3v1`), which changes without the check changing. */
const unversioned = (id: string) => id.replace(/v[\d.]+$/, "");

/**
 * Why the answer isn't a plain Yes or No. The suggestion was saved at import, but the mapping is today's, so where the
 * two no longer agree this says so instead of guessing.
 */
function outcome(suggested: Evidence["suggested"], has: (status: ScanStatus) => boolean, only: boolean, mapping: ImportMapping["mappings"][number]): string | undefined {
  const failNeedsReview = !!mapping.failIsInconclusive;
  if (!suggested) {
    if (has("fail") && failNeedsReview) return "These checks can fail when nothing is wrong, so a fail isn't read as No.";
    if (has("fail") || has("warning") || has("pass")) return "The checks gave a result, but crownguard didn't suggest an answer from it when this scan was imported.";
    return "None of these checks gave a clear pass or fail.";
  }
  if (suggested !== "partial") return undefined;
  if (only) return mapping.cap ? COVERS_PART : "The checks passed, but crownguard suggested only Partial when this scan was imported.";
  if (has("warning") || (has("fail") && !failNeedsReview)) return has("pass") ? "Some checks passed and others didn't." : "The checks found this only partly in place.";
  return has("fail")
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
  const statuses = new Set(evidence.checks.map((c) => c.status));
  const onlyPassed = statuses.size === 1 && statuses.has("pass");
  // The suggestion came from every result, but only this many are saved, so a full list may not show the reason.
  const cut = evidence.checks.length >= evidenceLimits.checks;
  const seen = new Set(evidence.checks.map((c) => unversioned(c.id)));
  const missing = cut ? [] : mapping.checks.filter((c) => !seen.has(unversioned(c)));
  const more = missing.length - NAMED;
  const why = cut
    ? `Only the first ${evidenceLimits.checks} results are kept here. The scan may have had more, and the suggestion took all of them into account.`
    : outcome(evidence.suggested, (status) => statuses.has(status), onlyPassed, mapping);
  return {
    partOnly: why === COVERS_PART,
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
