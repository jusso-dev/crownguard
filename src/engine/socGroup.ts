import type { SocModel } from "../content/schema";
import { andList } from "../format/vocab";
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
}

/** Different teams assessed around the same time, or the same SOC assessed again. */
export type SocGroupView = "teams" | "time";

interface DomainRow {
  id: string;
  name: string;
  /** Maturity and target for each entry, in entry order. Null where it wasn't assessed or doesn't have the domain. */
  scores: { maturity: number | null; target: number | null }[];
  /** Highest minus lowest across the entries, or null with fewer than two scores. */
  spread: number | null;
  /** Last score minus first, or null when either end wasn't assessed. */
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

export interface SocGroupResult {
  view: SocGroupView;
  entries: SocGroupEntry[];
  domains: DomainRow[];
  sharedGaps: SharedGap[];
  /** The main points in plain sentences, most important first. */
  findings: string[];
  /** Reasons the scores aren't like for like. */
  cautions: string[];
}

const two = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Oldest first. Entries with no date keep their place after the dated ones, as there's nothing to order them by. */
export const byDate = <T extends { date?: string }>(entries: T[]): T[] => [...entries].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));

/** Every domain the entries have, in the model's order, then any an unusual workbook adds. */
function domainRows(model: SocModel, entries: SocGroupEntry[]): DomainRow[] {
  const names = new Map(model.domains.map((d) => [d.id, d.name]));
  for (const e of entries) for (const d of e.result.domains) if (!names.has(d.id)) names.set(d.id, d.name);
  return [...names].flatMap(([id, name]) => {
    const scores = entries.map((e) => {
      const d = e.result.domains.find((x) => x.id === id);
      return { maturity: d?.maturity ?? null, target: d?.target.maturity ?? null };
    });
    const known = scores.map((s) => s.maturity).filter((m): m is number => m !== null);
    if (!known.length) return [];
    const [first, last] = [scores[0].maturity, scores.at(-1)!.maturity];
    return [
      {
        id,
        name,
        scores,
        spread: known.length > 1 ? two(Math.max(...known) - Math.min(...known)) : null,
        change: entries.length > 1 && first !== null && last !== null ? two(last - first) : null,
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

/** What stops the scores being compared directly. An executive shouldn't have to find these in the detail. */
function cautionsOf(entries: SocGroupEntry[]): string[] {
  const cautions: string[] = [];
  const versions = [...new Set(entries.map((e) => e.version))];
  if (versions.length > 1) cautions.push(`They were scored with different versions of SOC-CMM (${andList(versions.sort())}), so an aspect may be defined or weighted differently.`);
  if (new Set(entries.map((e) => e.fromWorkbook)).size > 1) {
    const own = entries.filter((e) => !e.fromWorkbook).map((e) => e.label);
    cautions.push(`${andList(own)} ${own.length === 1 ? "was" : "were"} scored with crownguard's own questions, which give whole levels, and the rest in a SOC-CMM workbook, which gives decimals. Don't read much into small differences.`);
  }
  const outOf = entries.map((e) => new Set(e.result.domains.flatMap((d) => d.aspects.filter((a) => !a.inScope).map((a) => `${d.id}/${a.id}`))));
  if (outOf.some((s) => s.size !== outOf[0].size || [...s].some((id) => !outOf[0].has(id))))
    cautions.push("They don't all cover the same aspects. An aspect left out of scope isn't counted, which can raise or lower that assessment's domain scores.");
  if (new Set(entries.map((e) => e.result.domains.map((d) => `${d.id}:${d.target.maturity}`).join())).size > 1)
    cautions.push("Their targets differ, so meeting target in one isn't the same achievement as in another. Compare the scores themselves.");
  for (const e of entries) {
    const unsure = e.result.total - Math.round(e.result.confidence * e.result.total);
    if (e.result.total > 0 && e.result.confidence < 0.9) cautions.push(`${e.label} has ${count(unsure, "question")} of ${e.result.total} with no rating. Each scores 0, so its real maturity may be higher.`);
  }
  const undated = entries.filter((e) => !e.date).map((e) => e.label);
  if (undated.length) cautions.push(`There's no assessment date for ${andList(undated)}.`);
  return cautions;
}

function findingsOf(model: SocModel, view: SocGroupView, entries: SocGroupEntry[], domains: DomainRow[], shared: SharedGap[]): string[] {
  const scored = entries.filter((e) => e.result.overall !== null);
  if (!scored.length) return ["None of these assessments has a maturity score yet."];
  const say = (n: number) => n.toFixed(entries.some((e) => e.fromWorkbook) ? 2 : 1);
  const level = (e: SocGroupEntry) => levelName(model, "maturity", e.result.overall!, e.result.domains.flatMap((d) => d.aspects));
  const findings: string[] = [];

  if (view === "time" && scored.length > 1) {
    const [first, last] = [scored[0], scored.at(-1)!];
    const change = two(last.result.overall! - first.result.overall!);
    findings.push(
      `Overall maturity ${change > 0 ? "rose" : change < 0 ? "fell" : "stayed the same,"} ${change ? "from" : "at"} ${say(first.result.overall!)}${change ? ` in ${first.label} to ${say(last.result.overall!)} in ${last.label}` : ""}, against an average target of ${say(last.result.overallTarget)}.`,
    );
    const up = domains.filter((d) => (d.change ?? 0) > 0).sort((a, b) => b.change! - a.change!);
    const down = domains.filter((d) => (d.change ?? 0) < 0).sort((a, b) => a.change! - b.change!);
    if (up.length) findings.push(`${up[0].name} improved most (+${say(up[0].change!)})${up.length > 1 ? `. ${andList(up.slice(1).map((d) => d.name))} also improved` : ""}.`);
    if (down.length) findings.push(`${andList(down.map((d) => `${d.name} (${say(d.change!)})`))} went backwards.`);
  } else if (scored.length > 1) {
    const ranked = [...scored].sort((a, b) => b.result.overall! - a.result.overall!);
    const [top, bottom] = [ranked[0], ranked.at(-1)!];
    findings.push(
      top.result.overall === bottom.result.overall
        ? `All of them score ${say(top.result.overall!)} of 5 overall (${level(top)}).`
        : `Overall maturity ranges from ${say(bottom.result.overall!)} (${bottom.label}, ${level(bottom)}) to ${say(top.result.overall!)} (${top.label}, ${level(top)}) out of 5.`,
    );
    const widest = [...domains].sort((a, b) => (b.spread ?? 0) - (a.spread ?? 0))[0];
    if (widest?.spread) {
      const best = widest.scores.reduce((m, s, i) => ((s.maturity ?? -1) > (widest.scores[m].maturity ?? -1) ? i : m), 0);
      findings.push(`They differ most in ${widest.name} (${say(widest.spread)} apart), where ${entries[best].label} is strongest and may have practices the others can use.`);
    }
  }

  const everyone = domains.filter((d) => d.scores.length > 1 && d.scores.every((s) => s.maturity !== null && s.target !== null && s.maturity < s.target));
  if (everyone.length) findings.push(`${andList(everyone.map((d) => d.name))} ${everyone.length === 1 ? "is" : "are"} below target in every assessment.`);
  else if (scored.every((e) => e.result.priorities.length === 0)) findings.push("Every aspect assessed meets its target.");
  const all = shared.filter((g) => g.entries.length === entries.length);
  if (all.length && view === "time") findings.push(`${count(all.length, "aspect")} ${all.length === 1 ? "has" : "have"} been below target every time, led by ${andList(all.slice(0, 3).map((g) => g.aspect))}.`);
  else if (all.length) findings.push(`${count(all.length, "aspect")} ${all.length === 1 ? "falls" : "fall"} short everywhere, led by ${andList(all.slice(0, 3).map((g) => g.aspect))}. One programme of work could address ${all.length === 1 ? "it" : "them"} for all.`);
  return findings;
}

/** Everything a combined report says about two or more SOC-CMM assessments. Pass them in the order to show them. */
export function socGroup(model: SocModel, entries: SocGroupEntry[], view: SocGroupView): SocGroupResult {
  const ordered = view === "time" ? byDate(entries) : entries;
  const domains = domainRows(model, ordered);
  const sharedGaps = sharedGapsOf(ordered, view);
  return { view, entries: ordered, domains, sharedGaps, findings: findingsOf(model, view, ordered, domains, sharedGaps), cautions: cautionsOf(ordered) };
}
