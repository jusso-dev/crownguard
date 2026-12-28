import type { Catalogue, Source } from "../content/schema";
import { basisLabel, registerTable } from "../engine/aiExport";
import { aiFieldLabels, KILL_SWITCH_QUESTION } from "../engine/aiRegister";
import { essentialsScopeNote, gapLabels, ratingLabels } from "../engine/essentials";
import { pct } from "../engine/percent";
import { RISK_SCALE, riskScore } from "../engine/risk";
import { effortLabels, phases } from "../engine/roadmap";
import { aspectLevel, firstStep, levelName, unratedText } from "../engine/soc";
import { isBelow } from "../engine/socGroup";
import type { SocGroupInput } from "../format/socGroup";
import { socAspectStatus } from "../engine/socExport";
import type { Assessment } from "../format/schema";
import { andList, answerText, classifications, dsls, exposures, regulations, socProviders, stampText } from "../format/vocab";
import { methodParagraphs } from "./method";
import { buildAiRegisterReport, buildReport, buildSocReport, type AiRegisterSlice, type DocumentHeader, type ReportModel } from "./model";
import {
  aboutRegister,
  aboutSoc,
  answerAgainstScan,
  aiSummaryText,
  checkExamples,
  checkSetting,
  DATES_OVER_PHASES,
  evidenceHeader,
  focusText,
  idcfCellText,
  idcfText,
  moreOverdue,
  noPassesText,
  OVERDUE_SHOWN,
  passText,
  planSentence,
  plural,
  protects,
  scopeItems,
  socProfileRows,
  socSummaryText,
  socTakeaways,
  sourceNotices,
  strengthsText,
  tocFor,
} from "./narrative";
import { aboutGroup, buildSocGroupReport, changeLists, groupLead, otherSharedGaps, SCALES_NOTE, SHARED_GAPS_SHOWN, sharedGapScores, sharedGapsText } from "./socGroupReport";
import { firstSentence, safeDayText, sentence } from "./text";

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
const styles = (heading: string, logoBackdrop: string) => `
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
.marking { max-width: none; text-align: center; font-weight: 700; }
.logo { box-sizing: border-box; max-width: 15rem; max-height: 6rem; padding: .75rem; border-radius: .25rem; background: ${logoBackdrop}; print-color-adjust: exact; }
.scroll { overflow-x: auto; margin: 1rem 0; }
:focus-visible { outline: 3px solid ${heading}; outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; }
caption { text-align: left; font-weight: 600; padding-bottom: .5rem; }
th, td { border: 1px solid #8a93a6; padding: .5rem; text-align: left; vertical-align: top; min-width: 5rem; }
thead th { background: #eef0f4; }
dl { display: grid; grid-template-columns: minmax(8rem, 16rem) 1fr; gap: .25rem 1rem; }
dt { font-weight: 600; }
.back { font-size: .9rem; }
dd { margin: 0; }
.skip { position: absolute; left: -999rem; }
.skip:focus { position: static; display: block; padding: .75rem 1rem; }
@media (max-width: 40rem) { dl { display: block; } dd { margin-bottom: .5rem; } }
@media print { .scroll { overflow: visible; } h2, h3, h4 { break-after: avoid; } tr { break-inside: avoid; } .skip, .back { display: none; } body { font-size: 10pt; } th, td { min-width: 0; padding: .25rem; } .sources a::after { content: " (" attr(href) ")"; } }
`;

let tables = 0;

