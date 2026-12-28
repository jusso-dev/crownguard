import type { Catalogue, Question, Severity } from "../content/schema";
import type { Assessment } from "../format/schema";
import { answerText, dayText, type Answer } from "../format/vocab";
import { aiRegisterSummary } from "./aiRegister";
import { e8Title, essentialEight } from "./maturity";
import { pct, pctChange } from "./percent";
import {
  activeQuestions,
  assessAll,
  bySeverity,
  effectiveAnswers,
  isGap,
  isHighRisk,
  isSatisfied,
  overallPosture,
  questionPlatform,
  riskScore,
  type Band,
  type JewelRisk,
} from "./risk";
import { isOverdue, plannedFor, planText } from "./roadmap";
import { socMaturity } from "./soc";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface JewelRiskSnapshot {
  impact: number;
  likelihood: number;
  score: number;
  band: Band;
  gaps: number;
}

export interface JewelDiff {
  id: string;
  name: string;
  platform: string;
  status: "regressed" | "improved" | "added" | "removed" | "unchanged";
  before?: JewelRiskSnapshot;
  after?: JewelRiskSnapshot;
  scoreDelta: number | null;
}

export interface ControlDiff {
  id: string;
  platform: string;
  domain: string;
  severity: Severity;
  question: string;
  before: Answer | undefined;
  after: Answer | undefined;
  change: "closed" | "improved" | "regressed" | "changed";
}

export interface E8Diff {
  strategy: string;
  title: string;
  before: number | null;
  after: number | null;
  delta: number | null;
}

export interface SocDomainDiff {
  id: string;
  name: string;
  before: number | null;
  after: number | null;
  delta: number | null;
}

export interface SocDiff {
  overallBefore: number | null;
  overallAfter: number | null;
  delta: number | null;
  domains: SocDomainDiff[];
}

export interface AiRegisterDiff {
  entriesBefore: number;
  entriesAfter: number;
  openGapsBefore: number;
  openGapsAfter: number;
  openGapsDelta: number;
  added: string[];
  removed: string[];
}

/** An action planned in the baseline that is still open, with its plan as it stands now. */
export interface OpenPlannedAction {
  id: string;
  platform: string;
  domain: string;
  severity: Severity;
  question: string;
  owner?: string;
  due?: string;
  overdue: boolean;
  /** Whichever of the baseline's owner and due date have changed since, as they were then. */
  was?: { owner?: string; due?: string };
}

/** What became of the open controls that had an owner or a due date in the baseline. */
export interface PlanDiff {
  planned: number;
  /** Ids of planned controls now in place or justified as not applicable. */
  closed: string[];
  /** Overdue first, then by due date. */
  open: OpenPlannedAction[];
  /** Ids no longer asked, such as when a platform or crown jewel was removed. */
  outOfScope: string[];
}

export interface AssessmentDiff {
  before: { org: string; updatedAt: string; platforms: string[] };
  after: { org: string; updatedAt: string; platforms: string[] };
  posture: { before: number | null; after: number | null; delta: number | null };
  confidence: { before: number | null; after: number | null; delta: number | null };
  highOrExtreme: { before: number; after: number; delta: number };
  jewels: JewelDiff[];
  controls: {
    closed: ControlDiff[];
    improved: ControlDiff[];
    regressed: ControlDiff[];
    changed: ControlDiff[];
  };
  e8: E8Diff[];
  /** Present when the baseline had planned any of its open controls. */
  plan?: PlanDiff;
  soc?: SocDiff;
  aiRegister?: AiRegisterDiff;
}

function snapshotOf(r: JewelRisk): JewelRiskSnapshot {
  return {
    impact: r.impact,
    likelihood: r.likelihood,
    score: r.score,
    band: r.band,
    gaps: r.gaps.length,
  };
}

function creditOf(answer: Answer | undefined): number {
  if (answer === "yes") return 1;
  if (answer === "partial") return 0.5;
  return 0;
}

const jewelOrder: Record<JewelDiff["status"], number> = {
  regressed: 0,
  improved: 1,
  added: 2,
  removed: 3,
  unchanged: 4,
};

