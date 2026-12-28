import type { SocModel, SocQuestion } from "../content/schema";
import { socScaleTop, type SocAnswer, type SocRating } from "../format/vocab";
import type { SocTargets, SocWorkbookImport } from "../format/schema";

interface SocInput {
  answers: Record<string, SocAnswer>;
  /** Technology and service aspects left out of scoring. */
  outOfScope: string[];
  targets?: SocTargets;
  /** Exact scores imported from an official SOC-CMM Excel workbook (.xlsx). */
  workbook?: SocWorkbookImport;
}

interface SocAspectResult {
  id: string;
  name: string;
  domain: string;
  inScope: boolean;
  /** Mean maturity rating, 0-5, or null when out of scope. */
  maturity: number | null;
  /** Mean capability rating, 0-3, or null when out of scope or not rated for capability. */
  capability: number | null;
  /** Questions given a valid answer: a rating the question takes, or Unknown. */
  answered: number;
  unknown: number;
  total: number;
  /** Why a score of 0 isn't a rating of 0, for each kind of question nobody rated. Never set for a workbook. */
  unrated?: { maturity?: Unrated; capability?: Unrated };
}

interface SocDomainResult {
  id: string;
  name: string;
  /** Mean of the in-scope aspect maturities, or null when every aspect is out of scope. */
  maturity: number | null;
  /** Mean of the in-scope aspect capabilities (capability domains only). */
  capability: number | null;
  target: { maturity: number; capability?: number };
  aspects: SocAspectResult[];
}

interface SocPriority {
  aspect: SocAspectResult;
  domain: string;
  kind: "maturity" | "capability";
  score: number;
  target: number;
  gap: number;
  /** The aspect's lowest-rated question of this kind (when mapped to crownguard's catalogue). */
  question?: SocQuestion;
  rating: SocAnswer | undefined;
  unrated?: Unrated;
  /** What reaching the target looks like. The next level up can still be a poor place to be, so it isn't the advice. */
  aim?: { level: number; name: string; description: string };
}

export interface SocResult {
  domains: SocDomainResult[];
  /** Mean of the assessed domain maturities. Indicative only: SOC-CMM itself reports no single score. */
  overall: number | null;
  overallTarget: number;
  answered: number;
  unknown: number;
  total: number;
  /** Share of in-scope questions given a rating rather than Unknown or no answer. */
  confidence: number;
  /** In-scope aspects below their domain's maturity target, largest gap first. */
  priorities: SocPriority[];
  /** In-scope aspects below their domain's capability target, largest gap first. */
  capabilityGaps: SocPriority[];
}

/** Two decimals, as SOC-CMM keeps; scores are never rounded to a whole level. */
const two = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const mean = (xs: (number | null)[]) => {
  const ns = xs.filter((x): x is number => x !== null);
  return ns.length ? two(ns.reduce((n, x) => n + x, 0) / ns.length) : null;
};

const maxRating = (q: SocQuestion) => socScaleTop[q.kind];

/** True for a rating the question takes; Unknown and out-of-range answers (say 5 on a 0-3 question) are not. */
export const isRating = (q: SocQuestion, answer: SocAnswer | undefined): answer is SocRating =>
  typeof answer === "number" && Number.isInteger(answer) && answer >= 0 && answer <= maxRating(q);

/** Both score 0, but nobody said the practice doesn't exist, so neither is reported as the bottom level. */
export type Unrated = "Unknown" | "Not answered";

/** Why none of these questions gives a rating, or undefined when one does. */
const unratedOf = (qs: SocQuestion[], answers: Record<string, SocAnswer>): Unrated | undefined => {
  if (!qs.length || qs.some((q) => isRating(q, answers[q.id]))) return undefined;
  return qs.some((q) => answers[q.id] === "unknown") ? "Unknown" : "Not answered";
};

/** "answered Unknown, scored 0", for a sentence. */
export const unratedText = (unrated: Unrated) => `${unrated === "Unknown" ? "answered Unknown" : "not answered"}, scored 0`;

/** What to do about a gap nobody rated, before any advice about closing it. */
export const firstStep: Record<Unrated, string> = {
  Unknown: "Find out first: this was answered Unknown.",
  "Not answered": "Rate it first: this question wasn't answered.",
};

/** The rating a question scores: Unknown, unanswered and out-of-range answers all score 0. */
const ratingOf = (q: SocQuestion, answer: SocAnswer | undefined): number => (isRating(q, answer) ? answer : 0);

