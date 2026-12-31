import { ImportLimitError } from "./limits";
import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import type { ImportMapping } from "../content/schema";
import { emptyAssessment } from "../format/empty";
import { applyScan } from "./apply";
import { m365SecureImporter } from "./m365Secure";
import { prowlerImporter } from "./prowler";
import { detectImporter } from "./index";

const mapping: ImportMapping = {
  id: "m365-secure",
  name: "M365-Secure",
  platform: "microsoft",
  url: "https://github.com/jusso-dev/M365-Secure",
  mappings: [
    { question: "MS-ID-001", checks: ["CA-1", "CA-2"], rationale: "MFA policies" },
    { question: "MS-ID-002", checks: ["LEG-1"], rationale: "Legacy auth" },
    { question: "MS-ID-003", checks: ["PR-1"], rationale: "Phishing resistant" },
    { question: "MS-ID-004", checks: ["NOT-IN-SCAN"], rationale: "Absent" },
  ],
};

const file = (findings: object[], skus: string[] = ["SPB"]) =>
  JSON.stringify({
    summary: {
      timestamp: "2026-10-01T03:00:00Z",
      tenant: { display_name: "Contoso Pty Ltd", primary_domain: "contoso.example", license_skus: skus.map((sku_part_number) => ({ sku_part_number })) },
      extra: "ignored",
    },
    findings,
    compliance: [],
  });
const read = (text: string, m = mapping) => m365SecureImporter.read(text, m);