/**
 * Compare an earlier baseline assessment with a later assessment to show posture movement, crown-jewel risk changes,
 * closed gaps, regressions, Essential Eight shifts, planned actions and optional SOC maturity / AI register deltas.
 * `asAt` decides which planned actions are overdue.
 */
export function diffAssessments(catalogue: Catalogue, before: Assessment, after: Assessment, asAt = new Date()): AssessmentDiff {
  const beforePosture = overallPosture(catalogue, before);
  const afterPosture = overallPosture(catalogue, after);
  const beforeRisks = assessAll(catalogue, before);
  const afterRisks = assessAll(catalogue, after);

  const beforeHigh = beforeRisks.filter((r) => isHighRisk(r.band)).length;
  const afterHigh = afterRisks.filter((r) => isHighRisk(r.band)).length;

  // Match crown jewels by exact id first so name fallback cannot steal a jewel that matches a later exact id.
  // Keep duplicate baseline IDs in per-ID queues so every baseline occurrence is retained and consumed at most once.
  const beforeJewelsById = new Map<string, number[]>();
  beforeRisks.forEach((r, idx) => {
    const queue = beforeJewelsById.get(r.jewel.id);
    if (queue) queue.push(idx);
    else beforeJewelsById.set(r.jewel.id, [idx]);
  });
  const consumedBefore = new Set<number>();
  const matchedBeforeForAfter = new Map<number, number>();
  // Pass 1a: exact id + platform + non-empty name matches first.
  afterRisks.forEach((ar, afterIdx) => {
    const queue = beforeJewelsById.get(ar.jewel.id);
    if (!queue || queue.length === 0) return;
    const targetName = ar.jewel.name.trim().toLowerCase();
    if (!targetName) return;
    const pickPos = queue.findIndex((beforeIdx) => {
      const candidate = beforeRisks[beforeIdx];
      return candidate.jewel.platform === ar.jewel.platform && candidate.jewel.name.trim().toLowerCase() === targetName;
    });
    if (pickPos < 0) return;
    const [beforeIdx] = queue.splice(pickPos, 1);
    consumedBefore.add(beforeIdx);
    matchedBeforeForAfter.set(afterIdx, beforeIdx);
  });
  // Pass 1b: remaining exact id matches.
  afterRisks.forEach((ar, afterIdx) => {
    if (matchedBeforeForAfter.has(afterIdx)) return;
    const queue = beforeJewelsById.get(ar.jewel.id);
    if (!queue || queue.length === 0) return;
    const beforeIdx = queue.shift()!;
    consumedBefore.add(beforeIdx);
    matchedBeforeForAfter.set(afterIdx, beforeIdx);
  });
  const jewels: JewelDiff[] = [];

  afterRisks.forEach((ar, afterIdx) => {
    let br: JewelRisk | undefined;
    const reservedIdx = matchedBeforeForAfter.get(afterIdx);
    if (reservedIdx !== undefined) {
      br = beforeRisks[reservedIdx];
    } else {
      const targetName = ar.jewel.name.trim().toLowerCase();
      if (targetName) {
        const matchIdx = beforeRisks.findIndex(
          (candidate, idx) =>
            !consumedBefore.has(idx) &&
            candidate.jewel.platform === ar.jewel.platform &&
            candidate.jewel.name.trim().toLowerCase() === targetName,
        );
        if (matchIdx >= 0) {
          consumedBefore.add(matchIdx);
          br = beforeRisks[matchIdx];
        }
      }
    }
    if (br) {
      const scoreDelta = ar.score - br.score;
      const status = scoreDelta > 0 ? "regressed" : scoreDelta < 0 ? "improved" : "unchanged";
      jewels.push({
        id: ar.jewel.id,
        name: ar.jewel.name,
        platform: ar.jewel.platform,
        status,
        before: snapshotOf(br),
        after: snapshotOf(ar),
        scoreDelta,
      });
    } else {
      jewels.push({
        id: ar.jewel.id,
        name: ar.jewel.name,
        platform: ar.jewel.platform,
        status: "added",
        after: snapshotOf(ar),
        scoreDelta: null,
      });
    }
  });
  beforeRisks.forEach((br, idx) => {
    if (consumedBefore.has(idx)) return;
    jewels.push({
      id: br.jewel.id,
      name: br.jewel.name,
      platform: br.jewel.platform,
      status: "removed",
      before: snapshotOf(br),
      scoreDelta: null,
    });
  });
  jewels.sort(
    (a, b) =>
      jewelOrder[a.status] - jewelOrder[b.status] ||
      Math.abs(b.scoreDelta ?? 0) - Math.abs(a.scoreDelta ?? 0) ||
      a.name.localeCompare(b.name),
  );

  // Control answer changes across active questions in either assessment.
  const beforeQuestions = activeQuestions(catalogue, before);
  const afterQuestions = activeQuestions(catalogue, after);
  const beforeActiveIds = new Set(beforeQuestions.map((q) => q.id));
  const afterActiveIds = new Set(afterQuestions.map((q) => q.id));
  const allPlatforms = [...new Set([...before.platforms, ...after.platforms])];
  const platformOf = questionPlatform(catalogue, allPlatforms);
  const questionMap = new Map<string, Question>();
  for (const q of [...afterQuestions, ...beforeQuestions]) {
    if (!questionMap.has(q.id)) questionMap.set(q.id, q);
  }
  const beforeEff = effectiveAnswers(before);
  const afterEff = effectiveAnswers(after);

  const closed: ControlDiff[] = [];
  const improved: ControlDiff[] = [];
  const regressed: ControlDiff[] = [];
  const changed: ControlDiff[] = [];

  for (const q of [...questionMap.values()].sort(bySeverity)) {
    const bAns = beforeEff[q.id];
    const aAns = afterEff[q.id];
    if (bAns === aAns) continue;
    const inBefore = beforeActiveIds.has(q.id);
    const inAfter = afterActiveIds.has(q.id);
    const wasGap = isGap(bAns);
    const nowGap = isGap(aAns);
    let change: ControlDiff["change"];
    if (!inBefore || !inAfter) {
      // A control entering or leaving scope is a scope change, not a closed gap or regression.
      change = "changed";
    } else if (wasGap && !nowGap) {
      change = "closed";
    } else if (!wasGap && nowGap) {
      change = "regressed";
    } else if (wasGap && nowGap) {
      const bCred = creditOf(bAns);
      const aCred = creditOf(aAns);
      change = aCred > bCred ? "improved" : aCred < bCred ? "regressed" : "changed";
    } else {
      change = "changed";
    }
    const item: ControlDiff = {
      id: q.id,
      platform: platformOf(q) ?? "",
      domain: q.domain,
      severity: q.severity,
      question: q.question,
      before: bAns,
      after: aAns,
      change,
    };
    if (change === "closed") closed.push(item);
    else if (change === "improved") improved.push(item);
    else if (change === "regressed") regressed.push(item);
    else changed.push(item);
  }

  // Essential Eight level comparison.
  const beforeE8 = new Map(essentialEight(beforeQuestions, beforeEff).map((r) => [r.strategy, r.level]));
  const afterE8 = new Map(essentialEight(afterQuestions, afterEff).map((r) => [r.strategy, r.level]));
  const e8Strategies = [...new Set([...afterE8.keys(), ...beforeE8.keys()])];
  const e8: E8Diff[] = e8Strategies
    .map((strategy) => {
      const b = beforeE8.get(strategy) ?? null;
      const a = afterE8.get(strategy) ?? null;
      return {
        strategy,
        title: e8Title(catalogue, strategy),
        before: b,
        after: a,
        delta: b !== null && a !== null ? a - b : null,
      };
    })
    .filter((row) => row.before !== null || row.after !== null);

  // Optional SOC maturity comparison.
  let soc: SocDiff | undefined;
  if (catalogue.soc && (before.soc || after.soc)) {
    const bSoc = before.soc ? socMaturity(catalogue.soc.model, catalogue.soc.questions, before.soc) : undefined;
    const aSoc = after.soc ? socMaturity(catalogue.soc.model, catalogue.soc.questions, after.soc) : undefined;
    const bDomains = new Map((bSoc?.domains ?? []).map((d) => [d.id, d]));
    const aDomains = new Map((aSoc?.domains ?? []).map((d) => [d.id, d]));
    const ids = [...new Set([...aDomains.keys(), ...bDomains.keys()])];
    const overallBefore = bSoc?.overall ?? null;
    const overallAfter = aSoc?.overall ?? null;
    soc = {
      overallBefore,
      overallAfter,
      delta: overallBefore !== null && overallAfter !== null ? round2(overallAfter - overallBefore) : null,
      domains: ids.map((id) => {
        const bd = bDomains.get(id);
        const ad = aDomains.get(id);
        const bVal = bd?.maturity ?? null;
        const aVal = ad?.maturity ?? null;
        return {
          id,
          name: ad?.name ?? bd?.name ?? id,
          before: bVal,
          after: aVal,
          delta: bVal !== null && aVal !== null ? round2(aVal - bVal) : null,
        };
      }),
    };
  }

  // Optional AI register comparison.
  let aiRegister: AiRegisterDiff | undefined;
  if (before.aiRegister?.entries.length || after.aiRegister?.entries.length) {
    const bSummary = aiRegisterSummary(catalogue, before, beforeRisks);
    const aSummary = aiRegisterSummary(catalogue, after, afterRisks);
    const bEntries = before.aiRegister?.entries ?? [];
    const aEntries = after.aiRegister?.entries ?? [];
    // Reserve exact-id matches first (retaining duplicate baseline IDs separately), then match remaining entries
    // one-to-one by non-empty case-insensitive name.
    const beforeAiById = new Map<string, number[]>();
    bEntries.forEach((e, idx) => {
      const queue = beforeAiById.get(e.id);
      if (queue) queue.push(idx);
      else beforeAiById.set(e.id, [idx]);
    });
    const consumedBeforeAi = new Set<number>();
    const matchedAfterAi = new Set<number>();
    aEntries.forEach((ae, afterIdx) => {
      const queue = beforeAiById.get(ae.id);
      if (!queue || queue.length === 0) return;
      const target = ae.name.trim().toLowerCase();
      if (!target) return;
      const pickPos = queue.findIndex((beforeIdx) => bEntries[beforeIdx].name.trim().toLowerCase() === target);
      if (pickPos < 0) return;
      const [beforeIdx] = queue.splice(pickPos, 1);
      consumedBeforeAi.add(beforeIdx);
      matchedAfterAi.add(afterIdx);
    });
    aEntries.forEach((ae, afterIdx) => {
      if (matchedAfterAi.has(afterIdx)) return;
      const queue = beforeAiById.get(ae.id);
      if (!queue || queue.length === 0) return;
      const beforeIdx = queue.shift()!;
      consumedBeforeAi.add(beforeIdx);
      matchedAfterAi.add(afterIdx);
    });
    const added: string[] = [];
    aEntries.forEach((ae, afterIdx) => {
      if (matchedAfterAi.has(afterIdx)) return;
      const target = ae.name.trim().toLowerCase();
      if (target) {
        const matchIdx = bEntries.findIndex((be, idx) => !consumedBeforeAi.has(idx) && be.name.trim().toLowerCase() === target);
        if (matchIdx >= 0) {
          consumedBeforeAi.add(matchIdx);
          return;
        }
      }
      added.push(ae.name.trim() || ae.id);
    });
    const removed = bEntries.filter((_, idx) => !consumedBeforeAi.has(idx)).map((be) => be.name.trim() || be.id);
    aiRegister = {
      entriesBefore: bEntries.length,
      entriesAfter: aEntries.length,
      openGapsBefore: bSummary.openGaps,
      openGapsAfter: aSummary.openGaps,
      openGapsDelta: aSummary.openGaps - bSummary.openGaps,
      added,
      removed,
    };
  }

  // What became of the actions planned in the baseline: only controls that were open then can have been planned.
  const plannedBefore = beforeQuestions.flatMap((q) => {
    const plan = plannedFor(before.actions, q.id);
    return isGap(beforeEff[q.id]) && (plan.owner || plan.due) ? [{ q, plan }] : [];
  });
  const plan: PlanDiff | undefined = plannedBefore.length ? { planned: plannedBefore.length, closed: [], open: [], outOfScope: [] } : undefined;
  for (const { q, plan: earlier } of plan ? plannedBefore : []) {
    if (!afterActiveIds.has(q.id)) plan!.outOfScope.push(q.id);
    else if (isSatisfied(afterEff[q.id])) plan!.closed.push(q.id);
    else {
      // The plan as it stands now. An assessment started afresh has none, so the baseline's still counts.
      const now = plannedFor(after.actions, q.id);
      // Plans for other controls mean this one's was cleared, not that it was never carried over.
      const current = now.owner || now.due || after.actions ? now : earlier;
      const was = {
        ...(earlier.owner && earlier.owner !== current.owner ? { owner: earlier.owner } : {}),
        ...(earlier.due && earlier.due !== current.due ? { due: earlier.due } : {}),
      };
      plan!.open.push({
        id: q.id,
        platform: platformOf(q) ?? "",
        domain: q.domain,
        severity: q.severity,
        question: q.question,
        ...current,
        overdue: isOverdue(current.due, asAt),
        ...(Object.keys(was).length ? { was } : {}),
      });
    }
  }
  plan?.open.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.id.localeCompare(b.id));

  const beforeConf = beforePosture.score === null ? null : beforePosture.confidence;
  const afterConf = afterPosture.score === null ? null : afterPosture.confidence;

  return {
    before: { org: before.org.name, updatedAt: before.updatedAt, platforms: [...before.platforms] },
    after: { org: after.org.name, updatedAt: after.updatedAt, platforms: [...after.platforms] },
    posture: {
      before: beforePosture.score,
      after: afterPosture.score,
      delta: beforePosture.score !== null && afterPosture.score !== null ? round2(afterPosture.score - beforePosture.score) : null,
    },
    confidence: {
      before: beforeConf,
      after: afterConf,
      delta: beforeConf !== null && afterConf !== null ? round2(afterConf - beforeConf) : null,
    },
    highOrExtreme: {
      before: beforeHigh,
      after: afterHigh,
      delta: afterHigh - beforeHigh,
    },
    jewels,
    controls: { closed, improved, regressed, changed },
    e8,
    ...(plan ? { plan } : {}),
    ...(soc ? { soc } : {}),
    ...(aiRegister ? { aiRegister } : {}),
  };
}

