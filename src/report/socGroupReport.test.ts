// @vitest-environment node
import { renderToBuffer } from "@react-pdf/renderer";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { emptyAssessment } from "../format/empty";
import type { Assessment } from "../format/schema";
import type { SocRating } from "../format/vocab";
import { registerFontsFromDisk } from "./fonts";
import { socGroupDocument } from "./render";
import { buildSocGroupDocx } from "./socGroupDocx";
import { buildSocGroupReport, type SocGroupInput } from "./socGroupReport";

const { catalogue } = loadCatalogueFromDisk();
const { questions } = catalogue.soc!;
const AT = new Date("2026-12-28T06:00:00Z");

function rated(rating: SocRating, notRated = 0): Assessment {
  const answers = Object.fromEntries(questions.slice(notRated).map((q) => [q.id, Math.min(rating, q.kind === "capability" ? 3 : 5) as SocRating]));
  return { ...emptyAssessment(), mode: "soc", soc: { answers, outOfScope: [] } };
}

const input = (over: Partial<SocGroupInput> = {}): SocGroupInput => ({
  org: "Riverbend <Health>",
  branding: { ...emptyAssessment().branding, preparedFor: "The board" },
  view: "teams",
  about: "Decide where next year's funding goes.",
  entries: [
    { label: "Sydney", date: "2026-11-12", context: "Runs around the clock.\nNew SIEM & sensors.", assessment: rated(4) },
    { label: "Perth", date: "2026-10-02", context: "", assessment: rated(2, 1) },
    { label: "  ", date: "not a date", context: "Managed by <Acme>.", assessment: rated(1) },
  ],
  ...over,
});

async function pdfText(group: SocGroupInput) {
  const doc = await getDocument({ data: new Uint8Array(await renderToBuffer(socGroupDocument(catalogue, group, AT))) }).promise;
  const pages = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => (await (await doc.getPage(i + 1)).getTextContent()).items.map((x) => ("str" in x ? x.str : "")).join(" ")));
  return pages.join("\n").replace(/\s+/g, " ");
}
const wordText = (group: SocGroupInput) =>
  new TextDecoder()
    .decode(buildSocGroupDocx(catalogue, group, AT))
    .replace(/<w:br\/>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

beforeAll(() => registerFontsFromDisk());

describe("the combined SOC report", () => {
  it("says the same in the PDF and in Word: context, findings, every result and what to be careful of", async () => {
    const r = buildSocGroupReport(catalogue, input(), AT);
    expect(r.glance.map((g) => [g.label, g.date, g.maturity])).toEqual([
      ["Sydney", "12 November 2026", "4.0"],
      ["Perth", "2 October 2026", expect.stringMatching(/^[12]\.\d$/)],
      ["Untitled assessment", "Not recorded", "1.0"],
    ]);
    expect(r.group.cautions.length).toBeGreaterThan(0);
    for (const text of [await pdfText(input()), wordText(input())])
      for (const phrase of [
        "Riverbend <Health>",
        "The board",
        "Decide where next year's funding goes.",
        "New SIEM & sensors.",
        "Managed by <Acme>.",
        ...r.group.findings,
        ...r.group.cautions,
        "Domains side by side",
        "Highest minus lowest",
        `Gaps they share (${r.group.sharedGaps.length})`,
        "Rate it first: this question wasn't answered.",
        "nothing is averaged across them",
        "CC BY-SA 4.0",
      ])
        expect(text, phrase).toContain(phrase);
  }, 120_000);

  it("orders one SOC's assessments by date and shows the change", async () => {
    const group = input({ view: "time", entries: [input().entries[0], { ...input().entries[1], date: "2025-02-01" }] });
    for (const text of [await pdfText(group), wordText(group)]) {
      expect(text).toContain("Change, first to last");
      expect(text).toContain("in Perth to 4.0 in Sydney");
      expect(text).not.toContain("Gaps they share");
    }
  }, 120_000);

  it("shows two decimals when any score came from a workbook, and that workbook's own context", () => {
    const wb = rated(2);
    wb.soc!.workbook = {
      fileName: "perth.xlsx",
      importedAt: AT.toISOString(),
      version: "2.3.1",
      profile: { scope: "West coast only", assessors: "Internal audit" },
      domains: [{ id: "business", name: "Business", maturity: 1.85, targetMaturity: 3, capability: null, aspects: [{ id: "drivers", name: "Business drivers", maturity: 1.85, capability: null, inScope: true }] }],
    };
    const r = buildSocGroupReport(catalogue, input({ entries: [input().entries[0], { label: "Perth", date: "2026-10-02", context: "", assessment: wb }] }), AT);
    expect(r.glance.map((g) => g.maturity)).toEqual(["4.00", "1.85"]);
    expect(r.parts[1].profile).toEqual(expect.arrayContaining([["Scope", "West coast only"], ["Assessed by", "Internal audit"], ["Source", "perth.xlsx (SOC-CMM v2.3.1)"]]));
  });
});
