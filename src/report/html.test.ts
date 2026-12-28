// @vitest-environment node
import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import { exampleEntries } from "../engine/aiExamples";
import { emptyAssessment } from "../format/empty";
import type { Assessment } from "../format/schema";
import type { SocGroupInput } from "../format/socGroup";
import { answerText } from "../format/vocab";
import { fixtureAssessment } from "./fixture";
import { buildAiRegisterHtml, buildReportHtml, buildSocGroupHtml, buildSocHtml } from "./html";
import { buildAiRegisterReport, buildReport, buildSocReport } from "./model";
import { aboutSoc, focusText, noPassesText, passText, socTakeaways, strengthsText, tocFor } from "./narrative";
import { buildSocGroupReport } from "./socGroupReport";
import { firstSentence } from "./text";

const { catalogue } = loadCatalogueFromDisk();
const at = new Date("2026-12-28T01:02:03Z");
const everything = (platforms = ["microsoft"]): Assessment => {
  const a = fixtureAssessment(catalogue, platforms);
  return {
    ...a,
    essentials: { chapter: "enterprise-it" },
    soc: { answers: { [catalogue.soc!.questions[0].id]: 2 }, outOfScope: [] },
    aiRegister: { entries: exampleEntries(a) },
  } as Assessment;
};
const escaped = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/'/g, "&#39;").replace(/"/g, "&quot;");

