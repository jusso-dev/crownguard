import { severities, type Catalogue, type Question } from "../content/schema";
import { activeQuestions, answerValue, assessAll, effectiveAnswers, impactOf, isGap, isHighRisk, overallPosture, questionPlatform, questionsForJewel, type JewelRisk } from "./risk";
import { dayText, isIsoDate, localDay, type Answer } from "../format/vocab";
import type { Assessment, CrownJewel } from "../format/schema";

export const phases = ["0–30 days", "31–60 days", "61–90 days"] as const;
export type Phase = (typeof phases)[number];

export interface RoadmapItem {
  question: Question;
  answer: Answer | undefined;
  /** Weighted risk reduction across the crown jewels this control protects. */
  reduction: number;
  priority: number;
  jewels: CrownJewel[];
  phase: Phase;
  /** Who will close the gap, when someone is recorded. */
  owner?: string;
  /** The date it is due, as `YYYY-MM-DD`. An impossible date in a hand-edited file counts as no date. */
  due?: string;
}

/** A date field reports year 0026 while someone is still typing 2026, so anything this old is not a due date yet. */
const EARLIEST_DUE = "2000-01-01";

/** The owner and due date recorded against a control, tidied for display. Either can be missing. */
export function plannedFor(actions: Assessment["actions"], questionId: string): Pick<RoadmapItem, "owner" | "due"> {
  const plan = actions && Object.hasOwn(actions, questionId) ? actions[questionId] : undefined;
  const owner = plan?.owner?.trim();
  return { ...(owner ? { owner } : {}), ...(plan?.due && plan.due >= EARLIEST_DUE && isIsoDate(plan.due) ? { due: plan.due } : {}) };
}

/** The last day of a roadmap phase counted from `asAt`, as `YYYY-MM-DD` where the user is: 30, 60 or 90 days on. */
export function phaseDue(phase: Phase, asAt: Date): string {
  const days = 30 * (phases.indexOf(phase) + 1);
  return localDay(new Date(asAt.getFullYear(), asAt.getMonth(), asAt.getDate() + days));
}

/** Whether a due date has passed. An action due today isn't overdue until tomorrow, where the user is. */
export const isOverdue = (due: string | undefined, asAt: Date): boolean => due !== undefined && due < localDay(asAt);

/** Open actions past their due date, longest overdue first. */
export const overdueActions = (roadmap: RoadmapItem[], asAt: Date): RoadmapItem[] =>
  roadmap.filter((i) => isOverdue(i.due, asAt)).sort((a, b) => a.due!.localeCompare(b.due!) || a.question.id.localeCompare(b.question.id));

/** "Owner: Alex Chen · due 15 January 2027 (overdue)", "Due 15 January 2027", or an empty string when nothing is recorded. */
export function planText({ owner, due }: { owner?: string; due?: string }, overdue: Date | boolean): string {
  if (!due) return owner ? `Owner: ${owner}` : "";
  const when = `${dayText(due)}${(typeof overdue === "boolean" ? overdue : isOverdue(due, overdue)) ? " (overdue)" : ""}`;
  return owner ? `Owner: ${owner} · due ${when}` : `Due ${when}`;
}

const effortCost = { S: 1, M: 2, L: 3 } as const;
export const effortLabels = { S: "Small", M: "Medium", L: "Large" } as const satisfies Record<Question["effort"], string>;

const isCritical = (item: { question: Question }) => item.question.severity === "critical";

/**
 * Open gaps in the order to close them: critical ones first, then by risk removed for the effort. Without that first
 * step a broad medium control outranks a critical one, because the reduction adds up every crown jewel it touches, while
 * one open critical control is enough to hold a crown jewel's likelihood up (see `likelihoodRule`).
 *
 * `platformOf` names each question's platform, so a control only counts towards jewels on that platform.
 */