/** Level whose name describes a score: the floor of the score, so 2.6 is level 2, never rounded up. */
export function levelFor<L extends { level: number }>(scale: L[], score: number): L {
  return scale[Math.max(0, Math.min(scale.length - 1, Math.floor(score + 1e-9)))];
}

/** The name of the level a score falls in, or why there isn't one when none of the aspects behind a 0 was rated. */
export function levelName(model: SocModel, kind: SocQuestion["kind"], score: number, aspects: SocAspectResult[]): string {
  const scored = aspects.filter((a) => a[kind] !== null);
  if (score === 0 && scored.length && scored.every((a) => a.unrated?.[kind])) return scored.some((a) => a.unrated?.[kind] === "Unknown") ? "Unknown" : "Not answered";
  return levelFor<{ level: number; name: string }>(model.scales[kind], score).name;
}

/** One aspect's level for a table: "Defined", or "Unknown, scored 0" when nobody rated it. */
export const aspectLevel = (model: SocModel, kind: SocQuestion["kind"], a: SocAspectResult): string => {
  if (a[kind] === null) return "";
  return a.unrated?.[kind] ? `${a.unrated[kind]}, scored 0` : levelName(model, kind, a[kind], [a]);
};

/** The whole level that meets a target, so 2.5 needs level 3. */
const aimLevel = (target: number, top: number) => Math.min(top, Math.ceil(target - 1e-9));

/** Build a `SocResult` directly from the exact decimal scores imported from an official SOC-CMM workbook. */
function socFromWorkbook(model: SocModel, questions: SocQuestion[], wb: SocWorkbookImport): SocResult {
  let answered = 0;
  let total = 0;
  const priorities: SocPriority[] = [];
  const capabilityGaps: SocPriority[] = [];

  const domains: SocDomainResult[] = wb.domains.map((d) => {
    const hasCap = d.targetCapability !== undefined || d.capability !== null || d.aspects.some((a) => a.capability !== null);
    const target = {
      maturity: d.targetMaturity,
      ...(hasCap ? { capability: d.targetCapability ?? model.targets.capability } : {}),
    };
    const aspects: SocAspectResult[] = d.aspects.map((a) => {
      const qCount = a.inScope ? (hasCap && a.capability !== null ? 2 : 1) : 0;
      const done = a.inScope ? (a.maturity !== null ? 1 : 0) + (hasCap && a.capability !== null ? 1 : 0) : 0;
      if (a.inScope) {
        total += qCount;
        answered += done;
      }
      return {
        id: a.id,
        name: a.name,
        domain: d.id,
        inScope: a.inScope,
        maturity: a.inScope ? a.maturity : null,
        capability: a.inScope && hasCap ? a.capability : null,
        answered: done,
        unknown: 0,
        total: qCount,
      };
    });

    for (const aspect of aspects) {
      const pushGap = (kind: SocQuestion["kind"], score: number | null, goal: number | undefined) => {
        if (!aspect.inScope || score === null || goal === undefined || score >= goal) return;
        const matched = questions.find((q) => q.aspect === aspect.id && q.kind === kind);
        const top = socScaleTop[kind];
        const level = aimLevel(goal, top);
        const scale = kind === "maturity" ? model.scales.maturity : model.scales.capability;
        (kind === "maturity" ? priorities : capabilityGaps).push({
          aspect,
          domain: d.name,
          kind,
          score,
          target: goal,
          gap: two(goal - score),
          question: matched,
          rating: Math.min(top, Math.round(score)) as SocRating,
          aim: {
            level,
            name: scale[level].name,
            description: matched?.levels[level] ?? scale[level].description,
          },
        });
      };
      pushGap("maturity", aspect.maturity, target.maturity);
      pushGap("capability", aspect.capability, target.capability);
    }

    const inScope = aspects.filter((a) => a.inScope);
    const domainMat = d.maturity ?? mean(inScope.map((a) => a.maturity));
    const domainCap = hasCap ? (d.capability ?? mean(inScope.map((a) => a.capability))) : null;
    return {
      id: d.id,
      name: d.name,
      maturity: inScope.length ? domainMat : null,
      capability: inScope.length && hasCap ? domainCap : null,
      target,
      aspects,
    };
  });

  const byGap = (x: SocPriority, y: SocPriority) => y.gap - x.gap;
  const assessed = domains.filter((d) => d.maturity !== null);
  return {
    domains,
    overall: mean(assessed.map((d) => d.maturity)),
    overallTarget: mean((assessed.length ? assessed : domains).map((d) => d.target.maturity)) ?? model.targets.maturity,
    answered,
    unknown: 0,
    total,
    confidence: total ? two(answered / total) : 0,
    priorities: priorities.sort(byGap),
    capabilityGaps: capabilityGaps.sort(byGap),
  };
}

