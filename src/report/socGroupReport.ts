import type { Catalogue, SocModel, Source } from "../content/schema";
import { aspectLevel, firstStep, levelName, unratedText } from "../engine/soc";
import { isBelow, socGroup, type SocGroupResult } from "../engine/socGroup";
import { emptyAssessment } from "../format/empty";
import type { SocGroupInput } from "../format/socGroup";
import { andList, dayText, isIsoDate, socProviders } from "../format/vocab";
import { buildSocReport, type DocumentHeader, type SocSlice } from "./model";

interface SocGroupPart {
  label: string;
  /** "12 March 2026. SOC-CMM workbook perth.xlsx, version 2.3.1." */
  subtitle: string;
  context: string;
  capability: string;
  capabilityHint: string;
  /** "37 of 37": how much of what's in scope has a rating. */
  rated: string;
  soc: SocSlice;
  /** "Scope", "Assessed by" and so on. */
  profile: [string, string][];
  /** Domain by domain, as text ready to print. */
  domains: { name: string; score: string; level: string; target: string; gap: string; capability: string; below: boolean }[];
  priorities: { name: string; domain: string; score: string; target: string; advice: string }[];
  /** Names of the aspects below target that `priorities` leaves out. */
  otherGaps: string[];
}

export interface SocGroupReportModel {
  header: DocumentHeader;
  model: SocModel;
  title: string;
  about: string;
  group: SocGroupResult;
  parts: SocGroupPart[];
  /** The one-line summary of each assessment, in order. */
  glance: { label: string; date: string; basis: string; maturity: string; target: string; level: string; capability: string; onTarget: string; gaps: string }[];
  sources: Source[];
  /** Decimals to show: two when any score came from a workbook, as SOC-CMM reports them. */
  digits: number;
}

const PRIORITIES_SHOWN = 5;
/** Shared gaps listed before the rest are counted. */
export const SHARED_GAPS_SHOWN = 6;

const basisOf = (soc: SocSlice) => (soc.workbook ? "SOC-CMM workbook" : "crownguard self-rating");

/** What the report prints about how an assessment was done. Free-text notes only when the author has chosen to. */
export const profileOf = (soc: Pick<SocSlice, "workbook" | "provider">, includeNotes = false): [string, string][] => {
  const p = soc.workbook?.profile;
  const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(", ");
  return (
    [
      ["Scope", p?.scope],
      ["Purpose", p?.purpose],
      ["Departments", p?.departments],
      ["Assessed by", p?.assessors],
      ["Type of assessment", joined(p?.assessmentType, p?.assessmentStyle)],
      ["How the SOC is run", joined(p?.organisationalModel ?? (soc.provider && socProviders[soc.provider]), p?.socSize, p?.yearsOperating && `${p.yearsOperating} years operating`)],
      ["Notes in the workbook", includeNotes ? p?.notes : undefined],
    ] as [string, string | undefined][]
  ).filter((row): row is [string, string] => !!row[1]?.trim());
};

