import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import type { SocRating } from "../format/vocab";
import { socMaturity } from "./soc";
import { isBelow, socGroup, type SocGroupEntry } from "./socGroup";

const { model, questions } = loadCatalogueFromDisk().catalogue.soc!;

/** Every question rated the same, apart from whole domains given another rating. */
function entry(label: string, rating: SocRating, over: Partial<SocGroupEntry> & { domains?: Record<string, SocRating>; outOfScope?: string[]; targets?: Record<string, { maturity?: number }>; unanswered?: string[] } = {}): SocGroupEntry {
  const { domains = {}, outOfScope = [], targets, unanswered = [], ...rest } = over;
  const domainOf = new Map(model.domains.flatMap((d) => d.aspects.map((a) => [a.id, d.id] as const)));
  const answers = Object.fromEntries(
    questions.flatMap((q) => {
      const domain = domainOf.get(q.aspect)!;
      if (unanswered.includes(domain)) return [];
      return [[q.id, Math.min(domains[domain] ?? rating, q.kind === "capability" ? 3 : 5) as SocRating]];
    }),
  );
  return { label, result: socMaturity(model, questions, { answers, outOfScope, targets }), capability: null, capabilityTarget: null, version: "2.4", fromWorkbook: false, date: "2026-11-01", ...rest };
}

