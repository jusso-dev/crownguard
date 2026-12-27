import type { SocResult } from "../engine/soc";
import type { Assessment } from "../format/schema";

export type SocResumeSummary =
  | {
      kind: "workbook";
      fileName: string;
      version?: string;
      inScope: number;
      totalAspects: number;
      scoredAspects: number;
      overall: number | null;
      progressRatio: number | null;
    }
  | {
      kind: "manual";
      answered: number;
      total: number;
      progressRatio: number | null;
    };

/**
 * Summarise standalone SOC progress for the ResumeCard.
 * Official imported workbooks report in-scope aspect counts and workbook metadata rather than the 37 manual questions,
 * and omit the progress bar instead of showing a misleading 0% when no in-scope aspects carry scores.
 */
export function summariseSocResume(assessment: Assessment, socResult?: SocResult): SocResumeSummary {
  const wb = assessment.soc?.workbook;
  if (wb) {
    const aspects = wb.domains.flatMap((d) => d.aspects);
    const inScope = aspects.filter((a) => a.inScope);
    const scored = inScope.filter((a) => a.maturity !== null || a.capability !== null);
    return {
      kind: "workbook",
      fileName: wb.fileName,
      ...(wb.version ? { version: wb.version } : {}),
      inScope: inScope.length,
      totalAspects: aspects.length,
      scoredAspects: scored.length,
      overall: socResult?.overall ?? null,
      progressRatio: inScope.length > 0 && scored.length > 0 ? scored.length / inScope.length : null,
    };
  }
  const answered = socResult?.answered ?? 0;
  const total = socResult?.total ?? 0;
  return {
    kind: "manual",
    answered,
    total,
    progressRatio: total > 0 ? answered / total : null,
  };
}