const signedNum = (n: number, decimals = 0) => (n > 0 ? `+${n.toFixed(decimals)}` : n.toFixed(decimals));

/** Put back: due later than the baseline said, or with no due date any more. */
const putBack = (a: OpenPlannedAction) => a.was?.due !== undefined && (a.due === undefined || a.due > a.was.due);

/** "was due 20 December 2026", "was with Priya Nair, due 20 December 2026", or an empty string when nothing changed. */
export function wasText({ was }: OpenPlannedAction): string {
  if (!was) return "";
  return `was ${[was.owner && `with ${was.owner}`, was.due && `due ${dayText(was.due)}`].filter(Boolean).join(", ")}`;
}

/** An open action's plan now, and what it was: "Owner: Sam Lee · due 28 February 2027 (was due 20 December 2026)". */
export const openPlanText = (a: OpenPlannedAction) => [planText(a, a.overdue), wasText(a) && `(${wasText(a)})`].filter(Boolean).join(" ");

/** "Of 5 actions planned in the earlier assessment, 2 are closed, 2 are still open (1 overdue, 1 put back) and 1 is no longer in scope." */
export function planSummary(plan: PlanDiff): string {
  const are = (n: number) => `${n} ${n === 1 ? "is" : "are"}`;
  const overdue = plan.open.filter((a) => a.overdue).length;
  const later = plan.open.filter(putBack).length;
  const notes = [overdue && `${overdue} overdue`, later && `${later} put back`].filter(Boolean);
  const parts = [
    `${are(plan.closed.length)} closed`,
    `${are(plan.open.length)} still open${notes.length ? ` (${notes.join(", ")})` : ""}`,
    ...(plan.outOfScope.length ? [`${are(plan.outOfScope.length)} no longer in scope`] : []),
  ];
  return `Of ${plan.planned} action${plan.planned === 1 ? "" : "s"} planned in the earlier assessment, ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}.`;
}

