import type { Catalogue, Source } from "../content/schema";
import { registerTable } from "../engine/aiExport";
import { essentialsScopeNote, gapLabels, ratingLabels } from "../engine/essentials";
import { pct } from "../engine/percent";
import { bandOf, RISK_SCALE, riskScore } from "../engine/risk";
import type { ExportTable } from "../engine/riskExport";
import { phases } from "../engine/roadmap";
import { socAspectsTable, socDomainsTable, socNistCsfTable, socPrioritiesTable } from "../engine/socExport";
import type { Assessment } from "../format/schema";
import { andList, answerText, classifications, dsls, exposures, regulations, stampText } from "../format/vocab";
import { methodParagraphs } from "./method";
import { buildReport, type ReportModel } from "./model";
import {
  aiSummaryText,
  checkExamples,
  checkSetting,
  evidenceHeader,
  focusText,
  idcfCellText,
  idcfText,
  planSentence,
  plural,
  protects,
  scopeItems,
  socSummaryText,
  sourceNotices,
  strengthsText,
  tocFor,
} from "./narrative";
import { firstSentence, sentence } from "./text";

/** Markup that is already safe. Everything else put into `html` is escaped. */
class Markup {
  constructor(readonly text: string) {}
}
type Part = Markup | string | number | false | null | undefined | Part[];

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => escapes[c]);

const toMarkup = (part: Part): string =>
  part instanceof Markup
    ? part.text
    : Array.isArray(part)
      ? part.map(toMarkup).join("")
      : part === false || part === null || part === undefined
        ? ""
        : escapeHtml(String(part));

const html = (strings: TemplateStringsArray, ...parts: Part[]) =>
  new Markup(strings.reduce((out, s, i) => out + toMarkup(parts[i - 1]) + s));

/** Colours are fixed or already darkened to read on white, and nothing is told by colour alone. */
const styles = (heading: string) => `
:root { color-scheme: light; }
body { margin: 0; background: #fff; color: #1c2333; font: 1rem/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
body > * { max-width: 72rem; margin-inline: auto; padding-inline: 1rem; }
h1, h2, h3, h4, a, .skip { color: ${heading}; }
h1 { font-size: 2rem; line-height: 1.2; margin: .5rem 0; }
h2 { font-size: 1.5rem; margin: 3rem 0 .5rem; padding-top: 1rem; border-top: 2px solid ${heading}; }
h3 { font-size: 1.2rem; margin: 2rem 0 .5rem; }
h4 { font-size: 1rem; margin: 1.5rem 0 .25rem; }
p, li, dd { max-width: 75ch; overflow-wrap: anywhere; }
.typed { white-space: pre-line; }
.small { color: #4b5468; font-size: .9rem; }
.marking { text-align: center; font-weight: 700; }
.logo { max-width: 15rem; max-height: 5rem; }
.scroll { overflow-x: auto; margin: 1rem 0; }
:focus-visible { outline: 3px solid ${heading}; outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; }
caption { text-align: left; font-weight: 600; padding-bottom: .5rem; }
th, td { border: 1px solid #8a93a6; padding: .5rem; text-align: left; vertical-align: top; min-width: 5rem; }
thead th { background: #eef0f4; }
dl { display: grid; grid-template-columns: minmax(8rem, 16rem) 1fr; gap: .25rem 1rem; }
dt { font-weight: 600; }
dd { margin: 0; }
.skip { position: absolute; left: -999rem; }
.skip:focus { position: static; display: block; padding: .75rem 1rem; }
@media (max-width: 40rem) { dl { display: block; } dd { margin-bottom: .5rem; } }
@media print { .skip { display: none; } .scroll { overflow: visible; } h2, h3, h4 { break-after: avoid; } tr { break-inside: avoid; } }
`;

let tables = 0;

/** A table with a caption, column headings, and the first cell of each row as its heading. Wide ones scroll on their own. */
function table(caption: string, headers: string[], rows: Part[][]): Markup {
  const id = `table-${++tables}`;
  return html`<div class="scroll" role="region" aria-labelledby="${id}" tabindex="0"><table>
<caption id="${id}">${caption}</caption>
<thead><tr>${headers.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
<tbody>${rows.map(([first, ...rest]) => html`<tr><th scope="row">${first}</th>${rest.map((c) => html`<td class="typed">${c === "" ? "–" : c}</td>`)}</tr>`)}</tbody>
</table></div>
`;
}
const exported = (caption: string, { headers, rows }: ExportTable) => rows.length > 0 && table(caption, headers, rows);