/** Everything the combined PDF and Word reports print, worked out once so they always say the same. */
export function buildSocGroupReport(catalogue: Catalogue, input: SocGroupInput, generatedAt = new Date()): SocGroupReportModel {
  if (!catalogue.soc) throw new Error("this build of crownguard doesn't include the SOC maturity content");
  const { model } = catalogue.soc;
  const cover = { ...emptyAssessment(), branding: input.branding };
  cover.org.name = input.org;
  const { header, sources } = buildSocReport(catalogue, cover, generatedAt);
  const entries = input.entries.map((e) => ({ ...e, label: e.label.trim() || "Untitled assessment", date: e.date && isIsoDate(e.date) ? e.date : undefined, soc: buildSocReport(catalogue, { ...emptyAssessment(), soc: e.soc }, generatedAt).soc }));
  const digits = entries.some((e) => e.soc.workbook) ? 2 : 1;
  const say = (n: number | null) => (n === null ? "–" : n.toFixed(digits));
  const group = socGroup(
    model,
    entries.map((e) => ({ label: e.label, date: e.date, result: e.soc.result, capability: e.soc.overallCapability, capabilityTarget: e.soc.overallCapabilityTarget, version: e.soc.version, fromWorkbook: !!e.soc.workbook, outsourced: e.soc.provider === "outsourced" || e.soc.provider === "hybrid" })),
    input.view,
    digits,
  );
  const ordered = group.entries.map((g) => entries.find((e) => e.soc.result === g.result)!);

  const parts = ordered.map(({ label, date, context, soc, includeNotes }): SocGroupPart => {
    const { result } = soc;
    return {
      label,
      subtitle: `${date ? dayText(date) : "Date not recorded"}. ${soc.workbook ? `SOC-CMM workbook ${soc.workbook.fileName}, version ${soc.version}` : `Rated with crownguard's own questions, aligned to SOC-CMM ${soc.version}`}.`,
      context: context.trim(),
      capability: say(soc.overallCapability),
      capabilityHint: `of 3${soc.overallCapabilityTarget === null ? "" : `, target ${say(soc.overallCapabilityTarget)}`}. Technology and services`,
      rated: `${Math.round(result.confidence * result.total)} of ${result.total}`,
      soc,
      profile: profileOf(soc, includeNotes),
      domains: result.domains.map((d) => ({
        name: d.name,
        score: say(d.maturity),
        level: d.maturity === null ? "Not assessed" : levelName(model, "maturity", d.maturity, d.aspects),
        target: say(d.target.maturity),
        gap: d.maturity === null ? "–" : say(Math.max(0, Number(say(d.target.maturity)) - Number(say(d.maturity)))),
        capability: d.target.capability === undefined ? "–" : d.capability === null ? "Not assessed" : `${say(d.capability)} of 3 (target ${say(d.target.capability)})`,
        below: d.maturity !== null && isBelow(d.maturity, d.target.maturity, digits),
      })),
      priorities: result.priorities.slice(0, PRIORITIES_SHOWN).map((p) => ({
        name: p.aspect.name,
        domain: p.domain,
        score: p.unrated ? unratedText(p.unrated) : `${say(p.score)}, ${aspectLevel(model, "maturity", p.aspect)}`,
        target: say(p.target),
        advice: [p.unrated && firstStep[p.unrated], p.aim && `Aim for ${p.aim.level}, ${p.aim.name}: ${p.aim.description}`].filter(Boolean).join(" "),
      })),
      otherGaps: result.priorities.slice(PRIORITIES_SHOWN).map((p) => p.aspect.name),
    };
  });

  return {
    header: { ...header, answersAsAt: null },
    model,
    title: "SOC maturity across assessments",
    about: input.about.trim(),
    group,
    parts,
    glance: ordered.map(({ label, date, soc }) => ({
      label,
      date: date ? dayText(date) : "Not recorded",
      basis: basisOf(soc),
      maturity: say(soc.result.overall),
      target: say(soc.result.overallTarget),
      level: soc.result.overall === null ? "Not assessed" : levelName(model, "maturity", soc.result.overall, soc.result.domains.flatMap((d) => d.aspects)),
      capability: soc.overallCapability === null ? "–" : `${say(soc.overallCapability)}${soc.overallCapabilityTarget === null ? "" : ` / ${say(soc.overallCapabilityTarget)}`}`,
      onTarget: `${soc.onTarget} of ${soc.assessed}`,
      gaps: String(soc.result.priorities.length),
    })),
    sources,
    digits,
  };
}

/** Scores listed for one shared gap. A table row can't cross a page, so many long names would run off the end of it. */
const GAP_SCORES_SHOWN = 6;

/**
 * "Sydney 2.0; Perth not answered, scored 0": how each assessment does on a shared gap. With too many to list, the lowest
 * of each kind of score, kept apart because a self-rating can't be ranked against a workbook score.
 */
export function sharedGapScores(r: SocGroupReportModel, gap: SocGroupResult["sharedGaps"][number]): string {
  const say = (entries: typeof gap.entries) => entries.map((e) => `${r.group.entries[e.index].label} ${e.unrated ? unratedText(e.unrated) : e.score.toFixed(r.digits)}`).join("; ");
  if (gap.entries.length <= GAP_SCORES_SHOWN) return say(gap.entries);
  const kinds = [
    { name: "SOC-CMM workbooks", entries: gap.entries.filter((e) => r.group.entries[e.index].fromWorkbook) },
    { name: "Self-ratings", entries: gap.entries.filter((e) => !r.group.entries[e.index].fromWorkbook) },
  ].filter((k) => k.entries.length > 0);
  const each = GAP_SCORES_SHOWN / kinds.length;
  return kinds
    .map(({ name, entries }) => {
      const more = entries.length - each;
      const shown = [...entries].sort((a, b) => a.score - b.score).slice(0, each);
      return `${name}${more > 0 ? ", lowest" : ""}: ${say(shown)}${more > 0 ? `; and ${more} more below target` : ""}.`;
    })
    .join(" ");
}

