import { notVerifiedText, type IdcfCell } from "../engine/idcf";
import { isOverdue } from "../engine/roadmap";
import { pct } from "../engine/percent";
import { riskScore } from "../engine/risk";
import type { Evidence } from "../format/schema";
import { andList, answerText, dayText, isIsoDate, stampText } from "../format/vocab";
import type { AiRegisterReportModel, ReportModel, SocReportModel, SocSlice } from "./model";
import { safeStampText, sentence } from "./text";

/** The report's wording that doesn't depend on its format, shared by the PDF and the accessible web page. */

export const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

export const protects = (jewels: { name: string }[]) =>
  jewels.length === 0
    ? "no recorded crown jewel (none is on this platform)"
    : jewels.length <= 3
      ? jewels.map((j) => j.name).join(", ")
      : `${jewels.slice(0, 2).map((j) => j.name).join(", ")} and ${jewels.length - 2} more`;

/** Who scanned what and when: "Prowler (AWS) 5.44.0, account 123456789012, 9 Oct 2026 at 3:04 pm". */
export const evidenceHeader = (ev: Evidence) =>
  [`${ev.source}${ev.toolVersion ? ` ${ev.toolVersion}` : ""}`, ev.account ? `account ${ev.account}` : "", safeStampText(ev.scannedAt)]
    .filter(Boolean)
    .join(", ");

export const checkSetting = (c: Evidence["checks"][number]) => `${c.count ? `${c.count}: ` : ""}${c.setting || c.id}`;
export const checkExamples = (c: Evidence["checks"][number]) => (c.examples?.length ? c.examples.join(", ") : "");

/** Sections actually rendered, for the contents page and its outline entries. */
export const tocFor = (model: ReportModel) => [
  { id: "about", title: "About this report" },
  { id: "executive-summary", title: "Executive summary" },
  { id: "crown-jewel-register", title: "Crown-jewel register" },
  { id: "risk-register", title: "Risk register" },
  { id: "findings", title: "Findings by domain" },
  ...(model.notApplicable.length ? [{ id: "not-applicable", title: "Controls marked not applicable" }] : []),
  { id: "roadmap", title: "Remediation roadmap" },
  { id: "frameworks", title: "Framework alignment" },
  ...(model.idcf ? [{ id: "idcf", title: "IDCF Data Security Levels (indicative)" }] : []),
  ...(model.essentials ? [{ id: "essentials", title: "ASD Essentials (indicative)" }] : []),
  ...(model.soc ? [{ id: "soc", title: model.soc.workbook ? "SOC-CMM maturity and capability profile" : "SOC maturity (indicative)" }] : []),
  ...(model.aiRegister ? [{ id: "ai-register", title: "AI use-case register" }] : []),
  { id: "method", title: "Method and limitations" },
  { id: "references", title: "References" },
  ...(model.scanEvidence.length ? [{ id: "appendix-a", title: "Appendix A: Scan evidence" }] : []),
];

export function strengthsText(model: ReportModel) {
  const { header: h, strengths: st, essentials, notApplicable } = model;
  const phase1 = essentials?.priorityDomains.map((d) => (d.percentage === null ? `${d.name} not assessed` : `${d.name} ${d.percentage}%`)) ?? [];
  return [
    st.assessed === 0
      ? `${h.org} has not assessed any controls yet`
      : st.inPlace > 0
        ? `${h.org} has ${st.inPlace} of the ${st.assessed} ${plural(st.assessed, "control")} assessed fully in place`
        : `${h.org} assessed ${st.assessed} ${plural(st.assessed, "control")}`,
    st.partial > 0 ? `, with a further ${st.partial} partly in place` : "",
    ".",
    st.strongDomains.length > 0 ? ` Its strongest ${plural(st.strongDomains.length, "area is", "areas are")} ${andList(st.strongDomains.slice(0, 3).map((d) => `${d.name} (${pct(d.score)})`))}.` : "",
    st.e8Reached.length > 0 ? ` It reaches indicative Essential Eight Maturity Level 1 or above for ${andList(st.e8Reached.map((r) => `${r.title.charAt(0).toLowerCase()}${r.title.slice(1)} (ML${r.level})`))}.` : "",
    phase1.length ? ` In ASD's Essentials, the priority phase 1 domains show indicative effectiveness of ${andList(phase1)}.` : "",
    notApplicable.length > 0 ? ` ${notApplicable.length} control${plural(notApplicable.length, " was", "s were")} confirmed not applicable, each with a documented reason.` : "",
  ].join("");
}