const list = (items: Part[]) => html`<ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`;
const details = (rows: [string, Part][]) => html`<dl>${rows.map(([k, v]) => html`<dt>${k}</dt><dd class="typed">${v}</dd>`)}</dl>`;
const link = (url: string) => (/^https?:\/\//.test(url) ? html`<a href="${url}">${url}</a>` : url);
const source = (s: Source) => html`<strong>${s.publisher}.</strong> ${sentence(s.title)} Retrieved ${s.retrieved}.<br>${link(s.url)}`;

const noJewels = "No crown jewels are recorded on the selected platforms.";
const scale = Array.from({ length: RISK_SCALE }, (_, i) => i + 1);

function about(m: ReportModel): Part {
  const { header: h } = m;
  return html`<p>This report assesses how well ${h.org} protects its crown jewels in ${andList(m.platformNames)}. It was prepared with crownguard, a guided self-assessment, from answers given by the organisation. It is not an audit or a certification.</p>
<h3>A point-in-time assessment</h3>
<p>${h.answersAsAt && `It reflects answers recorded as at ${stampText(h.answersAsAt)}. `}It was generated on ${stampText(h.generatedAt)}. Configurations, licences, threats and vendor guidance all change, so the findings may not hold after this date. Reassess after any significant change, and at least once a year.</p>
<h3>Scope</h3>
${list(scopeItems(m))}
<h3>Standards and guidance assessed against</h3>
${table("Standards and guidance", ["Standard or guidance", "Publisher", "How it is used"], m.frameworksUsed.map((f) => [f.name, f.publisher, f.role]))}
<p>Mappings are indicative: they show which recommendations each question relates to, not formal compliance.</p>`;
}

function summary(m: ReportModel): Part {
  const { strengths: st, focus } = m;
  return html`<p>${strengthsText(m)}</p>
<p>${focusText(m)}</p>
${m.soc && html`<p>${socSummaryText(m.soc)}</p>`}
${m.aiRegister && html`<p>${aiSummaryText(m.aiRegister)}</p>`}
<h3>Key figures</h3>
${details([
  ["Controls in place", st.assessed === 0 ? "None assessed yet" : `${st.inPlace} of ${st.assessed}${st.partial ? `, plus ${st.partial} partly in place` : ""}`],
  ["Control posture", `${pct(m.posture.score)}, weighted by severity`],
  ["High or extreme risks", m.risks.length ? `${focus.highOrExtreme} of ${m.risks.length} ${plural(m.risks.length, "crown jewel")}` : "No crown jewels recorded"],
])}
<h3>What's working well</h3>
${st.passes.length ? list(st.passes.map((q) => `${firstSentence(q.yesLooksLike)} (${q.id})`)) : html`<p>No controls are fully in place yet. The priority actions below are the quickest wins.</p>`}
<h3>Where to focus</h3>
${
  m.risks.length
    ? table(
        `Risk heatmap: crown jewels by impact (rows) and likelihood (columns), each 1 to ${RISK_SCALE}`,
        ["Impact", ...scale.map((l) => `Likelihood ${l}`)],
        [...scale].reverse().map((impact) => [
          `Impact ${impact}`,
          ...scale.map((l) => {
            const here = m.risks.filter((r) => r.impact === impact && r.likelihood === l).map((r) => r.jewel.name);
            return `${bandOf(impact * l)}${here.length ? `: ${here.join(", ")}` : ""}`;
          }),
        ]),
      )
    : html`<p>${noJewels}</p>`
}
${
  focus.quickWins.length > 0 &&
  html`<h3>Priority actions (next 30 days)</h3>
<ol>${focus.quickWins.map((r) => html`<li><strong>${firstSentence(r.question.remediation)}</strong> Protects ${protects(r.jewels)}. Effort ${r.question.effort}.${planSentence(r, m.header.generatedAt)}</li>`)}</ol>`
}`;
}

function jewelRegister(m: ReportModel): Part {
  if (!m.risks.length) return html`<p>${noJewels}</p>`;
  return html`<p>The systems and information whose compromise would most seriously harm the organisation, as identified during this assessment. Impact ratings use 1 (minimal) to ${RISK_SCALE} (severe).</p>
${m.risks.map(
  ({ jewel: j, assetTypeName }) => html`<h3>${j.name}</h3>
${details([
  ["Type", assetTypeName],
  ["Classification", classifications[j.classification]],
  ["IDCF Data Security Level", j.dsl ? dsls[j.dsl] : "Not classified"],
  ["Impact if exposed (confidentiality)", j.confidentiality],
  ["Impact if tampered with (integrity)", j.integrity],
  ["Impact if unavailable (availability)", j.availability],
  ["Obligations", j.regulations.map((x) => regulations[x]).join("; ") || "None recorded"],
  ["Exposure", j.exposures.map((x) => exposures[x]).join("; ") || "None recorded"],
  ["Supports", j.businessProcesses || "None recorded"],
  ...(j.description ? [["Description", j.description] satisfies [string, Part]] : []),
])}`,
)}`;
}

function riskRegister(m: ReportModel): Part {
  if (!m.risks.length) return html`<p>${noJewels}</p>`;
  return html`<p>Risk is impact × likelihood, out of ${RISK_SCALE * RISK_SCALE}. Impact is the highest of the confidentiality, integrity and availability ratings, raised one level for regulated or highly confidential data. Likelihood reflects unmet controls weighted by severity, plus recorded exposures.</p>
${table("Crown jewels, highest risk first", ["Crown jewel", "Risk", "Score", "Impact", "Likelihood", "Confidence", "Gaps"], m.risks.map((r) => [r.jewel.name, r.band, riskScore(r.score), r.impact, r.likelihood, pct(r.confidence), r.gaps.length]))}
${m.risks.map(
  (r) => html`<h3>${r.jewel.name}: gaps</h3>
${r.gaps.length ? list(r.gaps.map((g) => `${g.question.question} Answer: ${answerText(g.answer)}. Severity: ${g.question.severity}. (${g.question.id})`)) : html`<p>All relevant controls are in place.</p>`}`,
)}`;
}

function findings(m: ReportModel): Part {
  return html`<p>Every control that isn't fully in place, grouped by domain, with the recommended fix.</p>
${table("Control posture by domain", ["Domain", "In place, weighted by severity"], m.domains.map((d) => [d.name, pct(d.score)]))}
${
  m.findings.length
    ? m.findings.map(
        ({ domain, items }) => html`<h3>${domain.name}</h3>
${items.map(
  (f) => html`<h4>${f.question.question}</h4>
${details([
  ["Severity", f.question.severity],
  ["Answer", answerText(f.answer)],
  ["Why it matters", f.question.why],
  ["Recommendation", f.question.remediation],
  ["Effort", f.question.effort],
  ...(f.licenceGap.length ? [["Licence needed", f.licenceGap.join(", ")] satisfies [string, Part]] : []),
  ...(f.owner || f.due ? [["Plan", planSentence(f, m.header.generatedAt).trim()] satisfies [string, Part]] : []),
  ...(f.note ? [["Note", f.note] satisfies [string, Part]] : []),
  ...(f.evidence ? [["Scan evidence", html`${evidenceHeader(f.evidence)}. Listed in <a href="#appendix-a">Appendix A</a>.`] satisfies [string, Part]] : []),
  ...(f.ismBaseline.length && m.ismBaseline ? [[`ISM ${m.ismBaseline.label} controls`, f.ismBaseline.join(", ")] satisfies [string, Part]] : []),
  ["References", [f.question.id, ...f.refs].join("; ")],
])}`,
)}`,
      )
    : html`<p>No open findings: every control in scope is fully in place or confirmed not applicable.</p>`
}`;
}

function roadmap(m: ReportModel): Part {
  const open = phases.map((phase) => ({ phase, items: m.roadmap.filter((r) => r.phase === phase) })).filter((p) => p.items.length);
  return html`<p>Gaps ranked by how much risk they remove, per unit of effort. Critical gaps that can be fixed with small or medium effort are brought into the first 30 days.</p>
${
  open.length
    ? open.map(({ phase, items }) =>
        table(
          phase,
          ["Action", "Control", "Severity", "Effort", "Protects", "Owner and due date"],
          items.map((r) => [
            firstSentence(r.question.remediation),
            `${r.question.question} (${r.question.id})`,
            r.question.severity,
            r.question.effort,
            r.jewels.map((j) => j.name).join(", ") || protects(r.jewels),
            planSentence(r, m.header.generatedAt).trim() || "Not planned yet",
          ]),
        ),
      )
    : html`<p>No remediation actions are open.</p>`
}`;
}

function frameworks(m: ReportModel): Part {
  const refs = (caption: string, rows: ReportModel["ism"]) => table(caption, ["Reference", "Title", "Status"], rows.map((r) => [`${r.frameworkName} ${r.ref}`, r.title ?? "", r.status]));
  return html`<p>How your answers map to published frameworks. These are indicative: they cover only the cloud-platform controls asked in this assessment and are not a formal audit.</p>
<h3>ASD Essential Eight (indicative maturity)</h3>
${table(
  "Essential Eight strategies",
  ["Mitigation strategy", "Indicative level", "Asked up to", "Blocking gaps"],
  m.e8.map((r) => [r.title, r.level === null ? "Not assessed" : `ML${r.level}`, r.ceiling ? `ML${r.ceiling}` : "", r.blockers.map((q) => q.id).join(", ") || (r.unasked ? `ML${r.unasked} not covered by this assessment` : "")]),
)}
<h3>NIST CSF 2.0 functions</h3>
${table("NIST CSF 2.0 functions", ["Function", "In place, weighted by severity", "Subcategories covered"], m.csf.map((c) => [c.fn, pct(c.score), c.subcategories]))}
${m.cis.length > 0 && html`<h3>CIS Benchmark recommendations</h3><p>Recommendation numbers and titles only. Refer to the CIS Benchmark for audit and remediation procedures.</p>${refs("CIS Benchmark recommendations", m.cis)}`}
${m.ism.length > 0 && html`<h3>${m.ismName} controls</h3><p>Control ids and shortened statements generated from ASD's ISM OSCAL catalogue; the ISM itself has the full guidance. Alignment is indicative.</p>${refs("ISM controls", m.ism)}`}`;
}

const idcf = (d: NonNullable<ReportModel["idcf"]>): Part => html`<p>${idcfText.intro}</p>
${d.platforms.map(
  (p) => html`<h3>${p.name}</h3>
${table(`${p.name}: what the answers say about each level`, ["Level", "Physical (devices)", "Cyber (Essential Eight)", "Authorised person"], p.rows.map((r) => [`DSL-${r.level}`, idcfCellText(r.physical), idcfCellText(r.cyber), idcfCellText(r.person)]))}
<p><strong>Whole system and data movement (every level from DSL-2):</strong> ${idcfCellText(p.system)}.</p>`,
)}
<p>${idcfText.limits}</p>
${d.jewels.map((j) => html`<p>${j.text}</p>`)}
${d.unclassified && d.jewels.length > 0 && html`<p>${idcfText.unclassified}</p>`}`;

function essentials(e: NonNullable<ReportModel["essentials"]>): Part {
  const id = (action: string) => (e.framework.provisional ? `${action} (provisional ID)` : action);
  return html`<p>Indicative effectiveness ratings against ASD's ${e.framework.name}. Nothing here is calculated from Essential Eight maturity levels, and this is not a formal Essentials assessment.</p>
<p>${essentialsScopeNote}</p>
${table(
  "Summary by domain",
  ["Domain", "Phase", "Effective", "Fully effective", "Partially effective", "Not effective", "Not assessed"],
  e.domains.map((d) => [d.name, d.type === "capability" ? "All phases" : `Phase ${d.phases.join(", ")}`, d.percentage === null ? "Not assessed" : `${d.percentage}%`, d.counts["fully-effective"], d.counts["partially-effective"], d.counts["not-effective"], d.counts["not-assessed"]]),
)}
${e.domains.map((d) => {
  const rows = d.principles.flatMap((p) =>
    p.actions.flatMap((a) => (a.rating === null ? [] : [[`${p.id} ${p.name} (${ratingLabels[p.rating]})`, id(a.id), a.title, ratingLabels[a.rating], a.evidence.map((x) => x.question.id).join(", ") || "None asked"]])),
  );
  return html`<h3>${d.name}</h3>${rows.length ? table(`${d.name}: actions`, ["Principle", "Action", "What it asks (shortened)", "Rating", "Questions"], rows) : html`<p>No applicable actions in this domain: all mapped controls were confirmed not applicable.</p>`}`;
})}
<h3>Essential Eight to Essentials gap view</h3>
${table("Gap analysis findings, not ratings", ["Principle", "Essential Eight strategies", "Gap analysis finding"], e.gaps.map((g) => [`${g.principle} ${g.name}`, g.strategyTitles.join(", ") || "No Essential Eight equivalent", g.gap ? gapLabels[g.gap] : "Not enough answers"]))}`;
}

const soc = (catalogue: Catalogue, assessment: Assessment, s: NonNullable<ReportModel["soc"]>): Part => html`<p>${socSummaryText(s)}</p>
${exported("SOC domains", socDomainsTable(catalogue, assessment))}
${exported("SOC aspects", socAspectsTable(catalogue, assessment))}
${exported("Priorities and capability gaps, largest first", socPrioritiesTable(catalogue, assessment))}
${s.workbook?.nistCsf && exported(`${s.workbook.nistCsf.version} alignment`, socNistCsfTable(assessment))}
<p>${s.model.attribution}</p>
${s.source && html`<p>Source: ${link(s.source.url)}</p>`}
${s.licence && html`<p>Licence: ${link(s.licence.url)}</p>`}
<p>The protective marking applies to this organisation's answers and results, not to the CC BY-SA question text.</p>`;

function aiRegister(catalogue: Catalogue, assessment: Assessment, m: ReportModel): Part {
  const { headers, rows } = registerTable(catalogue, assessment, { asAt: m.header.generatedAt });
  if (!rows.length) return html`<p>No use cases have been recorded yet.</p>`;
  return html`<p>${aiSummaryText(m.aiRegister!)}</p>
${rows.map((row) => html`<h3>${row[0] || "Unnamed use case"}</h3>${details(headers.map((h, i) => [h, row[i] || "Not recorded"]))}`)}`;
}

const evidence = (m: ReportModel): Part =>
  html`<p>Every mapped scan check for controls in scope, including passing controls.</p>
${m.scanEvidence.map(
  ({ question: q, evidence: ev }) => html`<h3>${q.id}: ${q.question}</h3>
<p>${evidenceHeader(ev)}</p>
${table(`Checks for ${q.id}`, ["Setting", "Status", "Expected", "Examples"], ev.checks.map((c) => [checkSetting(c), c.status, c.expected, checkExamples(c)]))}`,
)}`;

/**
 * The full crown-jewel report as one accessible web page: real headings, lists and tables that a screen reader can move
 * through, which the PDF can't offer. It runs no script and loads nothing, so it can be read offline and shared like
 * the PDF. The figures and most of the wording come from the same model and text as the PDF.
 */
export function buildReportHtml(catalogue: Catalogue, assessment: Assessment, generatedAt = new Date()): string {
  tables = 0;
  const m = buildReport(catalogue, assessment, generatedAt);
  const { header: h } = m;
  const b = h.branding;
  const sections: Record<string, () => Part> = {
    about: () => about(m),
    "executive-summary": () => summary(m),
    "crown-jewel-register": () => jewelRegister(m),
    "risk-register": () => riskRegister(m),
    findings: () => findings(m),
    "not-applicable": () =>
      html`<p>Controls the organisation answered N/A, with the reason it gave. They are left out of scoring, so check each reason holds: a wrong N/A hides a real gap.</p>
${table("Controls marked not applicable", ["Control", "Severity", "Reason given"], m.notApplicable.map((r) => [`${r.question.question} (${r.question.id})`, r.question.severity, r.reason]))}`,
    roadmap: () => roadmap(m),
    frameworks: () => frameworks(m),
    idcf: () => idcf(m.idcf!),
    essentials: () => essentials(m.essentials!),
    soc: () => soc(catalogue, assessment, m.soc!),
    "ai-register": () => aiRegister(catalogue, assessment, m),
    method: () => methodParagraphs(m, "html").map((t) => html`<p>${t}</p>`),
    references: () => html`${sourceNotices(m).map((t) => html`<p class="small">${t}</p>`)}${list(m.sources.map(source))}`,
    "appendix-a": () => evidence(m),
  };
  const contents = tocFor(m);
  const title = `Crown-jewel risk assessment: ${h.org}`;
  const marking = b.marking && html`<p class="marking">${b.marking}</p>`;
  return html`<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>${new Markup(styles(h.theme.heading))}</style>
</head>
<body>
<a class="skip" href="#main">Skip to the report</a>
<header>
${marking}
${b.logoDataUrl && html`<img class="logo" src="${b.logoDataUrl}" alt="${h.org} logo">`}
<h1>${title}</h1>
${details([
  ["Platforms", andList(m.platformNames)],
  ...(h.abn ? [["ABN", h.abn] satisfies [string, Part]] : []),
  ...(b.preparedFor ? [["Prepared for", b.preparedFor] satisfies [string, Part]] : []),
  ...(b.preparedBy ? [["Prepared by", b.preparedBy] satisfies [string, Part]] : []),
  ["Generated", stampText(h.generatedAt)],
  ...(h.answersAsAt ? [["Answers as at", stampText(h.answersAsAt)] satisfies [string, Part]] : []),
])}
</header>
<nav aria-labelledby="contents"><h2 id="contents">Contents</h2>
<ol>${contents.map((c) => html`<li><a href="#${c.id}">${c.title}</a></li>`)}</ol></nav>
<main id="main" tabindex="-1">
${contents.map((c) => html`<section aria-labelledby="${c.id}"><h2 id="${c.id}">${c.title}</h2>
${sections[c.id]()}</section>
`)}</main>
<footer>${marking}</footer>
</body>
</html>
`.text;
}