describe("the accessible web page report", () => {
  it.each([["microsoft"], ["google"], ["aws"]])("has every section of the %s PDF, in order, each with a heading and a link to it", (platform) => {
    const a = everything([platform]);
    const page = buildReportHtml(catalogue, a, at);
    const model = buildReport(catalogue, a, at);
    const headings = [...page.matchAll(/<h2 id="([^"]+)">([^<]+)<\/h2>/g)].map((m) => [m[1], m[2]]);
    expect(headings).toEqual([["contents", "Contents"], ...tocFor(model).map((t) => [t.id, escaped(t.title)])]);
    for (const { id } of tocFor(model)) expect(page).toContain(`href="#${id}"`);
    for (const text of [strengthsText(model), focusText(model)]) expect(page).toContain(escaped(text));
    for (const { jewel } of model.risks) expect(page).toContain(`<h3>${escaped(jewel.name)}</h3>`);
    for (const { items } of model.findings) for (const f of items) expect(page).toContain(`: ${escaped(f.question.question)} (${f.question.id})</h4>`);
    expect(page).not.toMatch(/undefined|\[object|NaN|Invalid Date/);
    expect(page).not.toContain("This PDF is not tagged");
  });

  it("shows anything typed as text, never as markup", () => {
    const attack = `"><img src=x onerror=alert(1)><script>alert(1)</script>'&`;
    const a = everything();
    a.org.name = attack;
    a.branding = { ...a.branding, preparedBy: attack, preparedFor: attack };
    a.jewels[0] = { ...a.jewels[0], name: attack, description: attack, businessProcesses: attack };
    a.aiRegister!.entries[0] = { ...a.aiRegister!.entries[0], name: attack, ownerName: attack };
    const gap = Object.keys(a.answers).find((id) => a.answers[id] === "no")!;
    const na = Object.keys(a.answers).find((id) => a.answers[id] === "na" && a.notes[id])!;
    a.notes = { ...a.notes, [gap]: attack, [na]: attack };
    a.actions = { [gap]: { owner: attack } };
    const page = buildReportHtml(catalogue, a, at);
    for (const markup of ["<script", "<img", "onerror=alert(1)>"]) expect(page.toLowerCase()).not.toContain(markup);
    expect(page.split("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;").length).toBeGreaterThan(9);
  });

  it("keeps each AI use case's own details, exactly as recorded, when two share an id", () => {
    const a = everything();
    const [first, second] = a.aiRegister!.entries;
    a.aiRegister!.entries = [
      { ...first, id: "same", name: "First", reference: "2026-10-08", impactAssessmentDate: "2026-10-08" },
      { ...second, id: "same", name: "Second", reference: "REF-2" },
    ];
    const page = buildReportHtml(catalogue, a, at);
    const reference = (name: string) => page.split(`<h3>${name}`)[1].match(/Agency identifier \(reference number\)<\/dt><dd class="typed">([^<]*)/)![1];
    expect([reference("First"), reference("Second")]).toEqual(["2026-10-08", "REF-2"]);
    // A real date field is still written out.
    expect(page.split("<h3>First")[1]).toContain('was last updated</dt><dd class="typed">8 October 2026');
  });

  it("gives overall SOC capability, and lists maturity and capability gaps apart, each largest first", () => {
    const a = everything();
    const { questions } = catalogue.soc!;
    a.soc = { answers: Object.fromEntries(questions.map((q, i) => [q.id, q.kind === "capability" ? 0 : i % 2 ? 2 : 1])), outOfScope: [] } as Assessment["soc"];
    const page = buildReportHtml(catalogue, a, at);
    expect(page).toContain("Technology and services capability averages 0.0 of 3, against a target of 2.0.");
    const scores = (title: string) => [...page.split(`<h3>${title}, largest gap first</h3>`)[1].split("</ol>")[0].matchAll(/: ([\d.]+) of (\d), target/g)].map((m) => [Number(m[1]), m[2]]);
    const maturity = scores("Below maturity target");
    expect(new Set(maturity.map(([, scale]) => scale))).toEqual(new Set(["5"]));
    expect(maturity.map(([score]) => score)).toEqual(maturity.map(([score]) => score).sort());
    expect(new Set(scores("Below capability target").map(([, scale]) => scale))).toEqual(new Set(["3"]));
  });

  it("writes out every open gap and its fix in the standalone AI register, with none of the crown-jewel report", () => {
    const a = everything();
    a.platforms = [];
    a.jewels = [];
    const page = buildAiRegisterHtml(catalogue, a, at);
    const headings = [...page.matchAll(/<h2 id="[^"]+">([^<]+)<\/h2>/g)].map((m) => m[1]);
    expect(headings).toEqual(["Contents", "About this register", "Use cases", "Sources"]);
    const { entries } = buildAiRegisterReport(catalogue, a, at).aiRegister;
    expect(entries.flatMap((x) => x.gaps).length).toBeGreaterThan(0);
    for (const { gaps } of entries)
      for (const { question: q, answer } of gaps)
        expect(page).toContain(`${escaped(q.question)} Answer: ${answerText(answer)}. Fix: ${escaped(firstSentence(q.remediation))} (${q.id}`);
    expect(page).not.toMatch(/undefined|\[object|NaN|crown-jewel risk ratings/);
  });

  it("says what was answered, not what a good answer looks like, and where a scan found otherwise", () => {
    const a = everything();
    const [plain, disputed] = catalogue.platforms.get("microsoft")!.questions.filter((q) => a.answers[q.id] === "yes" && q.severity === "critical");
    a.evidence = {
      [disputed.id]: { source: "Prowler", scannedAt: "2026-12-01", suggested: "no", checks: [{ id: "c1", status: "fail", setting: "Public access" }] },
    } as unknown as Assessment["evidence"];
    const model = buildReport(catalogue, a, at);
    expect(model.changedFromScan).toEqual({ [disputed.id]: "no" });
    // Disputed answers never lead the list of what's working.
    expect(model.strengths.passes.at(-1)!.id).toBe(disputed.id);
    expect(passText(model, plain)).toBe(`${plain.question} Answered Yes.`);
    expect(passText(model, disputed)).toBe(`${disputed.question} Answered Yes, although a scan suggested No.`);
    const page = buildReportHtml(catalogue, a, at);
    expect(page).toContain("Answered Yes in this assessment, although the scan suggested No.");
    expect(page).toContain("1 answer differs from what a scan suggested. Appendix A shows which");
    expect(page).not.toContain("reviewed by the assessor");
  });

  it("doesn't call an N/A with no reason a disagreement with the scan, as it doesn't count as an answer", () => {
    const a = everything();
    const q = catalogue.platforms.get("microsoft")!.questions.find((x) => a.answers[x.id] === "yes")!;
    a.answers[q.id] = "na";
    a.notes = { ...a.notes, [q.id]: "" };
    a.evidence = { [q.id]: { source: "Prowler", scannedAt: "2026-12-01", suggested: "no", checks: [{ id: "c1", status: "fail", setting: "Public access" }] } } as unknown as Assessment["evidence"];
    expect(buildReport(catalogue, a, at).changedFromScan).toEqual({});
    expect(buildReportHtml(catalogue, a, at)).not.toContain("although the scan suggested");
  });

  it("puts overdue actions in the summary, longest overdue first, and says how many it leaves to the roadmap", () => {
    const a = everything();
    const gaps = buildReport(catalogue, { ...a, actions: undefined }, at).roadmap.map((r) => r.question.id);
    const past = (days: number) => new Date(at.getTime() - days * 86_400_000).toISOString().slice(0, 10);
    const summary = (page: string) => page.slice(page.indexOf('id="executive-summary"'), page.indexOf('id="crown-jewel-register"'));
    a.actions = { [gaps[0]]: { owner: "Sam Lee", due: past(10) }, [gaps[1]]: { owner: "Priya Nair", due: past(40) }, [gaps[2]]: { due: "2099-01-01" } };
    const page = summary(buildReportHtml(catalogue, a, at));
    expect(page).toContain("<h3>Overdue actions (2)</h3>");
    expect(page).toContain(" 2 planned actions are overdue.");
    expect(page.indexOf(`${gaps[1]}. Owner: Priya Nair.`)).toBeGreaterThan(0);
    expect(page.indexOf(`${gaps[0]}. Owner: Sam Lee.`)).toBeGreaterThan(page.indexOf(`${gaps[1]}. Owner`));

    a.actions = Object.fromEntries(gaps.slice(0, 7).map((id, i) => [id, { due: past(i + 2) }]));
    expect(summary(buildReportHtml(catalogue, a, at))).toContain("2 more actions are overdue. The remediation roadmap marks each one.");
    expect(buildReportHtml(catalogue, a, at)).toContain("Where an action has its own due date, work to that date.");
    a.actions = {};
    expect(buildReportHtml(catalogue, a, at)).not.toContain("work to that date");
    expect(summary(buildReportHtml(catalogue, a, at))).not.toMatch(/overdue/i);
  });

  it("loads nothing and runs nothing", () => {
    const page = buildReportHtml(catalogue, everything(), at);
    expect(page).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"`);
    for (const loads of ["<script", "<link", "<iframe", "<object", "<embed", "<form", ' src="http', "url(", "@import"]) expect(page.toLowerCase()).not.toContain(loads);
  });

  it("points to the priority actions only when there are some, and otherwise to the questions", () => {
    const a = fixtureAssessment(catalogue, ["aws"]);
    const all = (answer: "no" | "na" | undefined) => ({
      ...a,
      answers: answer ? Object.fromEntries(Object.keys(a.answers).map((id) => [id, answer])) : {},
      notes: Object.fromEntries(Object.keys(a.answers).map((id) => [id, "Not used here."])),
    });
    const text = (x: Assessment) => noPassesText(buildReport(catalogue, x, at));
    expect(text(all("no"))).toBe("No controls are fully in place yet. Start with the priority actions below.");
    expect(text(all(undefined))).toBe("No controls are fully in place yet. Answer the remaining control questions to see which actions come first.");
    expect(text(all("na"))).toBe("No controls are fully in place yet.");
    expect(buildReportHtml(catalogue, all(undefined), at)).not.toContain("priority actions below");
    expect(buildReportHtml(catalogue, all("no"), at)).toContain("<h3>Priority actions (next 30 days)</h3>");
  });

  it("still reads as a report with no crown jewels or answers", () => {
    const a = { ...fixtureAssessment(catalogue, ["aws"]), jewels: [], answers: {}, notes: {} };
    const page = buildReportHtml(catalogue, a, at);
    expect(page).toContain("No crown jewels are recorded on the selected platforms.");
    expect(page).not.toMatch(/undefined|\[object|NaN/);
  });
});

describe("the SOC web pages", () => {
  const { questions } = catalogue.soc!;
  const soc = (rating: 1 | 2 | 4) => ({ answers: Object.fromEntries(questions.map((q) => [q.id, Math.min(rating, q.kind === "capability" ? 3 : 5) as 1])), outOfScope: [] });

  it("says for one assessment what its PDF says", () => {
    const a: Assessment = { ...everything(), mode: "soc", soc: soc(2) };
    const m = buildSocReport(catalogue, a, at);
    const page = buildSocHtml(catalogue, a, at);
    expect(page).toContain(`<h1>SOC maturity assessment: ${escaped(a.org.name)}</h1>`);
    for (const text of [...socTakeaways(m.soc), ...aboutSoc(m).map((x) => x.text)]) expect(page).toContain(escaped(text));
    expect(page).not.toMatch(/undefined|\[object|NaN/);
  });

  it("prints everything its workbook records about the SOC and the assessment", () => {
    const profile = {
      assessmentDate: "2026-04-16",
      assessors: "Alex Chen",
      departments: "Riverbend SOC",
      purpose: "Plan next year",
      scope: "All sites",
      assessmentType: "Self-assessment",
      assessmentStyle: "Workshop",
      businessSize: "1,000 to 5,000",
      sector: "Health",
      yearsOperating: "3-5",
      socSize: "6 to 10",
      organisationalModel: "Hybrid SOC",
      region: "Oceania",
      geographicOperation: "National",
      notes: "Night shift not covered",
    };
    const workbook = { fileName: "riverbend.xlsx", importedAt: at.toISOString(), profile, domains: [{ id: "business", name: "Business", maturity: 3.1, targetMaturity: 3, capability: null, aspects: [] }] };
    const page = buildSocHtml(catalogue, { ...everything(), mode: "soc", soc: { answers: {}, outOfScope: [], workbook } } as Assessment, at);
    for (const [field, value] of Object.entries(profile)) expect(page, field).toContain(field === "assessmentDate" ? "16 April 2026" : escaped(value));
  });

  it("says for several what the combined PDF says, and escapes what people typed", () => {
    const input: SocGroupInput = {
      org: "Riverbend <Health>",
      branding: emptyAssessment().branding,
      view: "teams",
      about: "Decide & fund.",
      entries: [
        { label: "Sydney <b>", date: "2026-11-12", context: "New <script>alert(1)</script>", soc: soc(4) },
        { label: "Perth", context: "", soc: soc(1) },
      ],
    };
    const r = buildSocGroupReport(catalogue, input, at);
    const page = buildSocGroupHtml(catalogue, input, at);
    for (const text of [...r.group.findings, ...r.group.cautions, "Decide & fund.", "New <script>alert(1)</script>", ...r.parts[1].priorities.map((p) => p.advice)]) expect(page).toContain(escaped(text));
    expect(page).not.toContain("<script");
    expect(page).not.toMatch(/undefined|\[object|NaN/);
    expect(page).toContain('<a href="#assessment-2">Perth</a>');
    expect(page).toContain('<h2 id="assessment-2">Perth</h2>');
    // Meaning never rests on colour or weight alone.
    expect(page).toMatch(/1\.0, target 3\.0 \(below\)/);
  });
});
