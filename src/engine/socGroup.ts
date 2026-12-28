import type { SocModel } from "../content/schema";
import type { SocGroupView } from "../format/socGroup";
import { andList, dayText } from "../format/vocab";
import { levelName, type SocResult } from "./soc";

/** One assessment in a combined SOC report: its scores, and what a reader needs to know to read them. */
export interface SocGroupEntry {
  label: string;
  /** The day it was assessed, as `YYYY-MM-DD`, when known. */
  date?: string;
  result: SocResult;
  /** Mean capability across its technology and services domains, 0-3. */
  capability: number | null;
  capabilityTarget: number | null;
  /** The SOC-CMM version it was scored with, e.g. "2.4". */
  version: string;
  /** Scored in an official SOC-CMM workbook, rather than with crownguard's own questions. */
  fromWorkbook: boolean;
  /** An outside provider does some or all of the work, so closing a gap may mean changing a contract. */
  outsourced?: boolean;
}

interface DomainRow {
  id: string;
  name: string;
  /** Maturity and target for each entry, in entry order. Null where it wasn't assessed or doesn't have the domain. */
  scores: { maturity: number | null; target: number | null }[];
  /** Highest minus lowest across the entries. Null with fewer than two scores, or when they were scored differently. */
  spread: number | null;
  /** Last score minus first. Null when either end wasn't assessed, or they were scored differently. */
  change: number | null;
}

/** An aspect below target in two or more of the assessments. Over time, one that still is in the latest. */
interface SharedGap {
  aspect: string;
  domain: string;
  /** The entries it falls short in, by index, with each score and target. */
  entries: { index: number; score: number; target: number; unrated?: "Unknown" | "Not answered" }[];
  /** What reaching the highest of those targets looks like. */
  aim?: { level: number; name: string; description: string };
}

/** What happened to a SOC's gaps between its first and latest assessments. Only when comparing over time. */
interface GapChanges {
  /** Below target in the first, on or above it in the latest. */
  closed: string[];
  /** On or above target in the first, below it in the latest. */
  opened: string[];
  /** Aspects that score lower than they did, biggest fall first, whether or not they cross a target. */
  fell: { aspect: string; from: number; to: number }[];
}

export interface SocGroupResult {
  view: SocGroupView;
  entries: SocGroupEntry[];
  domains: DomainRow[];
  sharedGaps: SharedGap[];
  changes?: GapChanges;
  /** The main points in plain sentences, most important first. Never empty. */
  findings: string[];
  /** Reasons the scores aren't like for like, most important first. */
  cautions: string[];
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const labels = (entries: SocGroupEntry[]) => andList(entries.map((e) => e.label));
/** The first few names, then how many are left. */
const some = (names: string[], shown = 3) => (names.length > shown + 1 ? `${names.slice(0, shown).join(", ")} and ${names.length - shown} more` : andList(names));

/**
 * Scores as they print. Sentences compare these, not the figures behind them, so a report never says something rose
 * "from 3.0 to 3.0" or calls one of two equal scores the best.
 */
function printing(digits: number) {
  const say = (n: number) => n.toFixed(digits);
  return { say, round: (n: number) => Number(say(n)), signed: (n: number) => `${n > 0 ? "+" : ""}${say(n)}` };
}
type Printing = ReturnType<typeof printing>;

/** crownguard's own questions and a SOC-CMM workbook don't give comparable scores, so nothing is ranked across them. */
const sameMethod = (entries: SocGroupEntry[]) => entries.every((e) => e.fromWorkbook === entries[0].fromWorkbook);

/** Whether a score is under its target, as both print. */
export const isBelow = (maturity: number, target: number, digits: number) => Number(maturity.toFixed(digits)) < Number(target.toFixed(digits));

/** Oldest first. An entry with no date can't be placed, so reports over time are only built once every one has a date. */
export const byDate = <T extends { date?: string }>(entries: T[]): T[] => [...entries].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));

