import { E8_FRAMEWORK, essentialsFramework, severities, type Catalogue, type Question } from "../content/schema";
import { formatAbn, isValidAbn } from "./abn";
import { toCsv } from "./aiExport";
import { ismBaselineReport } from "./ism";
import { e8Title, essentialEight } from "./maturity";
import { pct } from "./percent";
import {
  activeQuestions,
  answerCredit,
  assessAll,
  bandFloors,
  bands,
  effectiveAnswers,
  isHighRisk,
  likelihoodRule,
  overallPosture,
  questionPlatform,
  RISK_SCALE,
  riskScore,
} from "./risk";
import { buildRoadmap } from "./roadmap";
import type { Assessment } from "../format/schema";
import { andList, answerText, classifications, dsls, exposures, regulations, stampText } from "../format/vocab";

export interface ExportTable {
  headers: string[];
  rows: string[][];
}

const list = (values: string[]) => values.join("; ");

const validDate = (value: Date | string): Date | null => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const protectsText = (jewels: { name: string }[]) =>
  jewels.length === 0 ? "Platform-wide (no crown jewel recorded on this platform)" : list(jewels.map((j) => j.name));

/** Crown-jewel risk register rows, ordered highest risk first, suitable for CSV or XLSX export. */
export function riskRegisterTable(catalogue: Catalogue, assessment: Assessment): ExportTable {
  const bundles = assessment.platforms.map((p) => catalogue.platforms.get(p)).filter((x) => !!x);
  const platformName = (id: string) => catalogue.platforms.get(id)?.platform.name ?? id;
  const assetTypeName = (id: string) => bundles.flatMap((x) => x.assetTypes).find((a) => a.id === id)?.name ?? id;
  const risks = assessAll(catalogue, assessment);

  const headers = [
    "Crown jewel",
    "Asset type",
    "Platform",
    "Classification",
    "IDCF DSL",
    "Confidentiality (1-5)",
    "Integrity (1-5)",
    "Availability (1-5)",
    "Impact (1-5)",
    "Likelihood (1-5)",
    `Risk score (out of ${RISK_SCALE * RISK_SCALE})`,
    "Risk band",
    "Answer confidence",
    "Open gaps",
    "Critical gaps",
    "Obligations",
    "Exposures",
    "Business processes",
    "Description",
    "Top open gaps",
  ];

  const rows = risks.map((r) => {
    const j = r.jewel;
    const criticalGaps = r.gaps.filter((g) => g.question.severity === "critical").length;
    return [
      j.name,
      assetTypeName(j.assetType),
      platformName(j.platform),
      classifications[j.classification],
      j.dsl ? dsls[j.dsl] : "",
      String(j.confidentiality),
      String(j.integrity),
      String(j.availability),
      String(r.impact),
      String(r.likelihood),
      riskScore(r.score),
      r.band,
      pct(r.confidence, ""),
      String(r.gaps.length),
      String(criticalGaps),
      list(j.regulations.map((x) => regulations[x])),
      list(j.exposures.map((x) => exposures[x])),
      j.businessProcesses,
      j.description,
      list(r.gaps.slice(0, 6).map((g) => `${g.question.id} (${g.question.severity}, ${answerText(g.answer)})`)),
    ];
  });

  return { headers, rows };
}