describe("combining SOC assessments", () => {
  it("ranks different teams, names where they differ most and what all of them fall short in", () => {
    const r = socGroup(model, [entry("Sydney", 4, { domains: { process: 2 } }), entry("Perth", 2), entry("Retail", 3, { domains: { process: 2 } })], "teams");
    expect(r.entries.map((e) => e.label)).toEqual(["Sydney", "Perth", "Retail"]);
    expect(r.findings[0]).toBe("Overall maturity ranges from 2.0 (Perth, Managed) to 3.6 (Sydney, Defined), out of 5.");
    expect(r.findings[1]).toMatch(/^They differ most in .+ \(2\.0 apart in each\)\.$/);
    expect(r.findings).toContain("Process is below target in every assessment.");
    expect(r.domains.find((d) => d.id === "process")).toMatchObject({ spread: 0, scores: Array(3).fill({ maturity: 2, target: 3 }) });
    // Only Perth falls short elsewhere, so those aren't shared.
    expect(new Set(r.sharedGaps.map((g) => g.domain))).toEqual(new Set(["Process"]));
    expect(r.sharedGaps[0].entries.map((e) => e.index)).toEqual([0, 1, 2]);
    expect(r.sharedGaps[0].aim).toMatchObject({ level: 3, name: "Defined" });
    expect(r.changes).toBeUndefined();
  });

  it("names every team that shares the best score, and never invents a ranking between equals", () => {
    const tied = socGroup(model, [entry("A", 3, { domains: { people: 4 } }), entry("B", 3, { domains: { people: 4 } }), entry("C", 3)], "teams");
    expect(tied.findings).toContain("They differ most in People (1.0 apart), where A and B score highest and may have practices the others can use.");
    expect(tied.findings[0]).toBe("Overall maturity ranges from 3.0 (C, Defined) to 3.2 (A and B, Defined), out of 5.");
    const [a, b] = [entry("A", 2), entry("B", 2)];
    // The same score as printed, though not underneath.
    b.result.overall = 1.96;
    expect(socGroup(model, [a, b], "teams").findings[0]).toBe("They all score 2.0 of 5 overall.");
    expect(socGroup(model, [a, b], "teams", 2).findings[0]).toBe("Overall maturity ranges from 1.96 (B, Initial) to 2.00 (A, Managed), out of 5.");
  });

  it("puts one SOC's assessments in date order and says what rose, fell, closed and opened", () => {
    const r = socGroup(model, [entry("Now", 3, { domains: { people: 1 } }), entry("Then", 2, { date: "2025-03-01", domains: { people: 3 } })], "time");
    expect(r.entries.map((e) => e.label)).toEqual(["Then", "Now"]);
    expect(r.findings[0]).toBe("Overall maturity rose from 2.2 on 1 March 2025 to 2.6 on 1 November 2026, out of 5. The average target is now 3.0.");
    expect(r.findings[1]).toMatch(/^Business, Process, .+ improved most \(\+1\.0 each\)\.$/);
    expect(r.findings[2]).toBe("People (-2.0) went backwards.");
    expect(r.findings[3]).toMatch(/^\d+ gaps have closed since the first assessment: .+ and \d+ more\.$/);
    expect(r.findings[4]).toMatch(/^\d+ aspects have dropped below target: /);
    expect(r.changes!.fell[0]).toMatchObject({ from: 3, to: 1 });
  });

  it("says when overall maturity hasn't moved, and what the latest assessment did", () => {
    const same = socGroup(model, [entry("First", 2, { date: "2025-01-01" }), entry("Second", 2)], "time");
    expect(same.findings[0]).toBe("Overall maturity is 2.0 of 5, the same on 1 November 2026 as on 1 January 2025. The average target is now 3.0.");
    const upDown = socGroup(model, [entry("1", 1, { date: "2024-01-01" }), entry("2", 3, { date: "2025-01-01" }), entry("3", 2)], "time");
    expect(upDown.findings.slice(0, 2)).toEqual([
      "Overall maturity rose from 1.0 on 1 January 2024 to 2.0 on 1 November 2026, out of 5. The average target is now 3.0.",
      "Since the assessment before, on 1 January 2025, it fell by 1.0.",
    ]);
  });

  it("names a score that fell even when it's still on target", () => {
    const [then, now] = [entry("Then", 5, { date: "2025-01-01" }), entry("Now", 5, { domains: { people: 4 } })];
    expect(socGroup(model, [then, now], "time").findings.join(" ")).toMatch(/\(5\.0 to 4\.0\).* scored lower than before\./);
  });

  it("lists only the gaps still open when comparing over time", () => {
    const r = socGroup(model, [entry("First", 2, { date: "2025-01-01" }), entry("Second", 3, { domains: { process: 2 } })], "time");
    expect(new Set(r.sharedGaps.map((g) => g.domain))).toEqual(new Set(["Process"]));
    expect(r.findings.at(-1)).toMatch(/^\d+ aspects have been below target every time, led by /);
    // Closed since the first, or slipped only now: not a gap that has lasted.
    expect(socGroup(model, [entry("First", 2, { date: "2025-01-01" }), entry("Second", 4)], "time").sharedGaps).toEqual([]);
    expect(socGroup(model, [entry("First", 4, { date: "2025-01-01" }), entry("Second", 2)], "time").sharedGaps).toEqual([]);
  });

  it("reports a missed capability target, and doesn't say every target is met", () => {
    const [a, b] = [entry("A", 4, { capability: 1.4, capabilityTarget: 2 }), entry("B", 4, { capability: 2.5, capabilityTarget: 2 })];
    expect(socGroup(model, [a, b], "teams").findings).toContain("A (1.4 against 2.0) is below target for capability, which measures how fully its technology and services do their job.");
    expect(socGroup(model, [entry("A", 4), entry("B", 4)], "teams").findings).toContain("Every aspect assessed meets its targets.");
    a.result.capabilityGaps = entry("Low", 1).result.capabilityGaps;
    expect(socGroup(model, [a, b], "teams").findings.join()).not.toContain("meets its targets");
  });

  it("suggests checking causes before shared work, and says when a provider is involved", () => {
    const last = socGroup(model, [entry("Sydney", 2), entry("Retail", 2, { outsourced: true })], "teams").findings.at(-1);
    expect(last).toMatch(/fall short in all of them, led by .+\. Check whether the causes are the same before planning one programme of work\. Retail relies on a provider, so changes there may need a contract change\.$/);
  });

  it("warns first that self-ratings aren't SOC-CMM scores, then about everything else that isn't like for like", () => {
    const scopable = model.domains.find((d) => d.scopable)!;
    const r = socGroup(
      model,
      [
        entry("Head office", 3, { version: "2.3", fromWorkbook: true }),
        entry("Branch", 3, { outOfScope: [scopable.aspects[0].id], targets: { people: { maturity: 4 } }, unanswered: ["business", "people"], date: undefined }),
      ],
      "teams",
    );
    expect(r.cautions).toHaveLength(6);
    expect(r.cautions[0]).toBe("Branch was rated with crownguard's own, shorter questions. That score is indicative, and not comparable with the full SOC-CMM score for Head office. Use this report to see where to look, not to rank them.");
    const all = r.cautions.join("\n");
    expect(all).toContain("different versions of SOC-CMM (2.3 and 2.4)");
    expect(all).toContain("don't all cover the same aspects");
    expect(all).toContain("Their targets differ");
    expect(all).toMatch(/Branch has \d+ questions of \d+ with no rating\. Each scores 0/);
    expect(all).toContain("There's no assessment date for Branch.");
    expect(socGroup(model, [entry("A", 3, { fromWorkbook: true }), entry("B", 3, { fromWorkbook: true })], "teams").cautions).toEqual([]);
  });

  it("never ranks a self-rating against a workbook score, or draws a trend through both", () => {
    const own = (label: string, r: SocRating, date?: string) => entry(label, r, { date });
    const wb = (label: string, r: SocRating, date?: string) => entry(label, r, { date, fromWorkbook: true });
    const pair = socGroup(model, [own("Sydney", 4), wb("Perth", 2)], "teams");
    expect(pair.findings[0]).toBe("Overall maturity, out of 5: Perth 2.0 from a SOC-CMM workbook, and Sydney 4.0 from crownguard self-ratings. The two kinds of score can't be ranked against each other.");
    expect(pair.findings.join(" ")).not.toMatch(/ranges from|differ most|highest/);
    expect(pair.domains.every((d) => d.spread === null)).toBe(true);
    // Two of a kind can still be compared with each other.
    const three = socGroup(model, [own("Sydney", 4), wb("Perth", 2), own("Retail", 3)], "teams");
    expect(three.findings[1]).toBe("Among the self-ratings: overall maturity ranges from 3.0 (Retail, Defined) to 4.0 (Sydney, Quantitatively managed), out of 5.");

    const switched = socGroup(model, [own("Then", 4, "2025-01-01"), wb("Now", 2, "2026-01-01")], "time");
    expect(switched.findings[0]).toMatch(/^These assessments were scored in different ways, so this report can't say whether maturity rose or fell\./);
    expect(switched.changes).toBeUndefined();
    expect(switched.domains.every((d) => d.change === null)).toBe(true);
    const later = socGroup(model, [own("Self", 5, "2024-01-01"), wb("First", 2, "2025-01-01"), wb("Second", 3, "2026-01-01")], "time");
    expect(later.findings[0]).toContain("rose from 2.0 on 1 January 2025 to 3.0 on 1 January 2026");
    expect(later.findings).toContain("Self was scored a different way, so it's shown here but not part of the trend.");
  });

  it("decides what crossed a target by the scores as printed", () => {
    const [then, now] = [entry("Then", 3, { date: "2025-01-01" }), entry("Now", 3)];
    then.result.domains[0].aspects[0].maturity = 2.999;
    expect(socGroup(model, [then, now], "time", 2).changes).toEqual({ closed: [], opened: [], fell: [] });
    expect([isBelow(2.999, 3, 2), isBelow(2.99, 3, 2), isBelow(2.96, 3, 1)]).toEqual([false, true, false]);
  });

  it("doesn't call an update to the tool a different version of the model", () => {
    const at = (version: string) => entry(version, 3, { version, fromWorkbook: true });
    expect(socGroup(model, [at("2.4"), at("2.4.2")], "teams").cautions).toEqual([]);
    expect(socGroup(model, [at("2.3.1"), at("2.4.2")], "teams").cautions).toEqual([expect.stringContaining("(2.3 and 2.4)")]);
  });

  it("warns when only the capability targets differ", () => {
    const [a, b] = [entry("A", 3, { fromWorkbook: true }), entry("B", 3, { fromWorkbook: true })];
    b.result.domains.find((d) => d.target.capability !== undefined)!.target.capability = 1;
    expect(socGroup(model, [a, b], "teams").cautions).toEqual([expect.stringContaining("Their targets differ")]);
  });

  it("says a workbook's blank scores are left out, not scored 0", () => {
    const wb = entry("Perth", 3, { fromWorkbook: true, unanswered: ["business", "people"] });
    expect(socGroup(model, [wb, entry("Sydney", 3, { fromWorkbook: true })], "teams").cautions).toEqual([expect.stringMatching(/^Perth has \d+ scores of \d+ blank in its workbook\. Those are left out of its averages/)]);
  });

  it("always has something to say about an assessment with no score", () => {
    const none = entry("Empty", 3);
    none.result.overall = null;
    none.result.domains.forEach((d) => (d.maturity = null));
    expect(socGroup(model, [entry("Sydney", 3), none], "teams").findings.slice(0, 2)).toEqual(["Only Sydney has a maturity score: 3.0 of 5.", "Empty has no maturity score, so it isn't part of the comparison."]);
    expect(socGroup(model, [none, none], "teams")).toMatchObject({ domains: [], findings: ["None of these assessments has a maturity score yet."] });
    const scopable = model.domains.find((d) => d.scopable)!;
    const partly = socGroup(model, [entry("A", 3), entry("B", 2, { outOfScope: scopable.aspects.map((a) => a.id) })], "time");
    expect(partly.domains.find((d) => d.id === scopable.id)).toMatchObject({ spread: null, change: null });
  });
});
