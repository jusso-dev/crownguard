import type { Assessment } from "../format/schema";
import type { SocCmmImportResult } from "./socCmm";

/** Apply an imported SOC-CMM workbook to an assessment while preserving unknown fields on `soc`. */
export function applySocWorkbook(
  assessment: Assessment,
  imported: SocCmmImportResult,
  opts: { orgName?: string } = {},
): Assessment {
  const prevSoc = assessment.soc ? { ...assessment.soc } : undefined;
  if (prevSoc && Object.keys(imported.notes).length === 0) delete prevSoc.notes;
  const orgName = opts.orgName?.trim() || (assessment.org.name.trim() ? undefined : imported.suggestedOrgName?.slice(0, 200));
  const provider = imported.provider ?? prevSoc?.provider;
  return {
    ...assessment,
    org: {
      ...assessment.org,
      ...(orgName ? { name: orgName.slice(0, 200) } : {}),
      ...(assessment.org.sector.trim() ? {} : imported.suggestedSector ? { sector: imported.suggestedSector.slice(0, 200) } : {}),
    },
    branding: {
      ...assessment.branding,
      ...(assessment.branding.preparedBy.trim() ? {} : imported.suggestedPreparedBy ? { preparedBy: imported.suggestedPreparedBy.slice(0, 200) } : {}),
    },
    soc: {
      ...prevSoc,
      answers: imported.answers,
      ...(Object.keys(imported.notes).length ? { notes: imported.notes } : {}),
      outOfScope: imported.outOfScope,
      ...(provider ? { provider } : {}),
      workbook: imported.workbook,
    },
  };
}
