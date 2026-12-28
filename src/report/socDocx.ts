/**
 * Executive-ready Word (.docx) report generator for SOC maturity assessments (both imported official SOC-CMM
 * workbooks and Crownguard self-assessments). Built directly in the browser using `zipStore` with zero external
 * dependencies, themed with the organisation's logo, colours and protective marking.
 */
import type { Catalogue } from "../content/schema";
import { aspectLevel, firstStep, levelFor, levelName } from "../engine/soc";
import { displayGap, socAspectStatus } from "../engine/socExport";
import type { Assessment } from "../format/schema";
import { andList, socProviders, stampText } from "../format/vocab";
import { buildDocx, bullet, docxColours, logoDrawing, para, run, table, type CellSpec } from "./docx";
import { buildSocReport, type SocReportModel } from "./model";

const DOCX_PRIORITIES_SHOWN = 12;

function documentBody(model: SocReportModel, hasLogo: { widthPx: number; heightPx: number } | undefined): string[] {
  const { header: h, soc } = model;
  const orgName = h.org.trim() || "Organisation";
  const marking = h.branding.marking.trim();
  const { primary, accent, tint: tintFill } = docxColours(h);
  const wb = soc.workbook;
  const digits = wb ? 2 : 1;
  const fmt = (n: number | null) => (n === null ? "–" : n.toFixed(digits));
  const maturityName = (n: number) => levelFor(soc.model.scales.maturity, n).name;
  const parts: string[] = [];

  // ── Cover page ──────────────────────────────────────────────────────────────────────────────
  if (marking) {
    parts.push(para(run(marking, { bold: true, size: 18, color: accent }), { align: "center", after: 200 }));
  }
  if (hasLogo) parts.push(logoDrawing("rIdLogo", hasLogo.widthPx, hasLogo.heightPx));

  parts.push(para(run("SOC MATURITY EXECUTIVE REPORT", { bold: true, size: 20, color: accent }), { before: 120, after: 80 }));
  parts.push(para(run(orgName, { bold: true, size: 52, color: primary }), { after: 100 }));
  if (h.abn) parts.push(para(run(`ABN ${h.abn}`, { size: 20, color: "64748B" }), { after: 160 }));

  const subtitle = wb
    ? `SOC-CMM® v${soc.version} Assessment Summary${soc.result.overall !== null ? `  ·  Overall Maturity ${fmt(soc.result.overall)} / 5` : ""}`
    : `SOC-CMM® v${soc.version} Indicative Self-Assessment${soc.result.overall !== null ? `  ·  Overall Maturity ${fmt(soc.result.overall)} / 5` : ""}`;
  parts.push(para(run(subtitle, { size: 24, color: "334155" }), { after: 360, borderBottom: accent }));

  const metaRows: CellSpec[][] = [
    ...(h.branding.preparedFor ? [[{ text: "Prepared for", bold: true, color: "475569" }, { text: h.branding.preparedFor }]] : []),
    ...(h.branding.preparedBy ? [[{ text: "Prepared by", bold: true, color: "475569" }, { text: h.branding.preparedBy }]] : []),
    ...(wb?.profile?.assessmentDate ? [[{ text: "Assessment date", bold: true, color: "475569" }, { text: wb.profile.assessmentDate }]] : []),
    ...(wb ? [[{ text: "Source workbook", bold: true, color: "475569" }, { text: `${wb.fileName}${wb.version ? ` (SOC-CMM v${wb.version})` : ""}` }]] : []),
    ...(soc.provider ? [[{ text: "Operating model", bold: true, color: "475569" }, { text: socProviders[soc.provider] }]] : []),
    [{ text: "Protective marking", bold: true, color: "475569" }, { text: marking || "Unclassified" }],
    [{ text: "Generated", bold: true, color: "475569" }, { text: stampText(h.generatedAt) }],
    ...(h.answersAsAt ? [[{ text: "Answers as at", bold: true, color: "475569" }, { text: stampText(h.answersAsAt) }]] : []),
  ];
  parts.push(table([2600, 7038], metaRows, { border: "E2E8F0" }));
  if (marking) {
    parts.push(para(run(marking, { bold: true, size: 18, color: accent }), { align: "center", before: 360, after: 0 }));
  }

  // ── 1. Executive Summary ────────────────────────────────────────────────────────────────────
  parts.push(para(run("1. Executive Summary"), { style: "Heading1", pageBreak: true }));
  parts.push(
    para(
      run(
        `This executive report presents the security operations maturity and capability posture for ${orgName}, based on ${
          wb ? `the imported SOC-CMM® workbook (${wb.fileName})` : "crownguard's SOC-CMM®-aligned self-assessment"
        }. It summarises overall performance against target levels, highlights priority capability and maturity gaps, and provides actionable next-level milestones for leadership.`,
      ),
    ),
  );

  // KPI scorecard strip
  parts.push(
    table(
      [2410, 2410, 2410, 2408],
      [
        [
          { text: "OVERALL MATURITY", bold: true, size: 15, color: "475569", fill: tintFill },
          { text: "OVERALL CAPABILITY", bold: true, size: 15, color: "475569", fill: tintFill },
          { text: "DOMAINS AT TARGET", bold: true, size: 15, color: "475569", fill: tintFill },
          { text: "PRIORITY GAPS", bold: true, size: 15, color: "475569", fill: tintFill },
        ],
        [
          {
            text: soc.result.overall === null ? "–" : `${fmt(soc.result.overall)} / 5`,
            bold: true,
            size: 28,
            color: primary,
            subtext: `Target ${fmt(soc.result.overallTarget)} (${maturityName(soc.result.overallTarget)})`,
          },
          {
            text: soc.overallCapability === null ? "–" : `${fmt(soc.overallCapability)} / 3`,
            bold: true,
            size: 28,
            color: primary,
            subtext: soc.overallCapabilityTarget !== null ? `Target ${fmt(soc.overallCapabilityTarget)} (Tech & Services)` : "Tech & Services",
          },
          {
            text: `${soc.onTarget} of ${soc.assessed}`,
            bold: true,
            size: 28,
            color: primary,
            subtext: "Meeting domain maturity target",
          },
          {
            text: String(soc.result.priorities.length),
            bold: true,
            size: 28,
            color: soc.result.priorities.length > 0 ? "B45309" : "15803D",
            subtext: `${soc.result.capabilityGaps.length} capability gap${soc.result.capabilityGaps.length === 1 ? "" : "s"}`,
          },
        ],
      ],
    ),
  );

  const assessed = soc.result.domains.filter((d) => d.maturity !== null);
  const hasAssessedAspects = soc.result.domains.some((d) => d.aspects.some((a) => a.inScope && a.maturity !== null));
  const sorted = [...assessed].sort((a, b) => (b.maturity ?? 0) - (a.maturity ?? 0));
  const strongest = sorted[0];
  const weakest = sorted.at(-1);
  const topPriorities = soc.result.priorities.slice(0, 3);

  parts.push(para(run("Key Findings & Immediate Focus"), { style: "Heading2" }));
  if (soc.result.overall !== null) {
    parts.push(
      bullet(
        `Overall maturity is ${fmt(soc.result.overall)} / 5 (${levelName(soc.model, "maturity", soc.result.overall, soc.result.domains.flatMap((d) => d.aspects))}) against an average target of ${fmt(soc.result.overallTarget)}, with ${soc.onTarget} of ${soc.assessed} ${soc.assessed === 1 ? "domain" : "domains"} at or above target.`,
        "Current posture: ",
      ),
    );
  } else {
    parts.push(bullet("No in-scope domains have recorded maturity scores yet.", "Current posture: "));
  }
  if (strongest && weakest && strongest.maturity !== null && weakest.maturity !== null && strongest.maturity > weakest.maturity) {
    parts.push(
      bullet(
        `${strongest.name} leads at ${fmt(strongest.maturity)} / 5, while ${weakest.name} sits lowest at ${fmt(weakest.maturity)} / 5 against its ${fmt(weakest.target.maturity)} target.`,
        "Domain spread: ",
      ),
    );
  }
  if (soc.overallCapability !== null) {
    parts.push(
      bullet(
        `Technology and Services capability averages ${fmt(soc.overallCapability)} / 3${soc.overallCapabilityTarget !== null ? ` against a target of ${fmt(soc.overallCapabilityTarget)}` : ""}.`,
        "Operational capability: ",
      ),
    );
  }
  if (topPriorities.length > 0) {
    parts.push(
      bullet(
        `${andList(topPriorities.map((p) => `${p.aspect.name} (${p.unrated ?? fmt(p.score)} vs ${fmt(p.target)})`))}.`,
        "Top maturity priorities: ",
      ),
    );
  } else if (hasAssessedAspects) {
    parts.push(bullet("All assessed in-scope aspects currently meet or exceed their domain maturity targets."));
  }

  // SOC & Assessment Profile (when imported from workbook)
  if (wb?.profile) {
    const profilePairs: [string, string | undefined][] = [
      ["Assessment date", wb.profile.assessmentDate],
      ["Assessors", wb.profile.assessors],
      ["Department(s)", wb.profile.departments],
      ["Assessment type / style", [wb.profile.assessmentType, wb.profile.assessmentStyle].filter(Boolean).join(" · ") || undefined],
      ["Sector & org size", [wb.profile.sector, wb.profile.businessSize].filter(Boolean).join(" · ") || undefined],
      ["SOC model & size", [wb.profile.organisationalModel, wb.profile.socSize].filter(Boolean).join(" · ") || undefined],
      ["Years operating & region", [wb.profile.yearsOperating ? `${wb.profile.yearsOperating} yr(s)` : undefined, wb.profile.region, wb.profile.geographicOperation].filter(Boolean).join(" · ") || undefined],
      ["Assessment objective", wb.profile.purpose],
      ["Assessment scope", wb.profile.scope],
      ["General comments", wb.profile.notes],
    ];
    const rows = profilePairs.filter(([, v]) => Boolean(v)) as [string, string][];
    if (rows.length > 0) {
      parts.push(para(run("Assessment & SOC Profile"), { style: "Heading2" }));
      parts.push(
        table(
          [2600, 7038],
          [
            [{ text: "Field" }, { text: "Recorded Detail" }],
            ...rows.map(([k, v]) => [{ text: k, bold: true }, { text: v }]),
          ],
          { headerFill: primary, firstRowHeader: true },
        ),
      );
    }
  }

  // ── 2. Domain Summary ───────────────────────────────────────────────────────────────────────
  parts.push(para(run("2. Domain Maturity & Capability Summary"), { style: "Heading1" }));
  parts.push(
    table(
      [1650, 1150, 1750, 950, 950, 1250, 950, 988],
      [
        [
          { text: "Domain" },
          { text: "Maturity" },
          { text: "Level" },
          { text: "Target" },
          { text: "Gap" },
          { text: "Capability" },
          { text: "Cap. Target" },
          { text: "Aspects" },
        ],
        ...soc.result.domains.map((d): CellSpec[] => {
          const gap = d.maturity === null ? null : displayGap(d.target.maturity, d.maturity, digits);
          return [
            { text: d.name, bold: true },
            { text: d.maturity === null ? "–" : `${fmt(d.maturity)} / 5` },
            { text: d.maturity === null ? "Not assessed" : levelName(soc.model, "maturity", d.maturity, d.aspects) },
            { text: fmt(d.target.maturity) },
            { text: gap === null ? "–" : fmt(gap), color: gap !== null && gap > 0 ? "B45309" : "15803D", bold: gap !== null && gap > 0 },
            { text: d.target.capability === undefined ? "–" : d.capability === null ? "–" : `${fmt(d.capability)} / 3` },
            { text: d.target.capability === undefined ? "–" : fmt(d.target.capability) },
            { text: `${d.aspects.filter((a) => a.inScope).length} / ${d.aspects.length}` },
          ];
        }),
      ],
      { headerFill: primary, firstRowHeader: true },
    ),
  );

  // ── 3. Aspect Profile by Domain ─────────────────────────────────────────────────────────────
  parts.push(para(run("3. Aspect Profile by Domain"), { style: "Heading1" }));
  const completenessByAspect = new Map<string, number>();
  if (wb) {
    for (const d of wb.domains) {
      for (const a of d.aspects) {
        if (a.completeness !== undefined) completenessByAspect.set(`${d.id}:${a.id}`, a.completeness);
      }
    }
  }

  for (const d of soc.result.domains) {
    const matSummary = d.maturity === null ? "Not assessed" : `${fmt(d.maturity)} / 5`;
    const capSummary = d.capability === null ? "Not assessed" : `${fmt(d.capability)} / 3`;
    parts.push(
      para(
        run(`${d.name}: Maturity ${matSummary} (target ${fmt(d.target.maturity)})${d.target.capability !== undefined ? `  ·  Capability ${capSummary} (target ${fmt(d.target.capability)})` : ""}`),
        { style: "Heading2" },
      ),
    );
    parts.push(
      table(
        [3100, 1250, 1700, 1250, 1450, 888],
        [
          [
            { text: "Aspect" },
            { text: "Maturity" },
            { text: "Level" },
            { text: "Capability" },
            { text: "Status" },
            { text: "Complete" },
          ],
          ...d.aspects.map((a): CellSpec[] => {
            const below = a.inScope && a.maturity !== null && a.maturity < d.target.maturity;
            const capBelow = a.inScope && d.target.capability !== undefined && a.capability !== null && a.capability < d.target.capability;
            const status = socAspectStatus(a, d.target);
            const statusColor = status === "At or above target" ? "15803D" : below || capBelow ? "B45309" : "64748B";
            const comp = completenessByAspect.get(`${d.id}:${a.id}`);
            return [
              { text: a.name, bold: a.inScope },
              { text: !a.inScope || a.maturity === null ? "–" : `${fmt(a.maturity)} / 5` },
              { text: !a.inScope || a.maturity === null ? "–" : aspectLevel(soc.model, "maturity", a) },
              { text: !a.inScope || a.capability === null ? "–" : `${fmt(a.capability)} / 3` },
              { text: status, color: statusColor, bold: below || capBelow },
              { text: comp !== undefined ? `${Math.round(comp * 100)}%` : "–" },
            ];
          }),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  }

  // ── 4. Priority Improvement Roadmap ─────────────────────────────────────────────────────────
  parts.push(para(run("4. Priority Improvement Roadmap"), { style: "Heading1" }));
  if (soc.result.priorities.length > 0) {
    parts.push(para(run("Maturity Priorities (Largest Gap First)"), { style: "Heading2" }));
    parts.push(
      table(
        [600, 2300, 1650, 5088],
        [
          [{ text: "#" }, { text: "Aspect & Domain" }, { text: "Score / Target" }, { text: "What To Aim For" }],
          ...soc.result.priorities.slice(0, DOCX_PRIORITIES_SHOWN).map((p, i): CellSpec[] => [
            { text: String(i + 1), bold: true, color: primary },
            { text: p.aspect.name, bold: true, subtext: p.domain },
            { text: `${p.unrated ?? fmt(p.score)} → ${fmt(p.target)}`, bold: true, color: "B45309", subtext: `Gap ${fmt(displayGap(p.target, p.score, digits))}` },
            { text: `${p.unrated ? `${firstStep[p.unrated]} ` : ""}${p.aim ? `Level ${p.aim.level} (${p.aim.name}): ${p.aim.description}` : "Advance towards target level."}` },
          ]),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
    if (soc.result.priorities.length > DOCX_PRIORITIES_SHOWN) {
      const extra = soc.result.priorities.length - DOCX_PRIORITIES_SHOWN;
      parts.push(
        para(
          run(`+ ${extra} more ${extra === 1 ? "aspect" : "aspects"} below target, listed in Section 3 (Aspect Profile by Domain).`, {
            italic: true,
            size: 18,
            color: "64748B",
          }),
          { before: 80 },
        ),
      );
    }
  } else {
    parts.push(
      para(
        run(
          hasAssessedAspects
            ? "No in-scope aspects fall below their domain maturity target."
            : "No in-scope aspects have recorded maturity scores yet.",
        ),
      ),
    );
  }

  if (soc.result.capabilityGaps.length > 0) {
    parts.push(para(run("Capability Gaps (Technology & Services)"), { style: "Heading2" }));
    parts.push(
      table(
        [2400, 1750, 5488],
        [
          [{ text: "Aspect & Domain" }, { text: "Capability / Target" }, { text: "What To Aim For" }],
          ...soc.result.capabilityGaps.map((p): CellSpec[] => [
            { text: p.aspect.name, bold: true, subtext: p.domain },
            { text: `${p.unrated ?? fmt(p.score)} → ${fmt(p.target)}`, bold: true, color: "B45309", subtext: `Gap ${fmt(displayGap(p.target, p.score, digits))}` },
            { text: `${p.unrated ? `${firstStep[p.unrated]} ` : ""}${p.aim ? `Level ${p.aim.level} (${p.aim.name}): ${p.aim.description}` : "Expand operational coverage."}` },
          ]),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  }

  // ── 5. NIST CSF Alignment (when imported) ───────────────────────────────────────────────────
  let nextSection = 5;
  if (wb?.nistCsf && wb.nistCsf.functions.length > 0) {
    parts.push(para(run(`${nextSection++}. ${wb.nistCsf.version} Alignment`), { style: "Heading1" }));
    parts.push(para(run("Maturity (0–5) and capability (0–3) scores mapped from the imported SOC-CMM workbook.")));
    parts.push(
      table(
        [6238, 1700, 1700],
        [
          [{ text: "Function / Category" }, { text: "Maturity (0–5)" }, { text: "Capability (0–3)" }],
          ...wb.nistCsf.functions.flatMap((fn): CellSpec[][] => [
            [
              { text: `${fn.name} (overall)`, bold: true, color: primary, fill: tintFill },
              { text: fn.maturity === null ? "N/A" : fmt(fn.maturity), bold: true, fill: tintFill },
              { text: fn.capability === null ? "N/A" : fmt(fn.capability), bold: true, fill: tintFill },
            ],
            ...fn.categories.map((cat): CellSpec[] => [
              { text: `    ${cat.name}` },
              { text: cat.maturity === null ? "N/A" : fmt(cat.maturity) },
              { text: cat.capability === null ? "N/A" : fmt(cat.capability) },
            ]),
          ]),
        ],
        { headerFill: primary, firstRowHeader: true },
      ),
    );
  }

  // ── 6. Assessor Observations & Comments ─────────────────────────────────────────────────────
  const allQuestionNotes = !wb
    ? soc.questions
        .filter((q) => soc.notes[q.id])
        .map((q) => {
          const aspectName = soc.model.domains.flatMap((d) => d.aspects).find((a) => a.id === q.aspect)?.name ?? q.aspect;
          return { id: q.id, aspect: aspectName, kind: q.kind, note: soc.notes[q.id] };
        })
    : [];
  if (soc.workbookComments.length > 0 || allQuestionNotes.length > 0) {
    parts.push(para(run(`${nextSection++}. Assessor Observations & Notes`), { style: "Heading1" }));
    if (soc.workbookComments.length > 0) {
      parts.push(
        table(
          [2200, 900, 6538],
          [
            [{ text: "Aspect & Domain" }, { text: "Ref" }, { text: "Comment / Rationale" }],
            ...soc.workbookComments.map((c): CellSpec[] => [
              { text: c.aspect, bold: true, subtext: c.domain },
              { text: c.ref, color: "475569" },
              { text: c.text },
            ]),
          ],
          { headerFill: primary, firstRowHeader: true },
        ),
      );
    }
    for (const n of allQuestionNotes) {
      parts.push(bullet(`${n.note}`, `${n.aspect} (${n.kind}): `));
    }
  }

  // ── Final Section: About, Scales & Attribution ──────────────────────────────────────────────
  const asAtClause = h.answersAsAt ? ` as at ${stampText(h.answersAsAt)}` : "";
  parts.push(para(run(`${nextSection}. Scope, Scoring Scales & Attribution`), { style: "Heading1" }));
  parts.push(
    para(
      run(
        wb
          ? `This report was generated locally from the SOC-CMM®${wb.version ? ` v${wb.version}` : ""} workbook '${wb.fileName}'. It represents a point-in-time snapshot${asAtClause} and is not an independent audit or certification.`
          : `This report summarises an indicative SOC maturity self-assessment prepared with crownguard${asAtClause}. It is not a formal SOC-CMM assessment, audit or certification.`,
      ),
    ),
  );
  parts.push(para(run("Maturity Scale (0–5)"), { style: "Heading3" }));
  for (const l of soc.model.scales.maturity) {
    parts.push(bullet(l.description, `Level ${l.level} (${l.name}): `));
  }
  parts.push(para(run("Capability Scale (0–3, Technology & Services)"), { style: "Heading3" }));
  for (const l of soc.model.scales.capability) {
    parts.push(bullet(l.description, `Level ${l.level} (${l.name}): `));
  }
  parts.push(para(run(soc.model.attribution, { size: 17, color: "64748B" }), { before: 160 }));

  return parts;
}

/** Build an executive Word (.docx) document for a SOC maturity assessment. */
export function buildSocDocx(catalogue: Catalogue, assessment: Assessment, generatedAt = new Date()): Uint8Array<ArrayBuffer> {
  const model = buildSocReport(catalogue, assessment, generatedAt);
  return buildDocx(model.header, (logo) => documentBody(model, logo));
}
