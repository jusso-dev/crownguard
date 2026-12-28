import { buildXlsx } from "../lib/xlsx";

function sparseRow(cells: Record<number, string>): string[] {
  const max = Math.max(-1, ...Object.keys(cells).map(Number));
  const out = Array<string>(max + 1).fill("");
  for (const [col, val] of Object.entries(cells)) out[Number(col)] = val;
  return out;
}

/** For tests: a small official-style SOC-CMM workbook. `department` and `people` (its People score) make two of them different. */
export function sampleSocCmmXlsx({ department = "Riverbend SOC", people = "2.60" } = {}): Buffer {
  const bytes = buildXlsx([
    { name: "Introduction - INT", rows: [sparseRow({ 1: "Version", 6: "2.4.2, advanced version" })] },
    {
      name: "General - PRO",
      rows: [
        sparseRow({ 1: "Date of assessment", 6: "46128" }),
        sparseRow({ 1: "Name(s)", 6: "Alex Chen" }),
        sparseRow({ 1: "Department(s)", 6: department }),
        sparseRow({ 1: "Sector", 6: "Health" }),
        sparseRow({ 1: "SOC organisational model", 6: "Hybrid SOC" }),
      ],
    },
    {
      name: "Results - OVR",
      rows: [
        sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
        sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "3.40" }),
        sparseRow({ 2: "overall", 3: "Business", 7: "3.40", 9: "3.0", 11: "N/A", 13: "N/A" }),
        sparseRow({ 1: "People", 3: "1. Employees", 7: people }),
        sparseRow({ 2: "overall", 3: "People", 7: people, 9: "3.0", 11: "N/A", 13: "N/A" }),
        sparseRow({ 1: "Process", 3: "1. SOC Management", 7: "2.85" }),
        sparseRow({ 2: "overall", 3: "Process", 7: "2.85", 9: "3.0", 11: "N/A", 13: "N/A" }),
        sparseRow({ 1: "Technology", 3: "1. Log monitoring", 7: "3.50", 11: "2.40", 15: "Yes" }),
        sparseRow({ 3: "2. Network Monitoring", 7: "0", 11: "0", 15: "No" }),
        sparseRow({ 2: "overall", 3: "Technology", 7: "3.50", 9: "3.0", 11: "2.40", 13: "2.0" }),
        sparseRow({ 1: "Services", 3: "1. Security Monitoring", 7: "3.10", 11: "2.15", 15: "Yes" }),
        sparseRow({ 3: "5. Threat Hunting", 7: "1.50", 11: "1.20", 15: "Yes" }),
        sparseRow({ 2: "overall", 3: "Services", 7: "2.30", 9: "3.0", 11: "1.68", 13: "2.0" }),
      ],
    },
    {
      name: "Results - CSF2",
      rows: [
        sparseRow({ 6: "NIST CSF 2.0" }),
        sparseRow({ 1: "Function", 3: "Category", 9: "Maturity Score", 11: "Capability score" }),
        sparseRow({ 1: "Detect", 3: "Continuous Monitoring (DE.CM)", 9: "3.25", 11: "2.30" }),
        sparseRow({ 2: "overall", 3: "Detect", 9: "3.25", 11: "2.30" }),
      ],
    },
    {
      name: "Business - BSD",
      rows: [
        sparseRow({ 2: "Completeness (%)", 11: "100" }),
        sparseRow({ 1: "Comments and/or Remarks" }),
        sparseRow({ 11: "1.1", 13: "Charter approved by steering committee." }),
      ],
    },
  ]);
  return Buffer.from(bytes);
}