export function buildRoadmap(
  questions: Question[],
  jewels: CrownJewel[],
  answers: Record<string, Answer>,
  platformOf: (q: Question) => string | undefined,
  actions?: Assessment["actions"],
): RoadmapItem[] {
  const items = questions
    .filter((q) => isGap(answers[q.id]))
    .map((question) => {
      const answer = answers[question.id];
      const shortfall = 1 - (answerValue(answer) ?? 1);
      const protects = jewels.filter((j) => j.platform === platformOf(question) && questionsForJewel(j, [question]).length > 0);
      const impactSum = protects.reduce((sum, j) => sum + impactOf(j), 0) || 1;
      const reduction = severities[question.severity] * shortfall * impactSum;
      return { question, answer, reduction, priority: reduction / effortCost[question.effort], jewels: protects, ...plannedFor(actions, question.id) };
    })
    .sort((a, b) => Number(isCritical(b)) - Number(isCritical(a)) || b.priority - a.priority || a.question.id.localeCompare(b.question.id));

  const n = items.length;
  return items.map((item, i) => {
    const urgent = isCritical(item) && item.question.effort !== "L";
    const phase = phases[i < n / 3 || urgent ? 0 : i < (2 * n) / 3 ? 1 : 2];
    return { ...item, phase };
  });
}

/** The roadmap for an assessment: its open gaps on the selected platforms, in the order the report lists them. */
export function assessmentRoadmap(catalogue: Catalogue, assessment: Assessment): RoadmapItem[] {
  return buildRoadmap(
    activeQuestions(catalogue, assessment),
    assessment.jewels.filter((j) => assessment.platforms.includes(j.platform)),
    effectiveAnswers(assessment),
    questionPlatform(catalogue, assessment.platforms),
    assessment.actions,
  );
}

/** How many actions "the top of the roadmap" means on the Review step and in the executive summary. */
const TOP_ACTIONS = 5;

/**
 * What to do first. A question nobody has answered counts as a gap in the roadmap, but the next step is to answer it, not
 * to fix something that may already be in place.
 */
export const topActions = (roadmap: RoadmapItem[]) => roadmap.filter((i) => i.answer !== undefined).slice(0, TOP_ACTIONS);

export type FixScopeId = "top" | "30" | "60" | "all";

/**
 * The parts of the roadmap a user can project. A part holding exactly the same actions as an earlier one is left out,
 * such as "all" when only three actions are open. The actions are compared, not just how many there are: with a question
 * still to answer near the top, the first 30 days can hold five actions that aren't the top five.
 */
export function fixScopes(roadmap: RoadmapItem[]): { id: FixScopeId; items: RoadmapItem[] }[] {
  const scopes: { id: FixScopeId; items: RoadmapItem[] }[] = [
    { id: "top", items: topActions(roadmap) },
    { id: "30", items: roadmap.filter((i) => i.phase === phases[0]) },
    { id: "60", items: roadmap.filter((i) => i.phase !== phases[2]) },
    { id: "all", items: roadmap },
  ];
  const seen = new Set<string>();
  return scopes.filter(({ items }) => {
    const key = items.map((i) => i.question.id).join(" ");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface FixProjection {
  posture: { before: number | null; after: number | null };
  /** Crown jewels rated High or Extreme. */
  highRisks: { before: number; after: number };
  /** Every in-scope crown jewel, highest current risk first. */
  jewels: { before: JewelRisk; after: JewelRisk }[];
}

/**
 * The scores if these controls were fully in place and nothing else changed. It rescores a copy of the assessment with
 * the same engine, so a projection always matches what the user sees once they record the fix as Yes.
 */
export function projectFixes(catalogue: Catalogue, assessment: Assessment, questionIds: Iterable<string>): FixProjection {
  const answers = { ...assessment.answers };
  for (const id of questionIds) answers[id] = "yes";
  const fixed: Assessment = { ...assessment, answers };
  const before = assessAll(catalogue, assessment);
  // Matched by the jewel object, which both assessments share: a hand-edited file can repeat an id.
  const afterByJewel = new Map(assessAll(catalogue, fixed).map((r) => [r.jewel, r]));
  const jewels = before.map((r) => ({ before: r, after: afterByJewel.get(r.jewel) ?? r }));
  return {
    posture: { before: overallPosture(catalogue, assessment).score, after: overallPosture(catalogue, fixed).score },
    highRisks: {
      before: jewels.filter((j) => isHighRisk(j.before.band)).length,
      after: jewels.filter((j) => isHighRisk(j.after.band)).length,
    },
    jewels,
  };
}