describe("M365-Secure import", () => {
  it("turns a scan into evidence and suggestions, skipping checks the scan didn't run", () => {
    const r = read(
      file([
        { check_id: "CA-1", status: "pass", setting: "MFA for admins", current_value: "Enabled" },
        { check_id: "CA-2", status: "fail", setting: "MFA for users", current_value: "Disabled" },
        { check_id: "LEG-1", status: "pass" },
        { check_id: "PR-1", status: "review" },
        { check_id: "OTHER-1", status: "fail" },
      ]),
    );
    expect(r).toMatchObject({ tool: "M365-Secure", tenant: "Contoso Pty Ltd", domain: "contoso.example", licence: "business-premium", unmapped: 1, unmappedFailing: ["OTHER-1"] });
    expect(Object.fromEntries(r.suggestions.map((s) => [s.question, s.evidence.suggested]))).toEqual({
      "MS-ID-001": "partial",
      "MS-ID-002": "yes",
      "MS-ID-003": undefined,
    });
    expect(r.suggestions[0].evidence.checks.map((c) => c.id)).toEqual(["CA-1", "CA-2"]);
  });

  it("suggests the highest licence tier present", () => {
    const licence = (skus: string[]) => read(file([{ check_id: "CA-1", status: "pass" }], skus)).licence;
    expect(licence(["O365_BUSINESS_ESSENTIALS", "SPE_E5"])).toBe("microsoft-365-e5");
    expect(licence(["ENTERPRISEPACK"])).toBe("office-365-e3");
    expect(licence(["FLOW_FREE"])).toBeUndefined();
  });

  it.each([
    { skus: ["O365_BUSINESS_PREMIUM"], expected: "business-standard" },
    { skus: ["o365_business_premium"], expected: "business-standard" },
    { skus: ["O365_BUSINESS"], expected: "business-standard" },
    { skus: ["SPB"], expected: "business-premium" },
    { skus: ["spb"], expected: "business-premium" },
    { skus: ["BUSINESS_PREMIUM"], expected: "business-premium" },
    { skus: ["business_premium"], expected: "business-premium" },
    { skus: ["O365_BUSINESS_PREMIUM", "SPB"], expected: "business-premium" },
    { skus: ["SPB", "O365_BUSINESS_PREMIUM"], expected: "business-premium" },
    { skus: ["O365_BUSINESS_PREMIUM", "BUSINESS_PREMIUM"], expected: "business-premium" },
    { skus: ["BUSINESS_PREMIUM", "O365_BUSINESS_PREMIUM"], expected: "business-premium" },
    { skus: ["O365_BUSINESS_PREMIUM", "SPB", "SPE_E5"], expected: "microsoft-365-e5" },
    { skus: ["SPE_E5", "SPB", "O365_BUSINESS_PREMIUM"], expected: "microsoft-365-e5" },
    { skus: ["UNKNOWN_BUSINESS_PREMIUM"], expected: undefined },
    { skus: ["UNKNOWN_BUSINESS_PREMIUM", "O365_BUSINESS_PREMIUM"], expected: "business-standard" },
  ])("suggests $expected for licence SKUs $skus", ({ skus, expected }) => {
    expect(read(file([{ check_id: "CA-1", status: "pass" }], skus)).licence).toBe(expected);
  });

  it.each([
    { licence: true, expected: "business-standard" },
    { licence: false, expected: "business-premium" },
  ])("applies a Standard scan with licence updates set to $licence", ({ licence, expected }) => {
    const assessment = emptyAssessment();
    assessment.licence = { microsoft: "business-premium" };
    const scan = read(file([{ check_id: "LEG-1", status: "pass" }], ["O365_BUSINESS_PREMIUM"]));

    const result = applyScan(assessment, scan, { platform: "microsoft", overwrite: false, licence });

    expect(result.assessment.licence.microsoft).toBe(expected);
    expect(result.applied).toBe(1);
    expect(result.assessment.answers["MS-ID-002"]).toBe("yes");
    expect(assessment.licence.microsoft).toBe("business-premium");
  });

  it("recognises a results file with no license_skus as M365-Secure, not Prowler", () => {
    const text = JSON.stringify({
      summary: { timestamp: "2026-10-01T03:00:00Z", tenant: { display_name: "Contoso", primary_domain: "contoso.example" } },
      findings: [{ check_id: "CA-1", status: "pass", setting: "STATUS of MFA" }],
    });
    expect(m365SecureImporter.detect(text)).toBe(true);
    expect(prowlerImporter("aws").detect(text)).toBe(false);
    expect(prowlerImporter("microsoft").detect(text)).toBe(false);
    expect(detectImporter(text)).toBe(m365SecureImporter);
    expect(read(text).licence).toBeUndefined();
  });

  it("rejects files that aren't M365-Secure results", () => {
    expect(() => read('{"version": 1, "org": {}}')).toThrow(/doesn't look like an M365-Secure results file/);
  });

  it("accepts a UTF-8 BOM-prefixed M365-Secure results file", () => {
    const text = `\uFEFF${file([{ check_id: "LEG-1", status: "pass" }])}`;
    expect(m365SecureImporter.detect(text)).toBe(true);
    expect(read(text).suggestions[0].evidence.suggested).toBe("yes");
  });

  it("does not misdetect a CSV mentioning M365-Secure keys and ignores blank check_ids", () => {
    const csv = 'CHECK_ID,STATUS,CHECK_TITLE\ns3_bucket_public_access,PASS,"note mentioning ""summary"", ""findings"", ""primary_domain"""';
    expect(m365SecureImporter.detect(csv)).toBe(false);
    expect(detectImporter(csv)?.id).toBe("prowler-aws");

    const r = read(file([{ check_id: "  ", status: "fail" }, { check_id: " LEG-1 ", status: "pass" }]));
    expect(r.unmapped).toBe(0);
    expect(r.unmappedFailing).toEqual([]);
    expect(r.suggestions[0].evidence.checks[0].id).toBe("LEG-1");
  });

  it("leaves full retention protection for the assessor to verify after a vault check passes", () => {
    const scan = read(file([{ check_id: "AZ-BACKUP-001", status: "pass" }]), catalogue.imports.get("m365-secure")!);
    expect(Object.fromEntries(scan.suggestions.map((s) => [s.question, s.evidence.suggested]))).toMatchObject({
      "MS-AZ-005": "partial",
      "MS-BCK-004": "partial",
    });
  });

  it("applies the shipped mapping's safeguards to the consent and impersonation checks", () => {
    const r = read(
      file([
        { check_id: "ENTRA-CONSENT-003", status: "pass" },
        { check_id: "ENTRA-CONSENT-004", status: "fail" },
        { check_id: "ENTRA-ENTAPP-020", status: "fail" },
      ]),
      catalogue.imports.get("m365-secure")!,
    );
    const suggested = Object.fromEntries(r.suggestions.map((s) => [s.question, s.evidence.suggested]));
    expect(suggested["MS-APP-006"]).toBe("partial");
    // The impersonation check's false fails go to the assessor, not to No.
    expect(suggested["MS-APP-005"]).toBeUndefined();
    expect(r.suggestions.find((s) => s.question === "MS-APP-005")!.evidence.checks.map((c) => c.id)).toEqual(["ENTRA-ENTAPP-020"]);
  });
});

it("keeps the production 5,000-finding boundary inclusive and the last failure decisive", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ check_id: "CA-1", status: i === 4999 ? "fail" : "pass" }));
  expect(read(file(rows)).suggestions[0].evidence.suggested).toBe("partial");
  expect(() => read(file([...rows, { check_id: "unknown", status: "pass" }]))).toThrow(ImportLimitError);
});
