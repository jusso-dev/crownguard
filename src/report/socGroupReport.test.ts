// @vitest-environment node
import { renderToBuffer } from "@react-pdf/renderer";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { emptyAssessment } from "../format/empty";
import type { SocGroupInput, SocScores } from "../format/socGroup";
import type { SocRating } from "../format/vocab";
import { registerFontsFromDisk } from "./fonts";
import { socGroupDocument } from "./render";
import { buildSocGroupDocx } from "./socGroupDocx";
import { buildSocGroupReport, sharedGapScores } from "./socGroupReport";

const { catalogue } = loadCatalogueFromDisk();
const { questions } = catalogue.soc!;
const AT = new Date("2026-12-28T06:00:00Z");

function rated(rating: SocRating, notRated = 0): SocScores {
  const answers = Object.fromEntries(questions.slice(notRated).map((q) => [q.id, Math.min(rating, q.kind === "capability" ? 3 : 5) as SocRating]));
  return { answers, outOfScope: [] };
}

const input = (over: Partial<SocGroupInput> = {}): SocGroupInput => ({
  org: "Riverbend <Health>",
  branding: { ...emptyAssessment().branding, preparedFor: "The board" },
  view: "teams",
  about: "Decide where next year's funding goes.",
  entries: [
    { label: "Sydney", date: "2026-11-12", context: "Runs around the clock.\nNew SIEM & sensors.", soc: rated(4) },
    { label: "Perth", date: "2026-10-02", context: "", soc: rated(2, 1) },
    { label: "  ", date: "not a date", context: "Managed by <Acme>.", soc: rated(1) },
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
        "crownguard self-rating",
        r.parts[1].rated,
        "how well the work is defined, repeated and improved",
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
      expect(text).toMatch(/rose from \d\.\d on 1 February 2025 to 4\.0 on 12 November 2026/);
      expect(text).toMatch(/Gaps closed \(\d+\)/);
      expect(text).not.toContain("Gaps they share");
    }
  }, 120_000);

  it("fits the most assessments with the longest names, and says how many scores it leaves out", async () => {
    const many = input({ entries: Array.from({ length: 24 }, (_, i) => ({ label: `${String(i + 1).padStart(2, "0")} ${"Long name ".repeat(11)}`.trim(), date: "2026-11-12", context: "", soc: rated(1) })) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const text = await pdfText(many);
    expect(warn.mock.calls.flat().join(" ")).not.toMatch(/bigger than available page/i);
    warn.mockRestore();
    expect(text).toContain("; and 18 more below target");
    for (const e of many.entries) expect(text).toContain(e.label);
  }, 240_000);

  it("never ranks self-ratings among workbook scores when it can't list them all", () => {
    const official = (rating: SocRating): SocScores => ({
      ...rated(rating),
      workbook: { fileName: `w${rating}.xlsx`, importedAt: AT.toISOString(), domains: catalogue.soc!.model.domains.map((d) => ({ id: d.id, name: d.name, maturity: rating, targetMaturity: 3, capability: null, aspects: d.aspects.map((a) => ({ id: a.id, name: a.name, maturity: rating, capability: null, inScope: true })) })) },
    });
    const entry = (label: string, soc: SocScores) => ({ label, date: "2026-11-12", context: "", soc });
    const r = buildSocGroupReport(catalogue, input({ entries: [entry("W2", official(2)), entry("S1", rated(1)), entry("S2", rated(2)), entry("W1", official(1)), entry("S3", rated(2)), entry("S4", rated(0)), entry("S5", rated(2))] }), AT);
    expect(sharedGapScores(r, r.group.sharedGaps[0])).toBe("SOC-CMM workbooks: W1 1.00; W2 2.00. Self-ratings, lowest: S4 0.00; S1 1.00; S2 2.00; and 2 more below target.");
  });

  it("shows two decimals when any score came from a workbook, and that workbook's own context", () => {
    const wb = rated(2);
    wb.workbook = {
      fileName: "perth.xlsx",
      importedAt: AT.toISOString(),
      version: "2.3.1",
      profile: { scope: "West coast only", assessors: "Internal audit", notes: "Not for the board." },
      domains: [{ id: "business", name: "Business", maturity: 1.85, targetMaturity: 3, capability: null, aspects: [{ id: "drivers", name: "Business drivers", maturity: 1.85, capability: null, inScope: true }] }],
    };
    const r = buildSocGroupReport(catalogue, input({ entries: [input().entries[0], { label: "Perth", date: "2026-10-02", context: "", soc: wb }] }), AT);
    expect(r.glance.map((g) => g.maturity)).toEqual(["4.00", "1.85"]);
    expect(r.parts[1].profile).toEqual([["Scope", "West coast only"], ["Assessed by", "Internal audit"]]);
    expect(r.parts[1].subtitle).toBe("2 October 2026. SOC-CMM workbook perth.xlsx, version 2.3.1.");
    // Free-text notes print only once the author has chosen to.
    const chosen = buildSocGroupReport(catalogue, input({ entries: [{ label: "Perth", context: "", soc: wb, includeNotes: true }] }), AT);
    expect(chosen.parts[0].profile).toContainEqual(["Notes in the workbook", "Not for the board."]);
  });
});
