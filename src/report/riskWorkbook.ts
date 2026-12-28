import type { Catalogue } from "../content/schema";
import { notApplicableTable, riskRegisterCsv, riskRegisterTable, riskSummaryRows, roadmapTable } from "../engine/riskExport";
import type { Assessment } from "../format/schema";
import { buildXlsx } from "../lib/xlsx";

export { riskRegisterCsv };

/** Build a multi-sheet .xlsx workbook containing the risk register, 30/60/90-day roadmap, scoring summary and (when justified N/A controls exist) a "Not applicable" sheet. */
export function buildRiskRegisterXlsx(catalogue: Catalogue, assessment: Assessment, asAt = new Date()): Uint8Array<ArrayBuffer> {
  const register = riskRegisterTable(catalogue, assessment);
  const roadmap = roadmapTable(catalogue, assessment, asAt);
  const na = notApplicableTable(catalogue, assessment);
  const summary = riskSummaryRows(catalogue, assessment, asAt);

  const sheets = [
    {
      name: "Risk register",
      rows: [register.headers, ...register.rows],
      header: true,
      widths: register.headers.map((h) => (/Description|processes|Top open|Exposures|Obligations/i.test(h) ? 42 : /Crown jewel|Asset type|Platform/i.test(h) ? 26 : 16)),
    },
    {
      name: "Remediation roadmap",
      rows: [roadmap.headers, ...roadmap.rows],
      header: true,
      widths: roadmap.headers.map((h) => (/Recommendation|Control question|Assessor note|Framework/i.test(h) ? 46 : /Protects|Domain|Platform|Licence|Owner/i.test(h) ? 26 : 15)),
    },
    ...(na.rows.length > 0
      ? [
          {
            name: "Not applicable",
            rows: [na.headers, ...na.rows],
            header: true,
            widths: [16, 22, 24, 12, 46, 48],
          },
        ]
      : []),
    {
      name: "Summary",
      rows: summary,
      widths: [24, 100],
    },
  ];

  return buildXlsx(sheets, asAt);
}