/** A table with a caption, column headings, and the first cell of each row as its heading. Wide ones scroll on their own. */
function table(caption: string, headers: string[], rows: Part[][]): Markup {
  const id = `table-${++tables}`;
  return html`<div class="scroll" role="group" aria-labelledby="${id}" tabindex="0"><table>
<caption id="${id}">${caption}</caption>
<thead><tr>${headers.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
<tbody>${rows.map(([first, ...rest]) => html`<tr><th scope="row">${first}</th>${rest.map((c) => html`<td class="typed">${c}</td>`)}</tr>`)}</tbody>
</table></div>
`;
}
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const share = (n: number | null) => (n === null ? "Not assessed" : pct(n));
const list = (items: Part[]) => html`<ul>${items.map((i) => html`<li>${i}</li>`)}</ul>`;
const details = (rows: [string, Part][]) => html`<dl>${rows.map(([k, v]) => html`<dt>${k}</dt><dd class="typed">${v}</dd>`)}</dl>`;
const linkTo = (url: string, text: string) => (/^https?:\/\//.test(url) ? html`<a href="${url}">${text}</a>` : text);
const source = (s: Source) => html`${linkTo(s.url, s.title)}. Retrieved ${safeDayText(s.retrieved)}.`;
/** Grouped by publisher, so a long list can be skipped through by heading. */
const sourceLists = (sources: Source[]) =>
  html`<div class="sources">${[...new Set(sources.map((x) => x.publisher))].map((publisher) => html`<h3>${publisher}</h3>${list(sources.filter((x) => x.publisher === publisher).map(source))}`)}</div>`;
const findingId = (questionId: string) => `finding-${questionId}`;
const domainId = (d: { platform: string; domain: string }) => `domain-${d.platform}-${d.domain}`;
/** Only the rows that have something to say. */
const present = (rows: [string, Part][]) => rows.filter(([, v]) => v !== "" && v !== undefined && v !== null && v !== false);

const PASSES_SHOWN = 6;

const noJewels = "No crown jewels are recorded on the selected platforms.";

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
  ["Control posture", m.posture.score === null ? "Not assessed" : `${pct(m.posture.score)}, weighted by severity`],
  ["High or extreme risks", m.risks.length ? `${focus.highOrExtreme} of ${m.risks.length} ${plural(m.risks.length, "crown jewel")}` : "No crown jewels recorded"],
])}
<h3>What's working well</h3>
${st.passes.length ? html`${list(st.passes.slice(0, PASSES_SHOWN).map((q) => `${passText(m, q)} (${q.id})`))}${st.passes.length > PASSES_SHOWN && html`<p>${st.passes.length - PASSES_SHOWN} more ${plural(st.passes.length - PASSES_SHOWN, "control is", "controls are")} in place.</p>`}` : html`<p>${noPassesText(m)}</p>`}
<h3>Where to focus</h3>
${
  m.risks.length
    ? html`<p>Highest risks:</p>
<ol>${m.risks.slice(0, PASSES_SHOWN).map((r) => html`<li>${r.jewel.name}: ${r.band.toLowerCase()} risk, ${r.score} out of ${RISK_SCALE * RISK_SCALE}, ${r.gaps.length} ${plural(r.gaps.length, "gap")}</li>`)}</ol>
<p>Every crown jewel is in the <a href="#risk-register">risk register</a>.</p>`
    : html`<p>${noJewels}</p>`
}
${
  focus.overdue.length > 0 &&
  html`<h3>Overdue actions (${focus.overdue.length})</h3>
<ol>${focus.overdue.slice(0, OVERDUE_SHOWN).map((r) => html`<li><strong>${firstSentence(r.question.remediation)}</strong> ${r.question.id}.${planSentence(r)}</li>`)}</ol>
${moreOverdue(focus.overdue.length) && html`<p>${moreOverdue(focus.overdue.length)}</p>`}`
}
${
  focus.quickWins.length > 0 &&
  html`<h3>Priority actions (next 30 days)</h3>
<ol>${focus.quickWins.map((r) => html`<li><strong>${firstSentence(r.question.remediation)}</strong> Protects ${protects(r.jewels)}. Effort: ${effortLabels[r.question.effort].toLowerCase()}.${planSentence(r, m.header.generatedAt)}</li>`)}</ol>`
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
${table("Crown jewels, highest risk first", ["Crown jewel", "Risk", "Score", "Impact", "Likelihood", "Confidence", "Gaps"], m.risks.map((r) => [r.jewel.name, r.band, riskScore(r.score), r.impact, r.likelihood, share(r.confidence), r.gaps.length]))}
${m.risks.map(
  (r) => html`<h3>${r.jewel.name}: gaps</h3>
${r.gaps.length ? list(r.gaps.map((g) => `${g.question.question} Answer: ${answerText(g.answer)}. Severity: ${g.question.severity}. (${g.question.id})`)) : html`<p>All relevant controls are in place.</p>`}`,
)}`;
}

function findings(m: ReportModel): Part {
  return html`<p>Every control that isn't fully in place, grouped by domain, with the recommended fix.</p>
${table("Control posture by domain", ["Domain", "In place, weighted by severity"], m.domains.map((d) => [m.findings.some((f) => f.domain === d) ? html`<a href="#${domainId(d)}">${d.name}</a>` : d.name, share(d.score)]))}
${
  m.findings.length
    ? m.findings.map(
        ({ domain, items }) => html`<h3 id="${domainId(domain)}">${domain.name}</h3>
${items.map(
  (f) => html`<h4 id="${findingId(f.question.id)}">${capital(f.question.severity)}: ${f.question.question} (${f.question.id})</h4>
${details([
  ["Answer", answerText(f.answer)],
  ["Why it matters", f.question.why],
  ["Recommendation", f.question.remediation],
  ["Effort", effortLabels[f.question.effort]],
  ...(f.licenceGap ? [["Licence needed", f.licenceGap] satisfies [string, Part]] : []),
  ...(f.owner || f.due ? [["Plan", planSentence(f, m.header.generatedAt).trim()] satisfies [string, Part]] : []),
  ...(f.note ? [["Note", f.note] satisfies [string, Part]] : []),
  ...(f.evidence ? [["Scan evidence", html`${evidenceHeader(f.evidence)}. Listed in <a href="#appendix-a">Appendix A</a>.`] satisfies [string, Part]] : []),
  ...(f.ismBaseline.length && m.ismBaseline ? [[`ISM ${m.ismBaseline.label} controls`, f.ismBaseline.join(", ")] satisfies [string, Part]] : []),
  ...present([["References", f.refs.join("; ")]]),
])}`,
)}`,
      )
    : html`<p>No open findings: every control in scope is fully in place or confirmed not applicable.</p>`
}`;
}

function roadmap(m: ReportModel): Part {
  const open = phases.map((phase) => ({ phase, items: m.roadmap.filter((r) => r.phase === phase) })).filter((p) => p.items.length);
  return html`<p>Critical gaps come first. The rest are ranked by how much risk they remove, per unit of effort. Critical gaps that can be fixed with small or medium effort are brought into the first 30 days.</p>
${m.roadmap.some((r) => r.due) && html`<p>${DATES_OVER_PHASES}</p>`}
${
  open.length
    ? open.map(
        ({ phase, items }) => html`<h3>${phase.replace("–", " to ")}</h3>
<ol>${items.map((r) => {
          const names = r.jewels.map((j) => j.name);
          const what = names.length > 1 && names.length === m.risks.length ? `all ${names.length} crown jewels` : names.join("; ") || protects([]);
          return html`<li><strong>${firstSentence(r.question.remediation)}</strong> Protects ${what}. ${capital(r.question.severity)} severity, ${effortLabels[r.question.effort].toLowerCase()} effort.${planSentence(r, m.header.generatedAt)} <a href="#${findingId(r.question.id)}">Finding ${r.question.id}</a></li>`;
        })}</ol>`,
      )
    : html`<p>No remediation actions are open.</p>`
}`;
}

function frameworks(m: ReportModel): Part {
  const refs = (caption: string, rows: ReportModel["ism"]) => table(caption, ["Reference", "Title", "Status"], rows.map((r) => [`${r.frameworkName} ${r.ref}`, r.title ?? "Title not available", r.status]));
  return html`<p>How your answers map to published frameworks. These are indicative: they cover only the cloud-platform controls asked in this assessment and are not a formal audit.</p>
<h3>ASD Essential Eight (indicative maturity)</h3>
${table(
  "Essential Eight strategies",
  ["Mitigation strategy", "Indicative level", "Asked up to", "Blocking gaps"],
  m.e8.map((r) => [r.title, r.level === null ? "Not assessed" : `ML${r.level}`, r.ceiling ? `ML${r.ceiling}` : "Not asked", r.blockers.map((q) => q.id).join(", ") || (r.unasked ? `ML${r.unasked} not covered by this assessment` : "None")]),
)}
<h3>NIST CSF 2.0 functions</h3>
${table("NIST CSF 2.0 functions", ["Function", "In place, weighted by severity", "Subcategories covered"], m.csf.map((c) => [c.fn, share(c.score), c.subcategories]))}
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
  return html`<p>Indicative effectiveness ratings against ${e.framework.name}. Nothing here is calculated from Essential Eight maturity levels, and this is not a formal Essentials assessment.</p>
<p>${essentialsScopeNote}</p>
${table(
  "Summary by domain",
  ["Domain", "Phase", "Effective", "Fully effective", "Partially effective", "Not effective", "Not assessed"],
  e.domains.map((d) => [d.name, d.type === "capability" ? "All phases" : `Phase ${d.phases.join(", ")}`, d.percentage === null ? "Not assessed" : `${d.percentage}%`, d.counts["fully-effective"], d.counts["partially-effective"], d.counts["not-effective"], d.counts["not-assessed"]]),
)}
${e.domains.map((d) => {
  const rows = d.principles.flatMap((p) =>
    p.actions.flatMap((a) => (a.rating === null ? [] : [[`${id(a.id)}: ${a.title}`, ratingLabels[a.rating], `${p.id} ${p.name} (${ratingLabels[p.rating].toLowerCase()} overall)`, a.evidence.map((x) => x.question.id).join(", ") || "None asked"]])),
  );
  return html`<h3>${d.name}</h3>${rows.length ? table(`${d.name}: actions`, ["Action (shortened)", "Rating", "Principle", "Questions"], rows) : html`<p>No applicable actions in this domain: all mapped controls were confirmed not applicable.</p>`}`;
})}
<h3>Essential Eight to Essentials gap view</h3>
${table("Gap analysis findings, not ratings", ["Principle", "Essential Eight strategies", "Gap analysis finding"], e.gaps.map((g) => [`${g.principle} ${g.name}`, g.strategyTitles.join(", ") || "No Essential Eight equivalent", g.gap ? gapLabels[g.gap] : "Not enough answers"]))}`;
}