/** Every domain the entries have, in the model's order, then any an unusual workbook adds. */
function domainRows(model: SocModel, entries: SocGroupEntry[], { round }: Printing): DomainRow[] {
  const names = new Map(model.domains.map((d) => [d.id, d.name]));
  for (const e of entries) for (const d of e.result.domains) if (!names.has(d.id)) names.set(d.id, d.name);
  return [...names].flatMap(([id, name]) => {
    const scores = entries.map((e) => {
      const d = e.result.domains.find((x) => x.id === id);
      return { maturity: d?.maturity ?? null, target: d?.target.maturity ?? null };
    });
    const known = scores.map((s) => s.maturity).filter((m): m is number => m !== null).map(round);
    if (!known.length) return [];
    const [first, last] = [scores[0].maturity, scores.at(-1)!.maturity];
    return [
      {
        id,
        name,
        scores,
        spread: known.length > 1 && sameMethod(entries) ? round(Math.max(...known) - Math.min(...known)) : null,
        change: entries.length > 1 && sameMethod([entries[0], entries.at(-1)!]) && first !== null && last !== null ? round(round(last) - round(first)) : null,
      },
    ];
  });
}

function sharedGapsOf(entries: SocGroupEntry[], view: SocGroupView): SharedGap[] {
  const gaps = new Map<string, SharedGap & { targetForAim: number }>();
  entries.forEach((e, index) => {
    for (const p of e.result.priorities) {
      const key = `${p.aspect.domain}/${p.aspect.id}`;
      const gap = gaps.get(key) ?? { aspect: p.aspect.name, domain: p.domain, entries: [], targetForAim: -1 };
      gap.entries.push({ index, score: p.score, target: p.target, ...(p.unrated ? { unrated: p.unrated } : {}) });
      if (p.aim && p.target > gap.targetForAim) {
        gap.aim = p.aim;
        gap.targetForAim = p.target;
      }
      gaps.set(key, gap);
    }
  });
  const shortfall = (g: SharedGap) => g.entries.reduce((n, e) => n + e.target - e.score, 0) / g.entries.length;
  return [...gaps.values()]
    .filter((g) => g.entries.length > 1 && (view === "teams" || g.entries.at(-1)!.index === entries.length - 1))
    .sort((a, b) => b.entries.length - a.entries.length || shortfall(b) - shortfall(a))
    .map(({ aspect, domain, entries: found, aim }) => ({ aspect, domain, entries: found, ...(aim ? { aim } : {}) }));
}

/** Gaps closed and opened, and scores that fell, for aspects assessed both times. Leaving scope isn't closing a gap. */
function changesOf(entries: SocGroupEntry[], { round }: Printing): GapChanges {
  const read = (e: SocGroupEntry) =>
    new Map(e.result.domains.flatMap((d) => d.aspects.filter((a) => a.inScope && a.maturity !== null).map((a) => [`${d.id}/${a.id}`, { name: a.name, score: a.maturity!, below: round(a.maturity!) < round(d.target.maturity) }] as const)));
  const [first, last] = [read(entries[0]), read(entries.at(-1)!)];
  const both = [...last].flatMap(([key, now]) => (first.has(key) ? [{ now, then: first.get(key)! }] : []));
  return {
    closed: both.filter((x) => x.then.below && !x.now.below).map((x) => x.now.name),
    opened: both.filter((x) => !x.then.below && x.now.below).map((x) => x.now.name),
    fell: both
      .map((x) => ({ aspect: x.now.name, from: round(x.then.score), to: round(x.now.score) }))
      .filter((x) => x.to < x.from)
      .sort((a, b) => a.to - a.from - (b.to - b.from)),
  };
}

