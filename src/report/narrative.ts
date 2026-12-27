import { isOverdue } from "../engine/roadmap";
import { pct } from "../engine/percent";
import { riskScore } from "../engine/risk";
import type { Evidence } from "../format/schema";
import { andList, dayText } from "../format/vocab";
import type { ReportModel } from "./model";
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
    st.strongDomains.length > 0 ? ` Its strongest areas are ${andList(st.strongDomains.slice(0, 3).map((d) => `${d.name} (${pct(d.score)})`))}.` : "",
    st.e8Reached.length > 0 ? ` It reaches indicative Essential Eight Maturity Level 1 or above for ${andList(st.e8Reached.map((r) => `${r.title.toLowerCase()} (ML${r.level})`))}.` : "",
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
        ? ` ${focus.highOrExtreme} ${plural(focus.highOrExtreme, "is", "are")} rated high or extreme risk${top ? `, led by “${top.jewel.name}” (${top.band.toLowerCase()}, ${riskScore(top.score)})` : ""}, and the priority actions below address them first.`
        : " None is currently rated high or extreme risk.",
    focus.unknown > 0 ? ` ${focus.unknown} control${plural(focus.unknown, " is", "s are")} still unknown and treated as gaps until confirmed.` : "",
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

/** " Owner Alex Chen. Due 15 January 2027 (overdue)." for whichever parts are recorded. */
export function planSentence({ owner, due }: { owner?: string; due?: string }, asAt: Date): string {
  return `${owner ? ` Owner: ${sentence(owner)}` : ""}${due ? ` Due ${dayText(due)}${isOverdue(due, asAt) ? " (overdue)" : ""}.` : ""}`;
}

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
      return `${imp.applied} answer${plural(imp.applied, "", "s")} pre-filled from an automated ${imp.source}${imp.toolVersion ? ` ${imp.toolVersion}` : ""} scan of ${imp.tenant}${scanned ? ` run ${scanned}` : ""}, then reviewed by the assessor`;
    }),
    ...(ismBaseline ? [`ISM baseline shown: ${ismBaseline.label} (${ismBaseline.findings.length} of ${ismBaseline.totalFindings} ${plural(ismBaseline.totalFindings, "finding")} ${ismBaseline.findings.length === 1 ? "touches" : "touch"} controls it includes)`] : []),
  ];
}