function soc(s: NonNullable<ReportModel["soc"]>): Part {
  const { model, result, workbook } = s;
  const digits = workbook ? 2 : 1;
  const one = (n: number) => n.toFixed(digits);
  type Aspects = typeof result.domains[number]["aspects"];
  const maturity = (n: number | null, aspects: Aspects) => (n === null ? "Not assessed" : `${one(n)} of 5, ${levelName(model, "maturity", n, aspects)}`);
  const capability = (n: number | null, target: number | undefined) =>
    target === undefined ? "Not measured for this domain" : n === null ? "Not assessed" : `${one(n)} of 3, target ${one(target)}`;
  const below = (title: string, scale: number, items: typeof result.priorities) =>
    items.length > 0 &&
    html`<h3>${title}, largest gap first</h3>
<ol>${items.map((p) => html`<li><strong>${p.aspect.name}</strong> (${p.domain}): ${p.unrated ? unratedText(p.unrated) : `${one(p.score)} of ${scale}`}, target ${one(p.target)}.${p.unrated && ` ${firstStep[p.unrated]}`}${p.aim && ` Aim for ${p.aim.level}, ${p.aim.name}: ${p.aim.description}`}${p.question && s.notes[p.question.id] && html` <span class="typed">Note: ${s.notes[p.question.id]}</span>`}</li>`)}</ol>`;
  return html`<p>${socSummaryText(s)}</p>
${s.overallCapability !== null && html`<p>Technology and services capability averages ${one(s.overallCapability)} of 3${s.overallCapabilityTarget !== null && `, against a target of ${one(s.overallCapabilityTarget)}`}.</p>`}
${s.provider && html`<p>Who runs security operations: ${socProviders[s.provider]}</p>`}
${table("SOC domains", ["Domain", "Maturity", "Target", "Capability", "Aspects scored"], result.domains.map((d) => [d.name, maturity(d.maturity, d.aspects), one(d.target.maturity), capability(d.capability, d.target.capability), `${d.aspects.filter((a) => a.inScope).length} of ${d.aspects.length}`]))}
${result.domains.map((d) => table(`${d.name}: aspects`, ["Aspect", "Maturity", "Capability", "Status"], d.aspects.map((a) => [a.name, !a.inScope ? "Left out of scoring" : a.unrated?.maturity ? aspectLevel(model, "maturity", a) : maturity(a.maturity, [a]), a.inScope ? a.unrated?.capability && a.capability !== null ? aspectLevel(model, "capability", a) : capability(a.capability, d.target.capability) : "Left out of scoring", socAspectStatus(a, d.target)])))}
${below("Below maturity target", 5, result.priorities)}
${below("Below capability target", 3, result.capabilityGaps)}
${
  workbook?.nistCsf &&
  html`<h3>${workbook.nistCsf.version} alignment</h3>
${table("Scores calculated by the imported workbook", ["Function or category", "Maturity", "Capability"], workbook.nistCsf.functions.flatMap((fn) => [{ ...fn, name: `${fn.name} (overall)` }, ...fn.categories]).map((x) => [x.name, x.maturity === null ? "Not applicable" : `${one(x.maturity)} of 5`, x.capability === null ? "Not applicable" : `${one(x.capability)} of 3`]))}`
}
${s.workbookComments.length > 0 && html`<h3>Workbook observations and comments</h3>${list(s.workbookComments.map((c) => html`<strong>${c.aspect}</strong> (${c.domain}, ${c.ref}): <span class="typed">${c.text}</span>`))}`}
${s.otherNotes.length > 0 && html`<h3>Assessor notes</h3>${list(s.otherNotes.map((n) => html`<strong>${n.aspect}</strong> (${n.kind}): <span class="typed">${n.note}</span>`))}`}
<p>${model.attribution}</p>
${s.source && html`<p>Source: ${linkTo(s.source.url, s.source.title)}</p>`}
${s.licence && html`<p>Licence: ${linkTo(s.licence.url, s.licence.title)}</p>`}
<p>The protective marking applies to this organisation's answers and results, not to the CC BY-SA question text.</p>`;
}

