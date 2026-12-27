import type { Catalogue } from "../content/schema";
import { socAspectsCsv, socAspectsTable, socDomainsTable, socNistCsfTable, socPrioritiesTable, socSummaryRows } from "../engine/socExport";
import type { Assessment } from "../format/schema";
import { buildXlsx } from "../lib/xlsx";

export { socAspectsCsv };

/**
 * Build a multi-sheet .xlsx workbook containing the SOC aspect profile, domain summary, summary metadata, and
 * (when present) improvement priorities and NIST CSF alignment sheets.
 */
export function buildSocXlsx(catalogue: Catalogue, assessment: Assessment, asAt = new Date()): Uint8Array<ArrayBuffer> {
  const aspects = socAspectsTable(catalogue, assessment);
  const domains = socDomainsTable(catalogue, assessment);
  const priorities = socPrioritiesTable(catalogue, assessment);
  const nist = socNistCsfTable(assessment);
  const summary = socSummaryRows(catalogue, assessment, asAt);

  const sheets = [
    {
      name: "Aspect profile",
      rows: [aspects.headers, ...aspects.rows],
      header: true,
      widths: aspects.headers.map((h) => (/Assessor notes/i.test(h) ? 48 : /Aspect|Domain|Status|level/i.test(h) ? 24 : 15)),
    },
    {
      name: "Domain summary",
      rows: [domains.headers, ...domains.rows],
      header: true,
      widths: domains.headers.map((h) => (/Domain|level/i.test(h) ? 24 : 16)),
    },
    ...(priorities.rows.length > 0
      ? [
          {
            name: "Improvement priorities",
            rows: [priorities.headers, ...priorities.rows],
            header: true,
            widths: [14, 22, 28, 15, 12, 12, 22, 54],
          },
        ]
      : []),
    ...(nist.rows.length > 0
      ? [
          {
            name: "NIST CSF alignment",
            rows: [nist.headers, ...nist.rows],
            header: true,
            widths: [18, 22, 42, 16, 16],
          },
        ]
      : []),
    {
      name: "Summary",
      rows: summary,
      widths: [28, 100],
    },
  ];

  return buildXlsx(sheets, asAt);
}
