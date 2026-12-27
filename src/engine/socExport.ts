import type { Catalogue } from "../content/schema";
import type { Assessment } from "../format/schema";
import { socProviders, stampText } from "../format/vocab";
import { formatAbn, isValidAbn } from "./abn";
import { toCsv } from "./aiExport";
import { pct } from "./percent";
import type { ExportTable } from "./riskExport";
import { levelFor, socMaturity } from "./soc";

const fmt = (n: number | null, decimals = 2) => (n === null ? "" : n.toFixed(decimals));

/** Status label for one SOC aspect, matching the PDF and DOCX reports. */
export function socAspectStatus(
  aspect: { inScope: boolean; maturity: number | null; capability: number | null },
  target: { maturity: number; capability?: number },
): string {
  if (!aspect.inScope) return "Out of scope";
  if (aspect.maturity === null && aspect.capability === null) return "Not assessed";
  if (aspect.maturity !== null && aspect.maturity < target.maturity) return "Below target";
  if (target.capability !== undefined && aspect.capability !== null && aspect.capability < target.capability) return "Capability gap";
  if (aspect.maturity === null) return "Maturity not assessed";
  return "On target";
}

function requireSoc(catalogue: Catalogue, assessment: Assessment) {
  if (!catalogue.soc) throw new Error("SOC maturity catalogue is not loaded");
  if (!assessment.soc) throw new Error("Assessment has no SOC maturity answers");
  const { model, questions } = catalogue.soc;
  const result = socMaturity(model, questions, assessment.soc);
  return { model, questions, soc: assessment.soc, result };
}

/** One row per SOC aspect across all domains, ready for CSV or XLSX export. */
export function socAspectsTable(catalogue: Catalogue, assessment: Assessment): ExportTable {
  const { model, questions, soc, result } = requireSoc(catalogue, assessment);
  const wb = soc.workbook;
  const decimals = wb ? 2 : 1;

  const wbAspectByKey = new Map<string, NonNullable<typeof wb>["domains"][number]["aspects"][number]>();
  if (wb) {
    for (const d of wb.domains) {
      for (const a of d.aspects) wbAspectByKey.set(`${d.id}:${a.id}`, a);
    }
  }

  const headers = [
    "Domain",
    "Aspect",
    "Scope",
    "Maturity (0-5)",
    "Maturity level",
    "Maturity target",
    "Maturity gap",
    "Capability (0-3)",
    "Capability level",
    "Capability target",
    "Capability gap",
    "Status",
    "Completeness",
    "Assessor notes",
  ];

  const rows: string[][] = [];
  for (const domain of result.domains) {
    for (const aspect of domain.aspects) {
      const wbAspect = wbAspectByKey.get(`${domain.id}:${aspect.id}`);
      const status = socAspectStatus(aspect, domain.target);
      const matGap =
        aspect.inScope && aspect.maturity !== null
          ? Math.max(0, Math.round((domain.target.maturity - aspect.maturity + Number.EPSILON) * 100) / 100)
          : null;
      const capGap =
        aspect.inScope && domain.target.capability !== undefined && aspect.capability !== null
          ? Math.max(0, Math.round((domain.target.capability - aspect.capability + Number.EPSILON) * 100) / 100)
          : null;

      let completeness = "";
      if (aspect.inScope) {
        if (wbAspect?.completeness !== undefined) {
          completeness = pct(wbAspect.completeness, "");
        } else if (!wb && aspect.total > 0) {
          completeness = pct(aspect.answered / aspect.total, "");
        }
      }

      let notes = "";
      if (wbAspect?.comments?.length) {
        notes = wbAspect.comments.map((c) => (c.ref ? `[${c.ref}] ${c.text}` : c.text)).join("; ");
      } else if (!wb && soc.notes) {
        const aspectNotes = questions
          .filter((q) => q.aspect === aspect.id)
          .map((q) => {
            const text = soc.notes?.[q.id]?.trim();
            return text ? `${q.id}: ${text}` : "";
          })
          .filter(Boolean);
        notes = aspectNotes.join("; ");
      }

      rows.push([
        domain.name,
        aspect.name,
        aspect.inScope ? "In scope" : "Out of scope",
        aspect.inScope ? fmt(aspect.maturity, decimals) : "",
        aspect.inScope && aspect.maturity !== null ? levelFor(model.scales.maturity, aspect.maturity).name : "",
        aspect.inScope ? fmt(domain.target.maturity, decimals) : "",
        matGap !== null ? fmt(matGap, decimals) : "",
        aspect.inScope ? fmt(aspect.capability, decimals) : "",
        aspect.inScope && aspect.capability !== null ? levelFor(model.scales.capability, aspect.capability).name : "",
        aspect.inScope && domain.target.capability !== undefined ? fmt(domain.target.capability, decimals) : "",
        capGap !== null ? fmt(capGap, decimals) : "",
        status,
        completeness,
        notes,
      ]);
    }
  }

  return { headers, rows };
}