/** Shown in full below the details, so they aren't repeated as codes. */
const shownApart = new Set(["Example data", "Linked crown jewels", "Open readiness gaps", "Register fields missing"]);
/** The only fields to write as dates: an identifier such as 2026-10-08 has to stay as the agency wrote it. */
const dateFields = new Set<string>([aiFieldLabels.impactAssessmentDate, aiFieldLabels.lastReview, aiFieldLabels.nextReview]);

function aiRegister(catalogue: Catalogue, assessment: Assessment, r: AiRegisterSlice, asAt: Date): Part {
  const { headers, rows } = registerTable(catalogue, assessment, { asAt });
  return html`<p>${aiSummaryText(r)}</p>
${r.dateConfirmation && html`<p>Worked-out dates confirmed by ${r.dateConfirmation.by}${r.dateConfirmation.on && ` on ${safeDayText(r.dateConfirmation.on)}`}.</p>`}
${r.share.due && html`<p>Next share with the DTA due ${safeDayText(r.share.due)}, counted from ${r.share.basis === "shared" ? "the last share" : "the register's creation"}${r.share.overdue ? " (overdue)" : r.share.soon && " (due within 30 days)"}.</p>`}
${r.entries.map((x, at) => {
  // By position, as both list every entry in order: a file can give two entries the same id.
  const row = rows[at];
  const notes = Object.entries(x.entry.notes).filter(([, n]) => n.trim());
  return html`<h3>${x.entry.name || "Unnamed use case"}${x.entry.example && " (example, not a real use case)"}</h3>
${details([
  ["Scope of the policy", x.inScope === undefined ? "Not checked" : x.inScope ? "In scope" : "Not in scope"],
  // The first column is the name, already the heading. Blank fields are listed below as still to fill in.
  ...present(headers.map((h, i): [string, Part] => [h, dateFields.has(h) ? safeDayText(row[i]) : row[i]]).filter(([h], i) => i > 0 && !shownApart.has(h))),
])}
${x.jewels.length > 0 && html`<p>Crown jewels it can reach:</p>${list(x.jewels.map((j) => `${j.jewel.name}${j.risk ? ` (${j.risk.band.toLowerCase()} risk, ${riskScore(j.risk.score)})` : ""}`))}`}
${x.themes.some((t) => t.status !== "Not asked") && html`<p>Readiness by theme:</p>${list(x.themes.filter((t) => t.status !== "Not asked").map((t) => `${t.name}: ${t.status}`))}`}
${
  x.gaps.length > 0
    ? html`<p>Open readiness gaps:</p>${list(x.gaps.map((g) => html`<strong>${capital(g.question.severity)}:</strong> ${g.question.question} Answer: ${answerText(g.answer)}. Fix: ${firstSentence(g.question.remediation)} (${[g.question.id, basisLabel(g.question.basis)].filter(Boolean).join(", ")})`))}`
    : html`<p>No readiness gaps are open.</p>`
}
${x.missing.length > 0 && html`<p>Register fields still to fill in: ${x.missing.map((f) => aiFieldLabels[f]).join("; ")}.</p>`}
${x.flags.map((f) => html`<p><strong>${f}</strong></p>`)}
${notes.length > 0 && html`<p>Notes:</p>${list(notes.map(([id, n]) => html`${id === KILL_SWITCH_QUESTION ? "Kill-switch worksheet" : "Note"} (${id}): <span class="typed">${n.trim()}</span>`))}`}`;
})}
<h3>Key dates</h3>
${list(r.model.dates.map((d) => `${d.date ? safeDayText(d.date) : "Ongoing"}: ${sentence(d.text)}${d.derived ? " Worked out from the policy's wording, not printed in it." : ""}`))}
<h3>Where the sources are unclear</h3>
${r.model.caveats.map((c) => html`<p>${c.text}</p>`)}
<p>${r.model.attribution}</p>`;
}