/** Prioritised 30/60/90-day remediation roadmap rows for every open control gap. */
export function roadmapTable(catalogue: Catalogue, assessment: Assessment): ExportTable {
  const questions = activeQuestions(catalogue, assessment);
  const answers = effectiveAnswers(assessment);
  const bundles = assessment.platforms.map((p) => catalogue.platforms.get(p)).filter((x) => !!x);
  const jewels = assessment.jewels.filter((j) => assessment.platforms.includes(j.platform));
  const platformOf = questionPlatform(catalogue, assessment.platforms);
  const frameworkName = (id: string) => catalogue.frameworks.get(id)?.shortName ?? id;
  const domainName = (q: Question) => {
    const pid = platformOf(q);
    return catalogue.platforms.get(pid ?? "")?.platform.domains.find((d) => d.id === q.domain)?.name ?? q.domain;
  };
  const licenceGap = (q: Question) => {
    const bundle = bundles.find((x) => x.questions.includes(q));
    if (!bundle) return [];
    const have = new Set(bundle.platform.licenceTiers.find((t) => t.id === assessment.licence[bundle.platform.id])?.features ?? []);
    return q.licence.filter((l) => !have.has(l)).map((l) => bundle.platform.licenceFeatures.find((f) => f.id === l)?.name ?? l);
  };

  const chapterFramework = assessment.essentials ? essentialsFramework(catalogue, assessment.essentials.chapter) : undefined;
  const activeEssentials = chapterFramework?.essentials ? chapterFramework : undefined;
  const essentialsActions = new Set(activeEssentials?.controls.map((c) => c.id) ?? []);
  const ismBaseline = assessment.ismBaseline ? ismBaselineReport(catalogue, questions, answers, assessment.ismBaseline) : undefined;
  const ismBaselineByQuestion = new Map<string, string[]>();
  for (const f of ismBaseline?.findings ?? []) ismBaselineByQuestion.set(f.question.id, f.controls);

  const roadmap = buildRoadmap(questions, jewels, answers, platformOf, assessment.actions);

  const headers = [
    "Phase",
    "Priority rank",
    "Control ID",
    "Platform",
    "Domain",
    "Severity",
    "Effort",
    "Owner",
    "Due date",
    "Answer",
    "Control question",
    "Recommendation",
    "Protects crown jewels",
    "Licence needed",
    "Assessor note",
    "Framework references",
  ];

  const rows = roadmap.map((item, idx) => {
    const q = item.question;
    const pid = platformOf(q);
    const baselineControls = ismBaselineByQuestion.get(q.id) ?? [];
    const refs = [
      ...q.refs.map((r) => `${frameworkName(r.framework)} ${r.ref}`),
      ...q.e8.map((t) => `E8 ${t.strategy} ML${t.level}`),
      ...q.essentials
        .filter((t) => essentialsActions.has(t.action))
        .map((t) => `Essentials ${t.action}${activeEssentials?.essentials?.provisional ? " (provisional ID)" : ""} (${t.domains.join(", ")})`),
      ...(ismBaseline && baselineControls.length ? [`ISM ${ismBaseline.label} baseline: ${baselineControls.join(", ")}`] : []),
    ];
    return [
      item.phase,
      String(idx + 1),
      q.id,
      catalogue.platforms.get(pid ?? "")?.platform.name ?? pid ?? "",
      domainName(q),
      q.severity,
      q.effort,
      item.owner ?? "",
      item.due ?? "",
      answerText(item.answer),
      q.question,
      q.remediation,
      protectsText(item.jewels),
      list(licenceGap(q)),
      assessment.notes[q.id]?.trim() ?? "",
      list(refs),
    ];
  });

  return { headers, rows };
}

/** Controls confirmed not applicable, with the organisation's documented reason. */
export function notApplicableTable(catalogue: Catalogue, assessment: Assessment): ExportTable {
  const questions = activeQuestions(catalogue, assessment);
  const answers = effectiveAnswers(assessment);
  const platformOf = questionPlatform(catalogue, assessment.platforms);
  const domainName = (q: Question) => {
    const pid = platformOf(q);
    return catalogue.platforms.get(pid ?? "")?.platform.domains.find((d) => d.id === q.domain)?.name ?? q.domain;
  };

  const headers = ["Control ID", "Platform", "Domain", "Severity", "Control question", "Reason given"];
  const rows = questions
    .filter((q) => answers[q.id] === "na")
    .map((q) => {
      const pid = platformOf(q);
      return [
        q.id,
        catalogue.platforms.get(pid ?? "")?.platform.name ?? pid ?? "",
        domainName(q),
        q.severity,
        q.question,
        assessment.notes[q.id]?.trim() ?? "",
      ];
    });

  return { headers, rows };
}