/** Domain-level SOC maturity and capability summary rows. */
export function socDomainsTable(catalogue: Catalogue, assessment: Assessment): ExportTable {
  const { model, soc, result } = requireSoc(catalogue, assessment);
  const decimals = soc.workbook ? 2 : 1;
  const headers = [
    "Domain",
    "Maturity (0-5)",
    "Maturity level",
    "Maturity target",
    "Maturity gap",
    "Capability (0-3)",
    "Capability level",
    "Capability target",
    "Capability gap",
    "In-scope aspects",
    "Total aspects",
  ];
  const rows = result.domains.map((d) => {
    const matGap = d.maturity !== null ? Math.max(0, Math.round((d.target.maturity - d.maturity + Number.EPSILON) * 100) / 100) : null;
    const capGap =
      d.target.capability !== undefined && d.capability !== null
        ? Math.max(0, Math.round((d.target.capability - d.capability + Number.EPSILON) * 100) / 100)
        : null;
    return [
      d.name,
      fmt(d.maturity, decimals),
      d.maturity !== null ? levelFor(model.scales.maturity, d.maturity).name : "",
      fmt(d.target.maturity, decimals),
      matGap !== null ? fmt(matGap, decimals) : "",
      fmt(d.capability, decimals),
      d.capability !== null ? levelFor(model.scales.capability, d.capability).name : "",
      d.target.capability !== undefined ? fmt(d.target.capability, decimals) : "",
      capGap !== null ? fmt(capGap, decimals) : "",
      String(d.aspects.filter((a) => a.inScope).length),
      String(d.aspects.length),
    ];
  });
  return { headers, rows };
}

/** Ordered improvement priorities across maturity and capability gaps. */
export function socPrioritiesTable(catalogue: Catalogue, assessment: Assessment): ExportTable {
  const { soc, result } = requireSoc(catalogue, assessment);
  const decimals = soc.workbook ? 2 : 1;
  const headers = ["Kind", "Domain", "Aspect", "Current score", "Target", "Gap", "Next level", "Guidance"];
  const all = [...result.priorities, ...result.capabilityGaps].sort((a, b) => b.gap - a.gap);
  const rows = all.map((p) => [
    p.kind === "maturity" ? "Maturity" : "Capability",
    p.domain,
    p.aspect.name,
    p.score.toFixed(decimals),
    p.target.toFixed(decimals),
    p.gap.toFixed(decimals),
    p.next ? `${p.next.level} (${p.next.name})` : "",
    p.next?.description ?? "",
  ]);
  return { headers, rows };
}

/** NIST CSF alignment rows when imported from a SOC-CMM workbook. */
export function socNistCsfTable(assessment: Assessment): ExportTable {
  const nist = assessment.soc?.workbook?.nistCsf;
  const headers = ["Framework", "Function", "Category", "Maturity (0-5)", "Capability (0-3)"];
  if (!nist) return { headers, rows: [] };
  const rows: string[][] = [];
  for (const fn of nist.functions) {
    rows.push([nist.version, fn.name, "(Function overall)", fmt(fn.maturity, 2), fmt(fn.capability, 2)]);
    for (const cat of fn.categories) {
      rows.push([nist.version, fn.name, cat.name, fmt(cat.maturity, 2), fmt(cat.capability, 2)]);
    }
  }
  return { headers, rows };
}

/** Key-value summary sheet rows for the SOC maturity XLSX workbook. */
export function socSummaryRows(catalogue: Catalogue, assessment: Assessment, asAt = new Date()): string[][] {
  const { model, soc, result } = requireSoc(catalogue, assessment);
  const wb = soc.workbook;
  const decimals = wb ? 2 : 1;
  const profile = wb?.profile;

  const overallText =
    result.overall === null
      ? "Not assessed"
      : `${result.overall.toFixed(decimals)} / 5 (${levelFor(model.scales.maturity, result.overall).name})`;

  return [
    ["Organisation", assessment.org.name || "Untitled organisation"],
    ...(assessment.org.abn && isValidAbn(assessment.org.abn) ? [["ABN", formatAbn(assessment.org.abn)]] : []),
    ["Protective marking", assessment.branding.marking],
    ...(assessment.branding.preparedFor ? [["Prepared for", assessment.branding.preparedFor]] : []),
    ...(assessment.branding.preparedBy ? [["Prepared by", assessment.branding.preparedBy]] : []),
    ["Exported", `${stampText(asAt)} from crownguard`],
    ["Answers as at", stampText(new Date(assessment.updatedAt))],
    ["Source", wb ? `${wb.fileName}${wb.version ? ` (SOC-CMM v${wb.version})` : ""}` : "Crownguard indicative SOC maturity questions"],
    ...(soc.provider ? [["Operating model", socProviders[soc.provider]]] : []),
    ...(profile?.assessmentDate ? [["Assessment date", profile.assessmentDate]] : []),
    ...(profile?.assessors ? [["Assessors", profile.assessors]] : []),
    ...(profile?.sector ? [["Sector", profile.sector]] : []),
    ...(profile?.socSize ? [["SOC size", profile.socSize]] : []),
    ...(profile?.scope ? [["Scope", profile.scope]] : []),
    ...(profile?.purpose ? [["Purpose", profile.purpose]] : []),
    [wb ? "Overall maturity" : "Indicative overall maturity", overallText],
    ["Overall target", `${result.overallTarget.toFixed(decimals)} / 5`],
    ...(wb ? [] : [["Questions answered", `${result.answered} of ${result.total} (${pct(result.confidence, "0%")} confidence)`]]),
    ["Maturity priorities below target", String(result.priorities.length)],
    ["Capability gaps below target", String(result.capabilityGaps.length)],
    ...(wb?.nistCsf ? [["NIST CSF mapping", `${wb.nistCsf.version} (${wb.nistCsf.functions.length} functions)`]] : []),
    ...(profile?.notes ? [["Workbook notes", profile.notes]] : []),
    [
      "Accessibility note",
      "This spreadsheet provides a structured, accessible alternative to the untagged PDF report. Built locally in your browser; no assessment data leaves your device.",
    ],
  ];
}

export function socAspectsCsv(catalogue: Catalogue, assessment: Assessment): string {
  return toCsv(socAspectsTable(catalogue, assessment));
}
