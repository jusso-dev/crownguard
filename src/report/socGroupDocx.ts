import type { Catalogue } from "../content/schema";
import { isBelow } from "../engine/socGroup";
import type { SocGroupInput } from "../format/socGroup";
import { stampText } from "../format/vocab";
import { buildDocx, bullet, docxColours, logoDrawing, para, run, table, type CellSpec } from "./docx";
import { aboutGroup, buildSocGroupReport, changeLists, groupLead, otherSharedGaps, SCALES_NOTE, SHARED_GAPS_SHOWN, sharedGapScores, sharedGapsText, type SocGroupReportModel } from "./socGroupReport";

/** The printable width of an A4 page, in twips. */
const WIDTH = 9638;
const BELOW = "B45309";

function documentBody(r: SocGroupReportModel, logo: { widthPx: number; heightPx: number } | undefined): string[] {
  const { header: h, group } = r;
  const { primary, accent, tint } = docxColours(h);
  const marking = h.branding.marking.trim();
  const say = (n: number) => n.toFixed(r.digits);
  const head = { headerFill: primary, firstRowHeader: true };
  const h1 = (text: string, pageBreak = false) => para(run(text), { style: "Heading1", pageBreak });
  const h2 = (text: string) => para(run(text), { style: "Heading2" });
  const text = (t: string) => para(run(t));
  const parts: string[] = [];

  // Cover
  if (marking) parts.push(para(run(marking, { bold: true, size: 18, color: accent }), { align: "center", after: 200 }));
  if (logo) parts.push(logoDrawing("rIdLogo", logo.widthPx, logo.heightPx));
  parts.push(para(run("SOC MATURITY EXECUTIVE REPORT", { bold: true, size: 20, color: accent }), { before: 120, after: 80 }));
  parts.push(para(run(h.org, { bold: true, size: 52, color: primary }), { after: 100 }));
  parts.push(para(run(`${r.parts.length} assessments ${group.view === "time" ? "over time" : "side by side"}`, { size: 24, color: "334155" }), { after: 360, borderBottom: accent }));
  const meta = (label: string, value: string): CellSpec[] => [{ text: label, bold: true, color: "475569" }, { text: value }];
  parts.push(
    table([2600, WIDTH - 2600], [
      ...(h.branding.preparedFor ? [meta("Prepared for", h.branding.preparedFor)] : []),
      ...(h.branding.preparedBy ? [meta("Prepared by", h.branding.preparedBy)] : []),
      ...r.parts.map((p, i) => meta(i === 0 ? "Assessments" : "", `${p.label} (${r.glance[i].date}, ${r.glance[i].basis})`)),
      ...(marking ? [meta("Protective marking", marking)] : []),
      meta("Generated", stampText(h.generatedAt)),
    ]),
  );

  // 1. Summary
  parts.push(h1("1. Executive summary", true), text(groupLead(r)));
  if (r.about) parts.push(text(r.about));
  parts.push(h2("Main findings"), ...group.findings.map((f) => bullet(f)));
  if (group.cautions.length) parts.push(h2("Read with care"), ...group.cautions.map((c) => bullet(c)));
  parts.push(h2("Results at a glance"));
  parts.push(
    table(
      [3138, 1600, 1600, 1400, 1100, 800],
      [
        ["Assessment", "Assessed", "Maturity", "Capability", "Domains at target", "Gaps"].map((t) => ({ text: t })),
        ...r.glance.map((g): CellSpec[] => [{ text: g.label, bold: true, subtext: g.basis }, { text: g.date }, { text: `${g.maturity} / ${g.target}`, bold: true, subtext: g.level }, { text: g.capability }, { text: g.onTarget }, { text: g.gaps }]),
      ],
      head,
    ),
  );
  parts.push(para(run(SCALES_NOTE, { size: 16, color: "64748B" }), { before: 60 }));

  // 2. Side by side
  parts.push(h1("2. Domains side by side", true), text("Maturity for each domain, from 0 to 5, with its target underneath. Scores below target are in bold."));
  const first = 2438;
  const each = Math.floor((WIDTH - first) / Math.max(1, group.domains.length));
  parts.push(
    table(
      [first, ...group.domains.map(() => each)],
      [
        [{ text: "Assessment" }, ...group.domains.map((d) => ({ text: d.name }))],
        ...group.entries.map((e, i): CellSpec[] => [
          { text: e.label, bold: true, subtext: r.glance[i].date },
          ...group.domains.map((d): CellSpec => {
            const { maturity, target } = d.scores[i];
            if (maturity === null) return { text: "Not assessed", color: "64748B" };
            const below = target !== null && isBelow(maturity, target, r.digits);
            return { text: say(maturity), bold: below, ...(below ? { color: BELOW } : {}), subtext: target === null ? undefined : `Target ${say(target)}` };
          }),
        ]),
        [
          { text: group.view === "time" ? "Change, first to last" : "Highest minus lowest", bold: true, fill: tint },
          ...group.domains.map((d): CellSpec => {
            const n = group.view === "time" ? d.change : d.spread;
            return { text: n === null ? "–" : `${group.view === "time" && n > 0 ? "+" : ""}${say(n)}`, bold: true, fill: tint };
          }),
        ],
      ],
      head,
    ),
  );

  for (const [title, items] of changeLists(r)) parts.push(h2(title), text(`${items.join(", ")}.`));

  // 3. Shared gaps
  if (group.sharedGaps.length) {
    const [title, intro] = sharedGapsText(r);
    parts.push(h1(`3. ${title}`, true), text(intro));
    parts.push(
      table(
        [2300, 3000, WIDTH - 5300],
        [
          [{ text: "Aspect" }, { text: "Scores" }, { text: "What to aim for" }],
          ...group.sharedGaps.slice(0, SHARED_GAPS_SHOWN).map((g): CellSpec[] => [
            { text: g.aspect, bold: true, subtext: g.domain },
            { text: sharedGapScores(r, g) },
            { text: g.aim ? `Level ${g.aim.level}, ${g.aim.name}: ${g.aim.description}` : "Reach the target level" },
          ]),
        ],
        head,
      ),
    );
    if (otherSharedGaps(r).length) parts.push(para(run(`Also: ${otherSharedGaps(r).join(", ")}.`), { before: 100 }));
  }

  // One section each
  let section = group.sharedGaps.length ? 4 : 3;
  r.parts.forEach((p, i) => {
    const g = r.glance[i];
    parts.push(h1(`${section++}. ${p.label}`, true), para(run(p.subtitle, { color: "64748B" })));
    if (p.context) parts.push(h2("Context"), text(p.context));
    parts.push(h2("Results"), text(`Overall maturity is ${g.maturity} of 5 (${g.level}) against an average target of ${g.target}. ${g.onTarget} domains meet their target.${p.capability === "–" ? "" : ` Technology and services capability averages ${p.capability} ${p.capabilityHint.replace(". Technology and services", ".")}`} ${p.rated} questions or scores in scope have a rating.`));
    parts.push(
      table(
        [2138, 1200, 1900, 1100, 1000, 2300],
        [
          ["Domain", "Maturity", "Level", "Target", "Gap", "Capability"].map((t) => ({ text: t })),
          ...p.domains.map((d): CellSpec[] => [{ text: d.name, bold: true }, { text: d.score, bold: d.below, ...(d.below ? { color: BELOW } : {}) }, { text: d.level }, { text: d.target }, { text: d.gap }, { text: d.capability }]),
        ],
        head,
      ),
    );
    if (p.priorities.length) {
      parts.push(h2("What to work on first"));
      for (const x of p.priorities) parts.push(bullet(` (${x.domain}) ${x.score}, target ${x.target}. ${x.advice}`, x.name));
      if (p.otherGaps.length) parts.push(text(`Also below target: ${p.otherGaps.join(", ")}.`));
    }
    if (p.profile.length) parts.push(h2("About this assessment"), ...p.profile.map(([label, value]) => bullet(value, `${label}: `)));
  });

  parts.push(h1(`${section}. About this report`, true), ...aboutGroup(r).map(text), para(run(r.model.attribution, { size: 17, color: "64748B" }), { before: 160 }));
  return parts;
}

/** Build an executive Word (.docx) report across two or more SOC-CMM assessments. */
export function buildSocGroupDocx(catalogue: Catalogue, input: SocGroupInput, generatedAt = new Date()): Uint8Array<ArrayBuffer> {
  const report = buildSocGroupReport(catalogue, input, generatedAt);
  return buildDocx(report.header, (logo) => documentBody(report, logo));
}