/** Gaps closed by deciding a control doesn't apply, rather than by putting it in place. */
export const closedAsNa = (diff: AssessmentDiff) => diff.controls.closed.filter((c) => c.after === "na").length;

const closedText = (diff: AssessmentDiff) => {
  const na = closedAsNa(diff);
  return `${diff.controls.closed.length} closed${na ? ` (${na} by marking ${na === 1 ? "it" : "them"} N/A)` : ""}`;
};

/** Human-readable plain-text summary for `cg diff --format text`. */
export function formatDiffText(diff: AssessmentDiff): string {
  const lines: string[] = [];
  const label = diff.after.org || diff.before.org || "Assessment";
  lines.push(`${label} comparison`);
  lines.push(
    `  Posture: ${pct(diff.posture.before, "n/a")} -> ${pct(diff.posture.after, "n/a")} (${pctChange(diff.posture.before, diff.posture.after)})`,
  );
  lines.push(
    `  Confidence: ${pct(diff.confidence.before, "n/a")} -> ${pct(diff.confidence.after, "n/a")} (${pctChange(diff.confidence.before, diff.confidence.after)})`,
  );
  lines.push(
    `  High or extreme risks: ${diff.highOrExtreme.before} -> ${diff.highOrExtreme.after} (${signedNum(diff.highOrExtreme.delta)})`,
  );
  lines.push(
    `  Controls: ${closedText(diff)}, ${diff.controls.improved.length} improved, ${diff.controls.regressed.length} regressed, ${diff.controls.changed.length} other changes`,
  );

  const changedJewels = diff.jewels.filter((j) => j.status !== "unchanged");
  if (changedJewels.length) {
    lines.push("  Crown jewels:");
    for (const j of changedJewels) {
      if (j.status === "added" && j.after) {
        lines.push(`    + ${j.name}: ${j.after.band} (${riskScore(j.after.score)})`);
      } else if (j.status === "removed" && j.before) {
        lines.push(`    - ${j.name}: was ${j.before.band} (${riskScore(j.before.score)})`);
      } else if (j.before && j.after) {
        lines.push(
          `    ${j.name}: ${j.before.band} ${riskScore(j.before.score)} -> ${j.after.band} ${riskScore(j.after.score)} (${signedNum(j.scoreDelta ?? 0)})`,
        );
      }
    }
  }

  const changedE8 = diff.e8.filter((r) => r.before !== r.after);
  if (changedE8.length) {
    lines.push("  Essential Eight:");
    for (const r of changedE8) {
      const bText = r.before === null ? "n/a" : `ML${r.before}`;
      const aText = r.after === null ? "n/a" : `ML${r.after}`;
      lines.push(`    ${r.title}: ${bText} -> ${aText}`);
    }
  }

  if (diff.soc) {
    const bSoc = diff.soc.overallBefore === null ? "Not assessed" : diff.soc.overallBefore.toFixed(2);
    const aSoc = diff.soc.overallAfter === null ? "Not assessed" : diff.soc.overallAfter.toFixed(2);
    lines.push(
      `  SOC maturity: ${bSoc} -> ${aSoc}${diff.soc.delta !== null ? ` (${signedNum(diff.soc.delta, 2)})` : ""}`,
    );
  }

  if (diff.aiRegister) {
    lines.push(
      `  AI register: ${diff.aiRegister.entriesBefore} -> ${diff.aiRegister.entriesAfter} use cases, open gaps ${diff.aiRegister.openGapsBefore} -> ${diff.aiRegister.openGapsAfter} (${signedNum(diff.aiRegister.openGapsDelta)})`,
    );
  }

  if (diff.plan) {
    lines.push(`  ${planSummary(diff.plan)}`);
    for (const a of diff.plan.open.slice(0, 10)) lines.push(`    ${a.id} (${a.severity}): ${openPlanText(a)} (${a.question})`);
    if (diff.plan.open.length > 10) lines.push(`    ... and ${diff.plan.open.length - 10} more`);
  }

  if (diff.controls.closed.length) {
    lines.push("  Closed gaps:");
    for (const c of diff.controls.closed.slice(0, 10)) lines.push(`    ${c.id} (${c.severity}): ${answerText(c.before)} -> ${answerText(c.after)} (${c.question})`);
    if (diff.controls.closed.length > 10) lines.push(`    ... and ${diff.controls.closed.length - 10} more`);
  }

  if (diff.controls.improved.length) {
    lines.push("  Improved, still open:");
    for (const c of diff.controls.improved.slice(0, 10)) lines.push(`    ${c.id} (${c.severity}): ${answerText(c.before)} -> ${answerText(c.after)} (${c.question})`);
    if (diff.controls.improved.length > 10) lines.push(`    ... and ${diff.controls.improved.length - 10} more`);
  }

  if (diff.controls.regressed.length) {
    lines.push("  Regressed controls:");
    for (const c of diff.controls.regressed.slice(0, 10)) {
      lines.push(`    ${c.id} (${c.severity}): ${answerText(c.before)} -> ${answerText(c.after)} (${c.question})`);
    }
    if (diff.controls.regressed.length > 10) {
      lines.push(`    ... and ${diff.controls.regressed.length - 10} more`);
    }
  }

  return lines.join("\n");
}

