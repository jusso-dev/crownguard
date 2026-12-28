import { describe, expect, it } from "vitest";
import { loadCatalogueFromDisk } from "../content/disk";
import type { SocRating } from "../format/vocab";
import { socMaturity } from "./soc";
import { socGroup, type SocGroupEntry } from "./socGroup";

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
    expect(r.findings[0]).toBe("Overall maturity ranges from 2.0 (Perth, Managed) to 3.6 (Sydney, Defined) out of 5.");
    expect(r.findings[1]).toMatch(/^They differ most in .+ \(2\.0 apart\), where Sydney is strongest/);
    expect(r.findings).toContain("Process is below target in every assessment.");
    const process = r.domains.find((d) => d.id === "process")!;
    expect(process).toMatchObject({ spread: 0, scores: [{ maturity: 2, target: 3 }, { maturity: 2, target: 3 }, { maturity: 2, target: 3 }] });
    // Gaps in all three come before the ones only Perth has, which aren't shared at all.
    expect(new Set(r.sharedGaps.map((g) => g.domain))).toEqual(new Set(["Process"]));
    expect(r.sharedGaps[0].entries.map((e) => e.index)).toEqual([0, 1, 2]);
    expect(r.sharedGaps[0].aim).toMatchObject({ level: 3, name: "Defined" });
    expect(r.cautions).toEqual([]);
  });

  it("puts one SOC's assessments in date order and says what rose and fell", () => {
    const r = socGroup(model, [entry("November 2026", 3, { domains: { people: 1 } }), entry("March 2025", 2, { date: "2025-03-01" })], "time");
    expect(r.entries.map((e) => e.label)).toEqual(["March 2025", "November 2026"]);
    expect(r.findings[0]).toBe("Overall maturity rose from 2.0 in March 2025 to 2.6 in November 2026, against an average target of 3.0.");
    expect(r.findings[1]).toMatch(/ improved most \(\+1\.0\)\. .+ also improved\.$/);
    expect(r.findings[2]).toBe("People (-1.0) went backwards.");
    expect(r.domains.find((d) => d.id === "people")!.change).toBe(-1);
  });

  it("lists only the gaps still open when comparing over time", () => {
    const r = socGroup(model, [entry("First", 2, { date: "2025-01-01" }), entry("Second", 3, { domains: { process: 2 } })], "time");
    expect(new Set(r.sharedGaps.map((g) => g.domain))).toEqual(new Set(["Process"]));
    expect(r.findings.at(-1)).toMatch(/^\d+ aspects have been below target every time, led by /);
    // Closed since the first, or slipped only now: not a gap that has lasted.
    expect(socGroup(model, [entry("First", 2, { date: "2025-01-01" }), entry("Second", 4)], "time").sharedGaps).toEqual([]);
    expect(socGroup(model, [entry("First", 4, { date: "2025-01-01" }), entry("Second", 2)], "time").sharedGaps).toEqual([]);
  });

  it("says when overall maturity hasn't moved", () => {
    const r = socGroup(model, [entry("First", 2, { date: "2025-01-01" }), entry("Second", 2)], "time");
    expect(r.findings[0]).toBe("Overall maturity stayed the same, at 2.0, against an average target of 3.0.");
  });

  it("warns about everything that stops the scores being like for like", () => {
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
    const all = r.cautions.join("\n");
    expect(all).toContain("different versions of SOC-CMM (2.3 and 2.4)");
    expect(all).toContain("Branch was scored with crownguard's own questions");
    expect(all).toContain("don't all cover the same aspects");
    expect(all).toContain("Their targets differ");
    expect(all).toMatch(/Branch has \d+ questions of \d+ with no rating\. Each scores 0/);
    expect(all).toContain("There's no assessment date for Branch.");
  });

  it("copes with a domain only some of them assessed, and with nothing scored at all", () => {
    const scopable = model.domains.find((d) => d.scopable)!;
    const r = socGroup(model, [entry("A", 3), entry("B", 2, { outOfScope: scopable.aspects.map((a) => a.id) })], "time");
    expect(r.domains.find((d) => d.id === scopable.id)).toMatchObject({ spread: null, change: null });
    const none = { ...entry("Empty", 3), result: socMaturity(model, questions, { answers: {}, outOfScope: [] }) };
    none.result.overall = null;
    none.result.domains.forEach((d) => (d.maturity = null));
    expect(socGroup(model, [none, none], "teams")).toMatchObject({ domains: [], findings: ["None of these assessments has a maturity score yet."] });
  });
});