/**
 * Indicative SOC maturity (or exact scores when an official SOC-CMM workbook was imported). Each aspect scores the
 * mean of its question ratings (maturity 0-5, and capability 0-3 for technology and services); a domain scores the
 * unweighted mean of its in-scope aspects, as in SOC-CMM's basic tool. Unknown and unanswered questions score 0, the
 * same "uncertainty is not protection" rule the rest of crownguard uses.
 */
export function socMaturity(model: SocModel, questions: SocQuestion[], input: SocInput): SocResult {
  if (input.workbook) return socFromWorkbook(model, questions, input.workbook);
  const skipped = new Set(input.outOfScope);
  let answered = 0;
  let unknown = 0;
  let total = 0;
  let rated = 0;
  const priorities: SocPriority[] = [];
  const capabilityGaps: SocPriority[] = [];

  const domains = model.domains.map((d) => {
    const target = {
      maturity: input.targets?.[d.id]?.maturity ?? model.targets.maturity,
      ...(d.capability ? { capability: input.targets?.[d.id]?.capability ?? model.targets.capability } : {}),
    };
    const aspects = d.aspects.map((a): SocAspectResult => {
      const qs = questions.filter((q) => q.aspect === a.id);
      const inScope = !(d.scopable && skipped.has(a.id));
      // An out-of-range rating (say 5 on a 0-3 question, from a hand-edited file) counts as unanswered.
      const given = qs.filter((q) => input.answers[q.id] === "unknown" || isRating(q, input.answers[q.id]));
      const unsure = given.filter((q) => input.answers[q.id] === "unknown").length;
      if (inScope) {
        answered += given.length;
        unknown += unsure;
        total += qs.length;
        rated += given.filter((q) => input.answers[q.id] !== "unknown").length;
      }
      const scores = (kind: SocQuestion["kind"]) => qs.filter((q) => q.kind === kind).map((q) => ratingOf(q, input.answers[q.id]));
      return {
        id: a.id,
        name: a.name,
        domain: d.id,
        inScope,
        maturity: inScope ? mean(scores("maturity")) : null,
        capability: inScope && d.capability ? mean(scores("capability")) : null,
        answered: given.length,
        unknown: unsure,
        total: qs.length,
        unrated: {
          maturity: unratedOf(qs.filter((q) => q.kind === "maturity"), input.answers),
          capability: unratedOf(qs.filter((q) => q.kind === "capability"), input.answers),
        },
      };
    });

    for (const aspect of aspects) {
      const gap = (kind: SocQuestion["kind"], score: number | null, goal: number | undefined) => {
        if (score === null || goal === undefined || score >= goal) return;
        const qs = questions.filter((q) => q.aspect === aspect.id && q.kind === kind);
        if (!qs.length) return;
        const weakest = qs.reduce((low, q) => (ratingOf(q, input.answers[q.id]) < ratingOf(low, input.answers[low.id]) ? q : low), qs[0]);
        const level = aimLevel(goal, maxRating(weakest));
        const scale = kind === "maturity" ? model.scales.maturity : model.scales.capability;
        (kind === "maturity" ? priorities : capabilityGaps).push({
          aspect,
          domain: d.name,
          kind,
          score,
          target: goal,
          gap: two(goal - score),
          question: weakest,
          rating: input.answers[weakest.id],
          unrated: unratedOf([weakest], input.answers),
          aim: { level, name: scale[level].name, description: weakest.levels[level] },
        });
      };
      gap("maturity", aspect.maturity, target.maturity);
      gap("capability", aspect.capability, target.capability);
    }

    const inScope = aspects.filter((a) => a.inScope);
    return {
      id: d.id,
      name: d.name,
      maturity: mean(inScope.map((a) => a.maturity)),
      capability: d.capability ? mean(inScope.map((a) => a.capability)) : null,
      target,
      aspects,
    };
  });

  // Largest gap first; equal gaps keep the model's order (business to services).
  const byGap = (x: SocPriority, y: SocPriority) => y.gap - x.gap;
  const assessed = domains.filter((d) => d.maturity !== null);
  return {
    domains,
    overall: mean(assessed.map((d) => d.maturity)),
    overallTarget: mean((assessed.length ? assessed : domains).map((d) => d.target.maturity)) ?? model.targets.maturity,
    answered,
    unknown,
    total,
    confidence: total ? two(rated / total) : 0,
    priorities: priorities.sort(byGap),
    capabilityGaps: capabilityGaps.sort(byGap),
  };
}
