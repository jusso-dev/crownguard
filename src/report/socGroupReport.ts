import type { Catalogue, SocModel, Source } from "../content/schema";
import { aspectLevel, firstStep, levelName, unratedText } from "../engine/soc";
import { socGroup, type SocGroupResult, type SocGroupView } from "../engine/socGroup";
import { emptyAssessment } from "../format/empty";
import type { Assessment } from "../format/schema";
import { dayText, isIsoDate, socProviders } from "../format/vocab";
import { buildSocReport, type DocumentHeader, type SocSlice } from "./model";

/** What the user gathered: two or more assessments with SOC scores, and the words that explain them. */
export interface SocGroupInput {
  org: string;
  branding: Assessment["branding"];
  view: SocGroupView;
  /** The author's own introduction: why these were done, and what the reader should decide. */
  about: string;
  entries: { label: string; date?: string; context: string; assessment: Assessment }[];
}

interface SocGroupPart {
  label: string;
  /** "12 March 2026", or "Date not recorded". */
  dateText: string;
  context: string;
  soc: SocSlice;
  /** "Scope", "Assessed by" and so on, from the workbook. */
  profile: [string, string][];
  /** Domain by domain, as text ready to print. */
  domains: { name: string; score: string; level: string; target: string; gap: string; capability: string; below: boolean }[];
  priorities: { name: string; domain: string; score: string; target: string; advice: string }[];
  /** Aspects below target that `priorities` leaves out. */
  morePriorities: number;
}

export interface SocGroupReportModel {
  header: DocumentHeader;
  model: SocModel;
  title: string;
  about: string;
  group: SocGroupResult;
  parts: SocGroupPart[];
  /** The one-line summary of each assessment, in order. */
  glance: { label: string; date: string; maturity: string; target: string; level: string; capability: string; onTarget: string; gaps: string }[];
  sources: Source[];
  /** Decimals to show: two when any score came from a workbook, as SOC-CMM reports them. */
  digits: number;
}

const PRIORITIES_SHOWN = 5;
/** Shared gaps listed before the rest are counted. */
export const SHARED_GAPS_SHOWN = 8;

const profileOf = (soc: SocSlice): [string, string][] => {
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
      ["Notes in the workbook", p?.notes],
      ["Source", soc.workbook ? `${soc.workbook.fileName} (SOC-CMM v${soc.version})` : `crownguard's own questions, aligned to SOC-CMM v${soc.version}`],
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
  const entries = input.entries.map((e) => ({ ...e, label: e.label.trim() || "Untitled assessment", date: e.date && isIsoDate(e.date) ? e.date : undefined, soc: buildSocReport(catalogue, e.assessment, generatedAt).soc }));
  const digits = entries.some((e) => e.soc.workbook) ? 2 : 1;
  const say = (n: number | null) => (n === null ? "–" : n.toFixed(digits));
  const group = socGroup(
    model,
    entries.map((e) => ({ label: e.label, date: e.date, result: e.soc.result, capability: e.soc.overallCapability, capabilityTarget: e.soc.overallCapabilityTarget, version: e.soc.version, fromWorkbook: !!e.soc.workbook })),
    input.view,
  );
  const ordered = group.entries.map((g) => entries.find((e) => e.soc.result === g.result)!);

  const parts = ordered.map(({ label, date, context, soc }): SocGroupPart => {
    const { result } = soc;
    return {
      label,
      dateText: date ? dayText(date) : "Date not recorded",
      context: context.trim(),
      soc,
      profile: profileOf(soc),
      domains: result.domains.map((d) => ({
        name: d.name,
        score: say(d.maturity),
        level: d.maturity === null ? "Not assessed" : levelName(model, "maturity", d.maturity, d.aspects),
        target: say(d.target.maturity),
        gap: d.maturity === null ? "–" : say(Math.max(0, Number(say(d.target.maturity)) - Number(say(d.maturity)))),
        capability: d.target.capability === undefined ? "–" : d.capability === null ? "Not assessed" : `${say(d.capability)} of 3 (target ${say(d.target.capability)})`,
        below: d.maturity !== null && d.maturity < d.target.maturity,
      })),
      priorities: result.priorities.slice(0, PRIORITIES_SHOWN).map((p) => ({
        name: p.aspect.name,
        domain: p.domain,
        score: p.unrated ? unratedText(p.unrated) : `${say(p.score)}, ${aspectLevel(model, "maturity", p.aspect)}`,
        target: say(p.target),
        advice: [p.unrated && firstStep[p.unrated], p.aim && `Aim for ${p.aim.level}, ${p.aim.name}: ${p.aim.description}`].filter(Boolean).join(" "),
      })),
      morePriorities: Math.max(0, result.priorities.length - PRIORITIES_SHOWN),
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
      maturity: say(soc.result.overall),
      target: say(soc.result.overallTarget),
      level: soc.result.overall === null ? "Not assessed" : levelName(model, "maturity", soc.result.overall, soc.result.domains.flatMap((d) => d.aspects)),
      capability: soc.overallCapability === null ? "–" : say(soc.overallCapability),
      onTarget: `${soc.onTarget} of ${soc.assessed}`,
      gaps: String(soc.result.priorities.length),
    })),
    sources,
    digits,
  };
}

/** "Sydney 2.0, Perth not answered (scored 0)": how each assessment does on a shared gap. */
export const sharedGapScores = (r: SocGroupReportModel, gap: SocGroupResult["sharedGaps"][number]) =>
  gap.entries.map((e) => `${r.group.entries[e.index].label} ${e.unrated ? unratedText(e.unrated) : e.score.toFixed(r.digits)}`).join("; ");

/** The heading and introduction for the gaps more than one assessment has. */
export const sharedGapsText = ({ group }: SocGroupReportModel): [title: string, intro: string] =>
  group.view === "time"
    ? [`Gaps still open (${group.sharedGaps.length})`, "Aspects below target now that were also below target before. These are the ones past work hasn't closed."]
    : [`Gaps they share (${group.sharedGaps.length})`, "Aspects below target in more than one assessment, the most widespread first. These are where one piece of work can help most."];

/** The introduction under the title: how many assessments, and how they're being compared. */
export const groupLead = ({ header, group, parts }: SocGroupReportModel) =>
  `${parts.length} SOC-CMM® assessments for ${header.org}, ${group.view === "time" ? "in the order they were done, to show what has changed" : "side by side, to show where teams differ and what they share"}.`;

/** Printed at the end of both documents. */
export const aboutGroup = (r: SocGroupReportModel): string[] => [
  `This report brings together ${r.parts.length} assessments of security operations maturity. Each score is the one recorded in that assessment: nothing is averaged across them, because SOC-CMM describes each SOC against its own scope and targets. It isn't an audit or a certification.`,
  "Each aspect in scope is rated from 0 (Non-existent) to 5 (Optimising) for maturity and, for technology and services, from 0 (Incomplete) to 3 (Defined) for capability. A domain's score is the mean of its aspects in scope, and an assessment's overall maturity is the mean of its domains.",
  "Teams, tools, providers and targets change, so read each score with its date, and assess again after a major change.",
];