/** Summary and scoring method rows for the workbook's Summary sheet. */
export function riskSummaryRows(catalogue: Catalogue, assessment: Assessment, asAt = new Date()): string[][] {
  const bundles = assessment.platforms.map((p) => catalogue.platforms.get(p)).filter((x) => !!x);
  const questions = activeQuestions(catalogue, assessment);
  const answers = effectiveAnswers(assessment);
  const risks = assessAll(catalogue, assessment);
  const posture = overallPosture(catalogue, assessment);
  const e8 = essentialEight(questions, answers).filter((r) => r.level !== null);
  const ismBaseline = assessment.ismBaseline ? ismBaselineReport(catalogue, questions, answers, assessment.ismBaseline) : undefined;
  const exportedAt = validDate(asAt);
  const updatedAt = validDate(assessment.updatedAt);
  const weights = Object.entries(severities)
    .map(([s, w]) => `${s} ${w}`)
    .join(", ");
  const bandRanges = bands
    .map((b, i) => `${bandFloors[b]}-${i + 1 < bands.length ? bandFloors[bands[i + 1]] - 1 : RISK_SCALE * RISK_SCALE} ${b}`)
    .join(", ");

  return [
    ["Organisation", assessment.org.name.trim() || "Untitled organisation"],
    ...(assessment.org.abn && isValidAbn(assessment.org.abn) ? [["ABN", formatAbn(assessment.org.abn)]] : []),
    ["Protective marking", assessment.branding.marking],
    ...(assessment.branding.preparedFor ? [["Prepared for", assessment.branding.preparedFor]] : []),
    ...(assessment.branding.preparedBy ? [["Prepared by", assessment.branding.preparedBy]] : []),
    ...(exportedAt ? [["Exported", `${stampText(exportedAt)} from crownguard`]] : []),
    ...(updatedAt ? [["Answers as at", stampText(updatedAt)]] : []),
    ["Platforms", andList(bundles.map((b) => b.platform.name))],
    ["Control posture", pct(posture.score, "Not assessed")],
    ["Answer confidence", pct(posture.confidence, "0%")],
    ["Crown jewels", String(risks.length)],
    ["High or extreme risks", String(risks.filter((r) => isHighRisk(r.band)).length)],
    ["Questions in scope", String(questions.length)],
    ["Questions answered", String(questions.filter((q) => answers[q.id]).length)],
    ...(e8.length && catalogue.frameworks.has(E8_FRAMEWORK)
      ? [["Essential Eight (indicative)", list(e8.map((r) => `${e8Title(catalogue, r.strategy)}: ML${r.level} (of ML${r.ceiling} asked)`))]]
      : []),
    ...(ismBaseline
      ? [["ISM baseline", `${ismBaseline.label} (${ismBaseline.findings.length} of ${ismBaseline.totalFindings} findings touch controls it includes)`]]
      : []),
    [
      "Scoring method",
      `Risk = impact x likelihood (${RISK_SCALE}x${RISK_SCALE}). Answers: ${answerCredit()}. Severity weights: ${weights}. ` +
        `Likelihood = 1 + ${likelihoodRule.gapWeight} x weighted gap ratio + ${likelihoodRule.perExposure} per exposure, floored at ${likelihoodRule.criticalFloor} while any critical control is open, rounded to the nearest whole number and capped at ${RISK_SCALE}. ` +
        `Impact = max(C, I, A), +1 for obligations or highly confidential data, capped at ${RISK_SCALE}. Bands: ${bandRanges}.`,
    ],
    [
      "Accessibility note",
      "This spreadsheet provides the structured, accessible alternative to the untagged PDF report. Built locally in your browser; no assessment data leaves your device.",
    ],
  ];
}

export function riskRegisterCsv(catalogue: Catalogue, assessment: Assessment): string {
  return toCsv(riskRegisterTable(catalogue, assessment));
}