const evidence = (m: ReportModel): Part =>
  html`<p>Every mapped scan check for controls in scope, including passing controls.</p>
${m.scanEvidence.map(
  ({ question: q, evidence: ev, reason }) => html`<h3>${q.id}: ${q.question}</h3>
<p>${evidenceHeader(ev)}</p>
${answerAgainstScan(m, q.id) && html`<p><strong>${answerAgainstScan(m, q.id)}</strong></p>`}
${ev.suggested && !answerAgainstScan(m, q.id) && html`<p>The scan suggested ${answerText(ev.suggested)}.</p>`}
${reason.map((line) => html`<p>${line}</p>`)}
${table(`Checks for ${q.id}`, ["Setting", "Status", "Expected", "Examples"], ev.checks.map((c) => [checkSetting(c), c.status, c.expected || "Not stated", checkExamples(c) || "None listed"]))}`,
)}`;

/** The page itself: cover details, contents, then each section, with a way back to the contents. */
function webPage(h: DocumentHeader, title: string, facts: [string, Part][], sections: { id: string; title: string; body: Part }[]): string {
  const b = h.branding;
  const name = `${title}: ${h.org}`;
  const marking = b.marking && html`<p class="marking">${b.marking}</p>`;
  return html`<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer">
<title>${name}</title>
<style>${new Markup(styles(h.theme.heading, b.logoBackdrop === "white" ? "#fff" : h.theme.primary))}</style>
</head>
<body>
<a class="skip" href="#main">Skip to the report</a>
<header>
${marking}
${/* On the same background as the PDF cover, where the logo was checked to show up. */ b.logoDataUrl && html`<img class="logo" src="${b.logoDataUrl}" alt="${h.org} logo">`}
<h1>${name}</h1>
${details([
  ...facts,
  ...(h.abn ? [["ABN", h.abn] satisfies [string, Part]] : []),
  ...(b.preparedFor ? [["Prepared for", b.preparedFor] satisfies [string, Part]] : []),
  ...(b.preparedBy ? [["Prepared by", b.preparedBy] satisfies [string, Part]] : []),
  ["Generated", stampText(h.generatedAt)],
  ...(h.answersAsAt ? [["Answers as at", stampText(h.answersAsAt)] satisfies [string, Part]] : []),
])}
</header>
<nav aria-labelledby="contents"><h2 id="contents">Contents</h2>
<ol>${sections.map((c) => html`<li><a href="#${c.id}">${c.title}</a></li>`)}</ol></nav>
<main id="main" tabindex="-1">
${sections.map((c) => html`<section><h2 id="${c.id}">${c.title}</h2>
${c.body}
<p class="back"><a href="#contents">Back to contents</a></p></section>
`)}</main>
<footer>${marking}</footer>
</body>
</html>
`.text;
}