export function focusText(model: ReportModel) {
  const { risks, focus } = model;
  const top = risks[0];
  return [
    risks.length === 0
      ? `No crown jewels are recorded on ${andList(model.platformNames)} yet.`
      : `The assessment covered ${risks.length} crown jewel${plural(risks.length, "", "s")} across ${andList(model.platformNames)}.`,
    risks.length === 0
      ? ""
      : focus.highOrExtreme > 0
        ? ` ${focus.highOrExtreme} ${plural(focus.highOrExtreme, "is", "are")} rated high or extreme risk${top ? `, led by “${top.jewel.name}” (${top.band.toLowerCase()}, ${riskScore(top.score)})` : ""}${focus.quickWins.length ? ". The priority actions below start with the most serious open gaps" : ""}.`
        : " None is currently rated high or extreme risk.",
    focus.unknown > 0 ? ` ${focus.unknown} control${plural(focus.unknown, " is", "s are")} still unknown and treated as gaps until confirmed.` : "",
    focus.overdue.length > 0 ? ` ${focus.overdue.length} planned ${plural(focus.overdue.length, "action is", "actions are")} overdue.` : "",
  ].join("");
}

export function socSummaryText({ result: r, assessed, onTarget, unsure, workbook }: NonNullable<ReportModel["soc"]>) {
  if (workbook) {
    if (r.overall === null) {
      return `An official SOC-CMM® workbook (${workbook.fileName}) was imported, with no assessed maturity scores recorded yet. It is reported separately and doesn't change the risk ratings.`;
    }
    const below = assessed - onTarget;
    return `An imported SOC-CMM® workbook (${workbook.fileName}) rated security operations at ${r.overall.toFixed(2)} of 5 against a target of ${r.overallTarget.toFixed(2)}; ${below} of ${assessed} ${plural(assessed, "domain")} ${plural(below, "is", "are")} below target. It is reported separately and doesn't change the risk ratings.`;
  }
  if (r.answered === 0 || r.overall === null) return "An optional SOC maturity self-assessment was included, but none of its questions has been answered yet.";
  const below = assessed - onTarget;
  return `An optional self-assessment rated security operations at an indicative ${r.overall.toFixed(1)} of 5 against a target of ${r.overallTarget.toFixed(1)}; ${below} of ${assessed} ${plural(assessed, "domain")} ${plural(below, "is", "are")} below target.${
    unsure ? ` ${unsure} of its ${r.total} questions ${plural(unsure, "is", "are")} unanswered or unknown and scored 0.` : ""
  } It is reported separately and doesn't change the risk ratings.`;
}

export function aiSummaryText(r: NonNullable<ReportModel["aiRegister"]>) {
  if (r.entries.length === 0) return "An optional AI use-case register was included, but no use cases have been recorded yet.";
  return `The AI use-case register records ${r.entries.length} use case${plural(r.entries.length, "", "s")}, ${r.inScope} of them in scope of the DTA policy${r.undetermined ? ` and ${r.undetermined} not yet checked` : ""}. ${
    r.openGaps ? `${r.openGaps} readiness gap${plural(r.openGaps, " is", "s are")} open${r.criticalGaps ? `, ${r.criticalGaps} of them critical` : ""}.` : "No readiness gaps are open."
  }${r.examples ? ` ${r.examples} ${plural(r.examples, "entry is", "entries are")} example data, not real use cases.` : ""}`;
}

/** " Owner: Alex Chen. Due 15 January 2027 (overdue)." for whichever parts are recorded. Leave `asAt` out where a heading already says it's overdue. */
export function planSentence({ owner, due }: { owner?: string; due?: string }, asAt?: Date): string {
  return `${owner ? ` Owner: ${sentence(owner)}` : ""}${due ? ` Due ${dayText(due)}${asAt && isOverdue(due, asAt) ? " (overdue)" : ""}.` : ""}`;
}

/** Once someone has set dates, a phase and a date can disagree: overdue work can sit in the last phase. */
export const DATES_OVER_PHASES = "The phases are a suggested order. Where an action has its own due date, work to that date.";

/** Overdue actions named in the executive summary before the rest are left to the roadmap. */
export const OVERDUE_SHOWN = 5;