const mdCell = (value: string) => value.replace(/\r?\n+/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").trim();

/** Markdown summary for `cg diff --format markdown` and browser comparison downloads. */
export function formatDiffMarkdown(diff: AssessmentDiff): string {
  const lines: string[] = [];
  const label = diff.after.org || diff.before.org || "Assessment";
  lines.push(`# ${mdCell(label)} assessment comparison`);
  lines.push("");
  lines.push("| Metric | Baseline | Current | Change |");
  lines.push("| --- | --- | --- | --- |");
  lines.push(
    `| Control posture | ${pct(diff.posture.before, "n/a")} | ${pct(diff.posture.after, "n/a")} | ${pctChange(diff.posture.before, diff.posture.after)} |`,
  );
  lines.push(
    `| Confidence | ${pct(diff.confidence.before, "n/a")} | ${pct(diff.confidence.after, "n/a")} | ${pctChange(diff.confidence.before, diff.confidence.after)} |`,
  );
  lines.push(
    `| High or extreme risks | ${diff.highOrExtreme.before} | ${diff.highOrExtreme.after} | ${signedNum(diff.highOrExtreme.delta)} |`,
  );
  lines.push(
    `| Control changes | - | - | ${closedText(diff)}, ${diff.controls.improved.length} improved, ${diff.controls.regressed.length} regressed, ${diff.controls.changed.length} other |`,
  );

  const changedJewels = diff.jewels.filter((j) => j.status !== "unchanged");
  if (changedJewels.length) {
    lines.push("");
    lines.push("## Crown-jewel risk movement");
    lines.push("");
    lines.push("| Crown jewel | Baseline | Current | Change |");
    lines.push("| --- | --- | --- | --- |");
    for (const j of changedJewels) {
      const before = j.before ? `${j.before.band} (${riskScore(j.before.score)})` : "Not present";
      const after = j.after ? `${j.after.band} (${riskScore(j.after.score)})` : "Removed";
      const change =
        j.status === "added"
          ? "Added"
          : j.status === "removed"
            ? "Removed"
            : `${signedNum(j.scoreDelta ?? 0)} (${j.status})`;
      lines.push(`| ${mdCell(j.name)} | ${before} | ${after} | ${change} |`);
    }
  }

  const changedE8 = diff.e8.filter((r) => r.before !== r.after);
  if (changedE8.length) {
    lines.push("");
    lines.push("## Essential Eight changes (indicative)");
    lines.push("");
    lines.push("| Strategy | Baseline | Current |");
    lines.push("| --- | --- | --- |");
    for (const r of changedE8) {
      lines.push(`| ${mdCell(r.title)} | ${r.before === null ? "n/a" : `ML${r.before}`} | ${r.after === null ? "n/a" : `ML${r.after}`} |`);
    }
  }

  if (diff.soc) {
    const bSoc = diff.soc.overallBefore === null ? "Not assessed" : diff.soc.overallBefore.toFixed(2);
    const aSoc = diff.soc.overallAfter === null ? "Not assessed" : diff.soc.overallAfter.toFixed(2);
    lines.push("");
    lines.push("## SOC maturity movement");
    lines.push("");
    lines.push(`Overall maturity: **${bSoc}** -> **${aSoc}**${diff.soc.delta !== null ? ` (${signedNum(diff.soc.delta, 2)})` : ""}`);
    if (diff.soc.domains.length) {
      lines.push("");
      lines.push("| Domain | Baseline | Current | Change |");
      lines.push("| --- | --- | --- | --- |");
      for (const d of diff.soc.domains) {
        lines.push(
          `| ${mdCell(d.name)} | ${d.before === null ? "Not assessed" : d.before.toFixed(2)} | ${d.after === null ? "Not assessed" : d.after.toFixed(2)} | ${d.delta === null ? "n/a" : signedNum(d.delta, 2)} |`,
        );
      }
    }
  }

  if (diff.aiRegister) {
    lines.push("");
    lines.push("## AI register changes");
    lines.push("");
    lines.push(
      `- Use cases: ${diff.aiRegister.entriesBefore} -> ${diff.aiRegister.entriesAfter} (+${diff.aiRegister.added.length} / -${diff.aiRegister.removed.length})`,
    );
    lines.push(
      `- Open readiness gaps: ${diff.aiRegister.openGapsBefore} -> ${diff.aiRegister.openGapsAfter} (${signedNum(diff.aiRegister.openGapsDelta)})`,
    );
    if (diff.aiRegister.added.length) lines.push(`- Added: ${diff.aiRegister.added.map(mdCell).join(", ")}`);
    if (diff.aiRegister.removed.length) lines.push(`- Removed: ${diff.aiRegister.removed.map(mdCell).join(", ")}`);
  }

  if (diff.plan) {
    lines.push("");
    lines.push("## Planned actions");
    lines.push("");
    lines.push(planSummary(diff.plan));
    if (diff.plan.open.length) {
      lines.push("");
      lines.push("| Still open | Owner | Due |");
      lines.push("| --- | --- | --- |");
      for (const a of diff.plan.open) {
        const due = `${a.due ? `${dayText(a.due)}${a.overdue ? " (overdue)" : ""}` : "Not set"}${a.was?.due ? `, was ${dayText(a.was.due)}` : ""}`;
        const owner = `${a.owner ? mdCell(a.owner) : "Not set"}${a.was?.owner ? `, was ${mdCell(a.was.owner)}` : ""}`;
        lines.push(`| \`${a.id}\` ${mdCell(a.question)} | ${owner} | ${due} |`);
      }
    }
  }

  if (diff.controls.regressed.length) {
    lines.push("");
    lines.push(`## Regressed controls (${diff.controls.regressed.length})`);
    lines.push("");
    for (const c of diff.controls.regressed) {
      lines.push(`- \`${c.id}\` (${c.severity}): ${answerText(c.before)} -> ${answerText(c.after)} (${mdCell(c.question)})`);
    }
  }

  if (diff.controls.closed.length) {
    lines.push("");
    lines.push(`## Closed gaps (${diff.controls.closed.length})`);
    lines.push("");
    for (const c of diff.controls.closed) {
      lines.push(`- \`${c.id}\` (${c.severity}): ${answerText(c.before)} -> ${answerText(c.after)} (${mdCell(c.question)})`);
    }
  }

  if (diff.controls.improved.length) {
    lines.push("");
    lines.push(`## Improved, still open (${diff.controls.improved.length})`);
    lines.push("");
    for (const c of diff.controls.improved) {
      lines.push(`- \`${c.id}\` (${c.severity}): ${answerText(c.before)} -> ${answerText(c.after)} (${mdCell(c.question)})`);
    }
  }

  return lines.join("\n");
}