/** What stops the scores being compared directly. An executive shouldn't have to find these in the detail. */
function cautionsOf(entries: SocGroupEntry[]): string[] {
  const cautions: string[] = [];
  const own = entries.filter((e) => !e.fromWorkbook);
  const official = entries.filter((e) => e.fromWorkbook);
  if (own.length && official.length)
    cautions.push(
      `${labels(own)} ${own.length === 1 ? "was" : "were"} rated with crownguard's own, shorter questions. ${own.length === 1 ? "That score is" : "Those scores are"} indicative, and not comparable with the full SOC-CMM ${official.length === 1 ? "score" : "scores"} for ${labels(official)}. Use this report to see where to look, not to rank them.`,
    );
  else if (own.length) cautions.push("They were all rated with crownguard's own questions, aligned to SOC-CMM. The scores are indicative, not formal SOC-CMM scores.");
  // 2.4 and 2.4.2 are the same model: only the tool was updated.
  const versions = [...new Set(entries.map((e) => e.version.split(".").slice(0, 2).join(".")))];
  if (versions.length > 1) cautions.push(`They follow different versions of SOC-CMM (${andList(versions.sort())}), so an aspect may be defined or weighted differently.`);
  const outOf = entries.map((e) => new Set(e.result.domains.flatMap((d) => d.aspects.filter((a) => !a.inScope).map((a) => `${d.id}/${a.id}`))));
  if (outOf.some((s) => s.size !== outOf[0].size || [...s].some((id) => !outOf[0].has(id))))
    cautions.push("They don't all cover the same aspects. An aspect left out of scope isn't counted, which can raise or lower that assessment's domain scores.");
  if (new Set(entries.map((e) => e.result.domains.map((d) => `${d.id}:${d.target.maturity}:${d.target.capability ?? ""}`).join())).size > 1)
    cautions.push("Their targets differ, so meeting target in one isn't the same achievement as in another. Compare the scores themselves.");
  for (const e of entries) {
    const { total, confidence } = e.result;
    const missing = total - Math.round(confidence * total);
    if (total === 0 || confidence >= 0.9) continue;
    cautions.push(
      e.fromWorkbook
        ? `${e.label} has ${count(missing, "score")} of ${total} blank in its workbook. Those are left out of its averages, so they could move either way.`
        : `${e.label} has ${count(missing, "question")} of ${total} with no rating. Each scores 0, so its real maturity may be higher.`,
    );
  }
  const undated = entries.filter((e) => !e.date);
  if (undated.length) cautions.push(`There's no assessment date for ${labels(undated)}.`);
  return cautions;
}

function overTime(scored: SocGroupEntry[], domains: DomainRow[], changes: GapChanges, { say, round, signed }: Printing): string[] {
  const findings: string[] = [];
  const score = (e: SocGroupEntry) => round(e.result.overall!);
  const when = (e: SocGroupEntry) => (e.date ? dayText(e.date) : e.label);
  const [first, last] = [scored[0], scored.at(-1)!];
  const change = round(score(last) - score(first));
  const target = `The average target is now ${say(last.result.overallTarget)}.`;
  findings.push(
    change === 0
      ? `Overall maturity is ${say(score(last))} of 5, the same on ${when(last)} as on ${when(first)}. ${target}`
      : `Overall maturity ${change > 0 ? "rose" : "fell"} from ${say(score(first))} on ${when(first)} to ${say(score(last))} on ${when(last)}, out of 5. ${target}`,
  );
  const previous = scored.at(-2)!;
  const recent = round(score(last) - score(previous));
  if (scored.length > 2 && recent !== 0) findings.push(`Since the assessment before, on ${when(previous)}, it ${recent > 0 ? "rose" : "fell"} by ${say(Math.abs(recent))}.`);

  const best = Math.max(...domains.map((d) => d.change ?? 0));
  if (best > 0) {
    const most = domains.filter((d) => d.change === best);
    const others = domains.filter((d) => (d.change ?? 0) > 0 && d.change !== best);
    findings.push(`${andList(most.map((d) => d.name))} improved most (${signed(best)}${most.length > 1 ? " each" : ""}).${others.length ? ` ${andList(others.map((d) => d.name))} also improved.` : ""}`);
  }
  const down = domains.filter((d) => (d.change ?? 0) < 0).sort((a, b) => a.change! - b.change!);
  if (down.length) findings.push(`${andList(down.map((d) => `${d.name} (${signed(d.change!)})`))} went backwards.`);
  if (changes.closed.length) findings.push(`${count(changes.closed.length, "gap")} ${changes.closed.length === 1 ? "has" : "have"} closed since the first assessment: ${some(changes.closed)}.`);
  if (changes.opened.length) findings.push(`${count(changes.opened.length, "aspect")} ${changes.opened.length === 1 ? "has" : "have"} dropped below target: ${some(changes.opened)}.`);
  // Falls the sentence above doesn't already cover.
  const other = changes.fell.filter((f) => !changes.opened.includes(f.aspect));
  if (other.length) findings.push(`${some(other.map((f) => `${f.aspect} (${say(f.from)} to ${say(f.to)})`))} scored lower than before.`);
  return findings;
}