/** What the summary says after the overdue actions it names, or an empty string when it names them all. */
export const moreOverdue = (total: number) =>
  total > OVERDUE_SHOWN ? `${total - OVERDUE_SHOWN} more ${plural(total - OVERDUE_SHOWN, "action is", "actions are")} overdue. The remediation roadmap marks each one.` : "";

/** What the assessment covered, one line each. */
export function scopeItems(model: ReportModel): string[] {
  const { soc, aiRegister: ai, ismBaseline } = model;
  return [
    ...model.licenceNames,
    `${model.risks.length} crown jewel${plural(model.risks.length, "", "s")} and ${model.questions.length} control ${plural(model.questions.length, "question")} relevant to them`,
    ...(soc
      ? [
          soc.workbook
            ? `SOC maturity assessment: imported from ${soc.workbook.fileName} (SOC-CMM® v${soc.version}), ${soc.result.domains.length} ${plural(soc.result.domains.length, "domain")}`
            : `Optional SOC maturity self-assessment: ${soc.aspects} ${plural(soc.aspects, "aspect")} in ${soc.model.domains.length} ${plural(soc.model.domains.length, "domain")}, aligned to the SOC-CMM® v${soc.version} model`,
        ]
      : []),
    ...(ai
      ? [
          `Optional AI use-case register: ${ai.entries.length} use case${plural(ai.entries.length, "", "s")}, checked against the Policy for the responsible use of AI in government and the agentic AI addendum${ai.examples ? `, including ${ai.examples} example entr${plural(ai.examples, "y", "ies")}` : ""}`,
        ]
      : []),
    ...model.imports.map((imp) => {
      const scanned = safeStampText(imp.scannedAt);
      return `${imp.applied} answer${plural(imp.applied, "", "s")} pre-filled from an automated ${imp.source}${imp.toolVersion ? ` ${imp.toolVersion}` : ""} scan of ${imp.tenant}${scanned ? ` run ${scanned}` : ""}`;
    }),
    ...(Object.keys(model.changedFromScan).length
      ? [`${Object.keys(model.changedFromScan).length} ${plural(Object.keys(model.changedFromScan).length, "answer differs", "answers differ")} from what a scan suggested. Appendix A shows which`]
      : []),
    ...(ismBaseline ? [`ISM baseline shown: ${ismBaseline.label} (${ismBaseline.findings.length} of ${ismBaseline.totalFindings} ${plural(ismBaseline.totalFindings, "finding")} ${ismBaseline.findings.length === 1 ? "touches" : "touch"} controls it includes)`] : []),
  ];
}

export const idcfCellText = (c: IdcfCell) =>
  c.status === "gaps"
    ? `Gaps: ${c.gaps.map((q) => q.id).join(", ")}${c.notVerified.length ? `. Not verified: ${notVerifiedText(c.notVerified)}` : ""}`
    : c.status === "not-verified"
      ? `Not verified: ${notVerifiedText(c.notVerified)}`
      : c.status === "clear"
        ? "No gaps found in the questions asked"
        : "Not assessed";

export const idcfText = {
  intro: "The Industry Data Classification Framework (IDCF), published by the Department of Home Affairs in 2026, gives each item of data one of six Data Security Levels, from DSL-0 to DSL-5+. Each level states the protection the data needs against physical, cyber and authorised-person events. The IDCF does not prescribe controls. It treats cyber controls equivalent to Essential Eight Maturity Level 1, 2 or 3 as meeting the cyber part of DSL-2, DSL-3 or DSL-4, and names Microsoft's Essential Eight guidance for Microsoft 365 and the CIS Google Workspace Benchmark for Google Workspace. The tables show, for each platform and level, whether the questions asked found gaps. Premises security, personnel vetting, training and, for DSL-4, data residency and jurisdiction are largely outside a cloud configuration review, so no level is shown as met.",
  limits: "Microsoft 365 at Essential Eight Maturity Level 3 \"may be\" DSL-4 appropriate, by agreement with the data recipient. Devices that cache or sync the data are part of the system. The IDCF has no certification or assurance process: a data owner should seek assurance, for example a Statement of System Security, before relying on a system for a given level.",
  unclassified: "Crown jewels without a level are not classified under the IDCF; under the IDCF, unlabelled data is unclassified, not DSL-0.",
};