/**
 * The full crown-jewel report as one accessible web page: real headings, lists and tables that a screen reader can move
 * through, which the PDF can't offer. It runs no script and loads nothing, so it can be read offline and shared like
 * the PDF. The figures and most of the wording come from the same model and text as the PDF.
 */
export function buildReportHtml(catalogue: Catalogue, assessment: Assessment, generatedAt = new Date()): string {
  tables = 0;
  const m = buildReport(catalogue, assessment, generatedAt);
  const { header: h } = m;
  const sections: Record<string, () => Part> = {
    about: () => about(m),
    "executive-summary": () => summary(m),
    "crown-jewel-register": () => jewelRegister(m),
    "risk-register": () => riskRegister(m),
    findings: () => findings(m),
    "not-applicable": () =>
      html`<p>Controls the organisation answered N/A, with the reason it gave. They are left out of scoring, so check each reason holds: a wrong N/A hides a real gap.</p>
${table("Controls marked not applicable", ["Control", "Severity", "Reason given"], m.notApplicable.map((r) => [`${r.question.question} (${r.question.id})`, capital(r.question.severity), r.reason]))}`,
    roadmap: () => roadmap(m),
    frameworks: () => frameworks(m),
    idcf: () => idcf(m.idcf!),
    essentials: () => essentials(m.essentials!),
    soc: () => soc(m.soc!),
    "ai-register": () => html`<p>The register is separate from the crown-jewel risk ratings and doesn't change them.</p>
<p>${m.aiRegister!.model.appliesTo}</p>
${aiRegister(catalogue, assessment, m.aiRegister!, h.generatedAt)}`,
    method: () => methodParagraphs(m, "html").map((t) => html`<p>${t}</p>`),
    references: () => html`${sourceNotices(m).map((t) => html`<p class="small">${t}</p>`)}${sourceLists(m.sources)}`,
    "appendix-a": () => evidence(m),
  };
  return webPage(h, "Crown-jewel risk assessment", [["Platforms", andList(m.platformNames)]], tocFor(m).map((c) => ({ ...c, body: sections[c.id]() })));
}