/** The heading and introduction for the gaps more than one assessment has. */
export const sharedGapsText = ({ group }: SocGroupReportModel): [title: string, intro: string] =>
  group.view === "time"
    ? [`Gaps still open (${group.sharedGaps.length})`, "Aspects below target now that were also below target before. These are the ones past work hasn't closed."]
    : [`Gaps they share (${group.sharedGaps.length})`, "Aspects below target in more than one assessment, the most widespread first. A shared gap can have different causes, so check those before planning shared work."];

/** The shared gaps there wasn't room to describe, by name, so none goes unmentioned. */
export const otherSharedGaps = ({ group }: SocGroupReportModel) => group.sharedGaps.slice(SHARED_GAPS_SHOWN).map((g) => g.aspect);

/** Lists of what closed, opened and fell, over time. Empty lists are left out. */
export function changeLists({ group: { changes }, digits }: SocGroupReportModel): [title: string, items: string[]][] {
  if (!changes) return [];
  const lists: [string, string[]][] = [
    [`Gaps closed (${changes.closed.length})`, changes.closed],
    [`New gaps (${changes.opened.length})`, changes.opened],
    [`Aspects that scored lower (${changes.fell.length})`, changes.fell.map((f) => `${f.aspect} (${f.from.toFixed(digits)} to ${f.to.toFixed(digits)})`)],
  ];
  return lists.filter(([, items]) => items.length > 0);
}

/** The introduction under the title: how many assessments, what they're based on and how they're being compared. */
export function groupLead({ header, group, parts }: SocGroupReportModel): string {
  const official = parts.filter((p) => p.soc.workbook).length;
  const own = parts.length - official;
  const basis = own === 0 ? "each from a SOC-CMM® workbook" : official === 0 ? "each rated with crownguard's own questions, aligned to SOC-CMM®" : `${official} from ${official === 1 ? "a SOC-CMM® workbook" : "SOC-CMM® workbooks"} and ${own} rated with crownguard's own questions`;
  return `${parts.length} assessments of security operations maturity for ${header.org}, ${basis}. ${group.view === "time" ? "They're in the order they were done, to show what has changed." : "They're side by side, to show where teams differ and what they share."}`;
}

/** What the two scales mean, for a reader who has never seen SOC-CMM. */
export const SCALES_NOTE =
  "Maturity, from 0 to 5, is how well the work is defined, repeated and improved. Capability, from 0 to 3, is how fully the technology and services do their job. Each score is shown against its target. Gaps are aspects below their maturity target.";

/** Printed at the end of both documents. */
export function aboutGroup(r: SocGroupReportModel): string[] {
  const own = r.parts.filter((p) => !p.soc.workbook).map((p) => p.label);
  return [
    `This report brings together ${r.parts.length} assessments. Each score is the one recorded in that assessment: nothing is averaged across them, because each describes a SOC against its own scope and targets. It isn't an audit or a certification.`,
    "Each aspect in scope is rated from 0 (Non-existent) to 5 (Optimising) for maturity and, for technology and services, from 0 (Incomplete) to 3 (Defined) for capability. A domain's score is the mean of its aspects in scope, and an assessment's overall maturity is the mean of its domains.",
    "Teams, tools, providers and targets change, so read each score with its date, and assess again after a major change.",
    own.length === r.parts.length
      ? "The statement below applies to every assessment in this report."
      : own.length
        ? `The statement below about crownguard's own questions applies to ${andList(own)}. The other scores come from SOC-CMM workbooks.`
        : "The scores in this report come from SOC-CMM workbooks. The statement below describes the model, and crownguard's own questions, which supply the advice on what to aim for.",
  ];
}