/** Copyright and licence notices the report has to carry for the material it uses. */
export function sourceNotices(model: ReportModel): string[] {
  return [
    ...(model.idcf ? ["Contains material adapted from the Industry Data Classification Framework, © Commonwealth of Australia 2026 and © Commonwealth Scientific and Industrial Research Organisation (CSIRO) 2026, licensed under CC BY 4.0 (creativecommons.org/licenses/by/4.0), and from “IDCF: A guide to system security”, Australian Government Department of Home Affairs, CC BY 3.0 AU. Summaries are crownguard's own and do not imply endorsement."] : []),
    ...(model.ism.length ? ["ISM control titles are shortened statements from the Information Security Manual, © Commonwealth of Australia 2024, generated from ASD's ISM OSCAL catalogue and used under CC BY 4.0 (creativecommons.org/licenses/by/4.0), Coat of Arms and ASD logo excepted. The shortening is crownguard's own and does not imply endorsement."] : []),
    ...(model.essentials ? [`ASD Essentials action titles are shortened statements from ${model.essentials.framework.name}, © Commonwealth of Australia 2026, used under CC BY 4.0 (creativecommons.org/licenses/by/4.0), Coat of Arms and ASD logo excepted. The shortening and the indicative ratings are crownguard's own and do not imply endorsement.`] : []),
  ];
}

/** What the standalone AI register is, and isn't. The first part has no heading of its own. */
export function aboutRegister({ header: h, aiRegister }: AiRegisterReportModel): { title?: string; text: string }[] {
  const generated = stampText(h.generatedAt);
  return [
    {
      text: `This is the register of AI use cases kept by ${h.org}, recorded with the minimum fields in the Digital Transformation Agency's Standard for accountability. It was prepared with crownguard, a guided self-assessment, from entries the organisation recorded itself. It is not an audit or a certification.`,
    },
    { title: "Who the policy applies to", text: aiRegister.model.appliesTo },
    {
      title: "A point-in-time register",
      text: `${h.answersAsAt ? `It reflects the entries and answers recorded as at ${stampText(h.answersAsAt)} and was generated on ${generated}.` : `It was generated on ${generated}.`} Use cases, owners, dates and policy guidance all change, so update the register after any significant change and review it at least once a year.`,
    },
    {
      title: "Readiness is an indicative self-check",
      text: "Each use case's readiness is crownguard's severity-weighted summary of the requirements in the policy for the responsible use of AI in government, its standards and guidance, and the agentic AI addendum. It is an indicative self-check, not a policy compliance finding and not an assessment by the DTA. The risk ratings are copied from the organisation's own AI impact assessment; crownguard records them and doesn't work them out.",
    },
  ];
}

/** In place of what's working well, when nothing is fully in place, with the next step if there is one. */
export function noPassesText({ focus, roadmap }: ReportModel): string {
  const next = focus.quickWins.length
    ? " Start with the priority actions below."
    : roadmap.some((r) => r.answer === undefined)
      ? " Answer the remaining control questions to see which actions come first."
      : "";
  return `No controls are fully in place yet.${next}`;
}

/**
 * One control in place, as it was answered. It repeats the question rather than what a good answer looks like, which is
 * more than anyone said, and doesn't hide a scan that found otherwise.
 */
export function passText({ changedFromScan }: ReportModel, q: { id: string; question: string }): string {
  const scan = changedFromScan[q.id];
  return `${q.question} Answered Yes${scan ? `, although a scan suggested ${answerText(scan)}` : ""}.`;
}

/** For the scan evidence: the answer in this report, where it isn't the one the scan suggested. */
export const answerAgainstScan = ({ changedFromScan, answers }: ReportModel, questionId: string): string | undefined =>
  Object.hasOwn(changedFromScan, questionId)
    ? `Answered ${answerText(answers[questionId])} in this assessment, although the scan suggested ${answerText(changedFromScan[questionId])}.`
    : undefined;