/** The standalone AI use-case register as one accessible web page, with each open gap and its fix written out. */
export function buildAiRegisterHtml(catalogue: Catalogue, assessment: Assessment, generatedAt = new Date()): string {
  tables = 0;
  const m = buildAiRegisterReport(catalogue, assessment, generatedAt);
  return webPage(m.header, "AI use-case register", [["Use cases", m.aiRegister.entries.length]], [
    {
      id: "about-register",
      title: "About this register",
      body: aboutRegister(m).map(({ title, text }) => html`${title && html`<h3>${title}</h3>`}<p>${text}</p>`),
    },
    { id: "ai-register", title: "Use cases", body: aiRegister(catalogue, assessment, m.aiRegister, m.header.generatedAt) },
    { id: "sources", title: "Sources", body: sourceLists(m.sources) },
  ]);
}

/** One SOC maturity assessment as an accessible web page, with the same figures and wording as its PDF. */
export function buildSocHtml(catalogue: Catalogue, assessment: Assessment, generatedAt = new Date()): string {
  tables = 0;
  const m = buildSocReport(catalogue, assessment, generatedAt);
  const profile = socProfileRows(m.soc);
  return webPage(m.header, "SOC maturity assessment", [["Based on", m.soc.workbook ? `SOC-CMM workbook ${m.soc.workbook.fileName}` : "crownguard's own questions, aligned to SOC-CMM"]], [
    { id: "summary", title: "Executive summary", body: html`${list(socTakeaways(m.soc))}${profile.length > 0 && html`<h3>About the SOC and the assessment</h3>${details(profile)}`}` },
    { id: "soc", title: "Results", body: soc(m.soc) },
    { id: "about", title: "About this assessment", body: aboutSoc(m).map(({ title, text }) => html`${title && html`<h3>${title}</h3>`}<p>${text}</p>`) },
    { id: "sources", title: "Sources", body: sourceLists(m.sources) },
  ]);
}