function betweenTeams(model: SocModel, scored: SocGroupEntry[], entries: SocGroupEntry[], domains: DomainRow[], { say, round }: Printing): string[] {
  const findings: string[] = [];
  const score = (e: SocGroupEntry) => round(e.result.overall!);
  const [low, high] = [Math.min(...scored.map(score)), Math.max(...scored.map(score))];
  const at = (n: number) => {
    const these = scored.filter((e) => score(e) === n);
    return `${say(n)} (${labels(these)}, ${levelName(model, "maturity", these[0].result.overall!, these[0].result.domains.flatMap((d) => d.aspects))})`;
  };
  findings.push(low === high ? `They all score ${say(low)} of 5 overall.` : `Overall maturity ranges from ${at(low)} to ${at(high)}, out of 5.`);
  const spread = Math.max(...domains.map((d) => d.spread ?? 0));
  if (spread > 0) {
    const widest = domains.filter((d) => d.spread === spread);
    const top = Math.max(...widest[0].scores.map((s) => round(s.maturity ?? -1)));
    const best = entries.filter((_, i) => widest[0].scores[i].maturity !== null && round(widest[0].scores[i].maturity!) === top);
    findings.push(
      widest.length > 1
        ? `They differ most in ${andList(widest.map((d) => d.name))} (${say(spread)} apart in each).`
        : `They differ most in ${widest[0].name} (${say(spread)} apart), where ${labels(best)} ${best.length === 1 ? "scores" : "score"} highest and may have practices the others can use.`,
    );
  }
  return findings;
}

/** The assessments scored the same way as the latest one: the only ones a trend can be drawn through. */
const likeTheLatest = (entries: SocGroupEntry[]) => entries.filter((e) => e.fromWorkbook === entries.at(-1)!.fromWorkbook);

/** What the scores say against each other, never crossing from self-ratings to workbook scores. */
function compared(model: SocModel, view: SocGroupView, scored: SocGroupEntry[], print: Printing): string[] {
  const mixed = !sameMethod(scored);
  if (view === "time") {
    const trend = likeTheLatest(scored);
    const skipped = scored.filter((e) => !trend.includes(e));
    const note = `${labels(skipped)} ${skipped.length === 1 ? "was" : "were"} scored a different way, so ${skipped.length === 1 ? "it's" : "they're"} shown here but not part of the trend.`;
    if (trend.length < 2) return ["These assessments were scored in different ways, so this report can't say whether maturity rose or fell. Each result is shown on its own."];
    return [...overTime(trend, domainRows(model, trend, print), changesOf(trend, print), print), ...(mixed ? [note] : [])];
  }
  if (!mixed) return betweenTeams(model, scored, scored, domainRows(model, scored, print), print);
  const each = (these: SocGroupEntry[]) => andList(these.map((e) => `${e.label} ${print.say(e.result.overall!)}`));
  const groups = [scored.filter((e) => e.fromWorkbook), scored.filter((e) => !e.fromWorkbook)] as const;
  return [
    `Overall maturity, out of 5: ${each(groups[0])} from ${groups[0].length === 1 ? "a SOC-CMM workbook" : "SOC-CMM workbooks"}, and ${each(groups[1])} from crownguard self-ratings. The two kinds of score can't be ranked against each other.`,
    ...groups.flatMap((these, i) =>
      these.length < 2 ? [] : betweenTeams(model, these, these, domainRows(model, these, print), print).map((f) => `Among the ${i === 0 ? "SOC-CMM workbooks" : "self-ratings"}: ${/^(They|Overall)/.test(f) ? f[0].toLowerCase() + f.slice(1) : f}`),
    ),
  ];
}

