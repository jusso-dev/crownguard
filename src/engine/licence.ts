import type { Platform, Question } from "../content/schema";

const chosenTier = ({ licenceTiers }: Platform, tierId: string | undefined) =>
  licenceTiers.length === 1 ? licenceTiers[0] : licenceTiers.find((t) => t.id === tierId);

export interface LicenceNeed {
  /** The licence features a control needs that aren't in the chosen tier, or all of them when no tier is chosen. */
  names: string[];
  /** Whether a tier is chosen. Without one, nobody has said the organisation doesn't have these. */
  tierKnown: boolean;
}

export function licenceNeed(platform: Platform, tierId: string | undefined, question: Question): LicenceNeed {
  const tier = chosenTier(platform, tierId);
  const have = new Set(tier?.features);
  return {
    names: question.licence.filter((l) => !have.has(l)).map((l) => platform.licenceFeatures.find((f) => f.id === l)?.name ?? l),
    tierKnown: tier !== undefined,
  };
}

/** For the report and workbook: what's needed, marked when there is no tier to compare it with. */
export const licenceNeedText = ({ names, tierKnown }: LicenceNeed, separator = ", ") =>
  names.length ? `${names.join(separator)}${tierKnown ? "" : " (licence tier not specified)"}` : "";

/** The licence to record when a platform is added: only where there is nothing to choose. */
export const onlyLicence = (platform: Platform | undefined): Record<string, string> =>
  platform?.licenceTiers.length === 1 ? { [platform.id]: platform.licenceTiers[0].id } : {};