/** Several SOC-CMM assessments in one accessible web page, from the same model as the combined PDF and Word reports. */
export function buildSocGroupHtml(catalogue: Catalogue, input: SocGroupInput, generatedAt = new Date()): string {
  tables = 0;
  const r = buildSocGroupReport(catalogue, input, generatedAt);
  const { group } = r;
  const say = (n: number) => n.toFixed(r.digits);
  const last = (d: (typeof group.domains)[number]) => {
    const n = group.view === "time" ? d.change : d.spread;
    return n === null ? "Not compared" : `${group.view === "time" && n > 0 ? "+" : ""}${say(n)}`;
  };
  const [sharedTitle, sharedIntro] = sharedGapsText(r);
  const others = otherSharedGaps(r);
  return webPage(r.header, r.title, [["Assessments", r.parts.map((p) => p.label).join("; ")]], [
    {
      id: "summary",
      title: "Executive summary",
      body: html`<p>${groupLead(r)}</p>
${r.about && html`<p class="typed">${r.about}</p>`}
<h3>Main findings</h3>
${list(group.findings)}
${group.cautions.length > 0 && html`<h3>Read with care</h3>${list(group.cautions)}`}
<h3>Results at a glance</h3>
${table("Each assessment's results against target", ["Assessment", "Based on", "Assessed", "Maturity out of 5", "Capability out of 3", "Domains at target", "Gaps"], r.glance.map((g, i) => [html`<a href="#assessment-${i + 1}">${g.label}</a>`, g.basis, g.date, `${g.maturity}, ${g.level}, target ${g.target}`, g.capability.replace(" / ", ", target "), g.onTarget, g.gaps]))}
<p>${SCALES_NOTE}</p>`,
    },
    {
      id: "domains",
      title: "Domains side by side",
      body: html`${table("Maturity by domain, out of 5", ["Assessment", ...group.domains.map((d) => d.name)], [
        ...group.entries.map((e, i): Part[] => [
          e.label,
          ...group.domains.map((d) => {
            const { maturity, target } = d.scores[i];
            return maturity === null ? "Not assessed" : `${say(maturity)}${target === null ? "" : `, target ${say(target)}${isBelow(maturity, target, r.digits) ? " (below)" : ""}`}`;
          }),
        ]),
        [group.view === "time" ? "Change, first to last" : "Highest minus lowest", ...group.domains.map(last)],
      ])}
${changeLists(r).map(([title, items]) => html`<h3>${title}</h3>${list(items)}`)}
${
  group.sharedGaps.length > 0 &&
  html`<h3>${sharedTitle}</h3>
<p>${sharedIntro}</p>
${table("Aspects below target", ["Aspect", "Domain", "Scores", "What to aim for"], group.sharedGaps.slice(0, SHARED_GAPS_SHOWN).map((g) => [g.aspect, g.domain, sharedGapScores(r, g), g.aim ? `Level ${g.aim.level}, ${g.aim.name}: ${g.aim.description}` : "Reach the target level"]))}
${others.length > 0 && html`<p>Also: ${others.join(", ")}.</p>`}`
}`,
    },
    ...r.parts.map((p, i) => ({
      id: `assessment-${i + 1}`,
      title: p.label,
      body: html`<p>${p.subtitle}</p>
${p.context && html`<h3>Context</h3><p class="typed">${p.context}</p>`}
<h3>Results</h3>
<p>Overall maturity is ${r.glance[i].maturity} of 5 (${r.glance[i].level}) against an average target of ${r.glance[i].target}. ${r.glance[i].onTarget} domains meet their target.${p.capability !== "–" && ` Technology and services capability averages ${p.capability} ${p.capabilityHint.replace(". Technology and services", ".")}`} ${p.rated} questions or scores in scope have a rating.</p>
${table(`${p.label}: domains`, ["Domain", "Maturity", "Level", "Target", "Gap", "Capability"], p.domains.map((d) => [d.name, d.score, d.level, d.target, d.gap === "–" ? "Not assessed" : d.gap, d.capability === "–" ? "Not measured for this domain" : d.capability]))}
${p.priorities.length > 0 && html`<h3>What to work on first</h3><ol>${p.priorities.map((x) => html`<li><strong>${x.name}</strong> (${x.domain}): ${x.score}, target ${x.target}. ${x.advice}</li>`)}</ol>`}
${p.otherGaps.length > 0 && html`<p>Also below target: ${p.otherGaps.join(", ")}.</p>`}
${p.profile.length > 0 && html`<h3>About this assessment</h3>${details(p.profile)}`}`,
    })),
    { id: "about", title: "About this report", body: html`${aboutGroup(r).map((t) => html`<p>${t}</p>`)}<p>${r.model.attribution}</p>` },
    { id: "sources", title: "Sources", body: sourceLists(r.sources) },
  ]);
}
