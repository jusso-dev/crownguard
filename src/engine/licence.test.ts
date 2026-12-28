// @vitest-environment node
import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { licenceNeed, licenceNeedText, onlyLicence } from "./licence";

const { catalogue } = loadCatalogueFromDisk();
const bundle = (id: string) => catalogue.platforms.get(id)!;
const microsoft = bundle("microsoft");
const needsP1 = microsoft.questions.find((q) => q.licence.includes("entra-p1"))!;

describe("licence needs", () => {
  it("compares with the chosen tier, and says so when none is chosen", () => {
    const need = (tier?: string) => licenceNeedText(licenceNeed(microsoft.platform, tier, needsP1));
    expect(need("microsoft-365-e5")).toBe("");
    expect(need("business-basic")).toMatch(/^Microsoft Entra ID P1/);
    expect(need("business-basic")).not.toContain("not specified");
    expect(need(undefined)).toBe(`${need("business-basic")} (licence tier not specified)`);
    expect(need("a-tier-since-removed")).toBe(need(undefined));
  });

  it("chooses a licence for the user only where there is one", () => {
    expect(onlyLicence(microsoft.platform)).toEqual({});
    expect(onlyLicence(bundle("google").platform)).toEqual({});
    expect(onlyLicence(bundle("aws").platform)).toEqual({ aws: bundle("aws").platform.licenceTiers[0].id });
    // An older file with none recorded isn't told it lacks what AWS includes.
    const aws = bundle("aws").questions.find((q) => q.licence.length)!;
    expect(licenceNeed(bundle("aws").platform, undefined, aws)).toEqual({ names: [], tierKnown: true });
  });
});