function findingsOf(model: SocModel, view: SocGroupView, entries: SocGroupEntry[], domains: DomainRow[], shared: SharedGap[], print: Printing): string[] {
  const { say, round } = print;
  const scored = entries.filter((e) => e.result.overall !== null);
  const unscored = entries.filter((e) => e.result.overall === null);
  if (!scored.length) return ["None of these assessments has a maturity score yet."];
  const findings: string[] = [];
  if (scored.length > 1) findings.push(...compared(model, view, scored, print));
  else findings.push(`Only ${scored[0].label} has a maturity score: ${say(scored[0].result.overall!)} of 5.`);
  if (unscored.length) findings.push(`${labels(unscored)} ${unscored.length === 1 ? "has" : "have"} no maturity score, so ${unscored.length === 1 ? "it isn't" : "they aren't"} part of the comparison.`);

  const everyone = domains.filter((d) => d.scores.length > 1 && d.scores.every((s) => s.maturity !== null && s.target !== null && round(s.maturity) < round(s.target)));
  if (everyone.length) findings.push(`${andList(everyone.map((d) => d.name))} ${everyone.length === 1 ? "is" : "are"} below target in every assessment.`);
  // Over time, a target missed long ago and met since isn't news: only the latest counts.
  const now = view === "time" ? entries.slice(-1) : entries;
  const short = now.filter((e) => e.capability !== null && e.capabilityTarget !== null && round(e.capability) < round(e.capabilityTarget));
  if (short.length)
    findings.push(
      `${andList(short.map((e) => `${e.label} (${say(e.capability!)} against ${say(e.capabilityTarget!)})`))} ${short.length === 1 ? "is" : "are"} below target for capability, which measures how fully ${short.length === 1 ? "its" : "their"} technology and services do their job.`,
    );
  if (scored.every((e) => e.result.priorities.length === 0 && e.result.capabilityGaps.length === 0) && !unscored.length) findings.push("Every aspect assessed meets its targets.");

  const all = shared.filter((g) => g.entries.length === entries.length);
  const led = andList(all.slice(0, 3).map((g) => g.aspect));
  if (all.length && view === "time") findings.push(`${count(all.length, "aspect")} ${all.length === 1 ? "has" : "have"} been below target every time, led by ${led}.`);
  else if (all.length) {
    const outside = entries.filter((e) => e.outsourced);
    findings.push(
      `${count(all.length, "aspect")} ${all.length === 1 ? "falls" : "fall"} short in all of them, led by ${led}. Check whether the causes are the same before planning one programme of work.${
        outside.length ? ` ${labels(outside)} ${outside.length === 1 ? "relies" : "rely"} on a provider, so changes there may need a contract change.` : ""
      }`,
    );
  }
  return findings;
}

/**
 * Everything a combined report says about two or more SOC-CMM assessments. Pass them in the order to show them, and the
 * number of decimals the report prints.
 */
export function socGroup(model: SocModel, entries: SocGroupEntry[], view: SocGroupView, digits = 1): SocGroupResult {
  const print = printing(digits);
  const ordered = view === "time" ? byDate(entries) : entries;
  const domains = domainRows(model, ordered, print);
  const sharedGaps = sharedGapsOf(ordered, view);
  const trend = view === "time" ? likeTheLatest(ordered) : [];
  const changes = trend.length > 1 ? changesOf(trend, print) : undefined;
  return { view, entries: ordered, domains, sharedGaps, ...(changes ? { changes } : {}), findings: findingsOf(model, view, ordered, domains, sharedGaps, print), cautions: cautionsOf(ordered) };
}