/** The points an executive should take from one SOC assessment. */
export function socTakeaways(soc: SocSlice): string[] {
  const fmt = (n: number | null) => (n === null ? "–" : n.toFixed(soc.workbook ? 2 : 1));
  const assessed = soc.result.domains.filter((d) => d.maturity !== null);
  const sorted = [...assessed].sort((a, b) => (b.maturity ?? 0) - (a.maturity ?? 0));
  const [strongest, weakest] = [sorted[0], sorted.at(-1)];
  const top = soc.result.priorities.slice(0, 3);
  const hasAssessedAspects = soc.result.domains.some((d) => d.aspects.some((a) => a.inScope && a.maturity !== null));
  return [
    soc.result.overall !== null
      ? `Overall SOC maturity stands at ${fmt(soc.result.overall)} / 5 against an average domain target of ${fmt(soc.result.overallTarget)} (${soc.onTarget} of ${soc.assessed} assessed ${plural(soc.assessed, "domain")} at or above target).`
      : "No in-scope domains have recorded maturity scores yet.",
    ...(strongest && weakest && strongest.maturity !== null && weakest.maturity !== null && strongest.maturity > weakest.maturity
      ? [`Strongest domain: ${strongest.name} (${fmt(strongest.maturity)} / 5). Lowest-scoring domain: ${weakest.name} (${fmt(weakest.maturity)} / 5, target ${fmt(weakest.target.maturity)}).`]
      : []),
    ...(soc.overallCapability !== null
      ? [`Technology and services capability averages ${fmt(soc.overallCapability)} / 3${soc.overallCapabilityTarget !== null ? ` against a target of ${fmt(soc.overallCapabilityTarget)}` : ""}.`]
      : []),
    ...(top.length > 0
      ? [`Immediate focus areas (largest maturity gaps): ${andList(top.map((p) => `${p.aspect.name} (${fmt(p.score)} vs ${fmt(p.target)})`))}.`]
      : hasAssessedAspects
        ? ["Every assessed in-scope aspect currently meets or exceeds its domain maturity target."]
        : []),
  ];
}

/** What a SOC-CMM workbook records about the SOC and how it was assessed, for every format of a standalone report. */
export function socProfileRows({ workbook }: Pick<SocSlice, "workbook">): [string, string][] {
  const p = workbook?.profile;
  if (!p) return [];
  const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(", ");
  const rows: [string, string | undefined][] = [
    ["Assessment date", p.assessmentDate && isIsoDate(p.assessmentDate) ? dayText(p.assessmentDate) : p.assessmentDate],
    ["Assessed by", p.assessors],
    ["Departments", p.departments],
    ["Type of assessment", joined(p.assessmentType, p.assessmentStyle)],
    ["Sector and size", joined(p.sector, p.businessSize)],
    ["SOC model and size", joined(p.organisationalModel, p.socSize)],
    ["Years operating", p.yearsOperating],
    ["Region", joined(p.region, p.geographicOperation)],
    ["Purpose", p.purpose],
    ["Scope", p.scope],
    ["General notes", p.notes],
  ];
  return rows.filter((r): r is [string, string] => !!r[1]?.trim());
}

/** What a standalone SOC report is, when it's from and how its scores work. */
export function aboutSoc({ header: h, soc }: SocReportModel): { title?: string; text: string }[] {
  const wb = soc.workbook;
  return [
    {
      text: wb
        ? `This executive report summarises the SOC-CMM®${wb.version ? ` v${wb.version}` : ""} assessment for ${h.org}, imported directly from ${wb.fileName} across ${soc.result.domains.length} ${plural(soc.result.domains.length, "domain")} and ${soc.aspects} ${plural(soc.aspects, "aspect")}. Scores reflect the calculations recorded in the source workbook and are not an independent third-party audit or certification.`
        : `This is an indicative self-assessment of security operations maturity for ${h.org}, structured on the five domains and ${soc.aspects} ${plural(soc.aspects, "aspect")} of the SOC-CMM® v${soc.version} model. It was prepared with crownguard from answers recorded by the organisation itself. It is not a formal SOC-CMM assessment, an audit or a certification.`,
    },
    {
      title: "A point-in-time snapshot",
      text: `${h.answersAsAt ? `It reflects the ${wb ? "workbook imported" : "answers recorded"} as at ${stampText(h.answersAsAt)} and was generated on ${stampText(h.generatedAt)}.` : `It was generated on ${stampText(h.generatedAt)}.`} Operations, tooling, staffing and managed service contracts all change, so revisit these ratings periodically and after major operational changes.`,
    },
    {
      title: "How scoring works",
      text: "Each in-scope aspect is rated 0 to 5 for maturity (0 Non-existent to 5 Optimising) and, for technology and services, 0 to 3 for capability (0 Incomplete to 3 Defined). Aspects marked out of scope are excluded from domain averages.",
    },
  ];
}
