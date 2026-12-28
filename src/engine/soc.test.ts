import { describe, expect, it } from "vitest";
import type { SocModel, SocQuestion } from "../content/schema";
import type { SocAnswer } from "../format/vocab";
import { isRating, levelFor, levelName, socMaturity } from "./soc";

const level = (n: number, name: string) => ({ level: n, name, description: `Level ${n} looks like this.` });
const model = {
  id: "soc",
  name: "SOC maturity",
  shortName: "SOC maturity",
  source: "soc-cmm",
  licence: "CC BY-SA 4.0",
  licenceSource: "cc-by-sa-4",
  sources: [],
  basisVersion: "2.4.2",
  attribution: "Structure from the SOC-CMM model, licensed CC BY-SA 4.0.",
  scales: {
    maturity: ["Non-existent", "Initial", "Managed", "Defined", "Quantitatively managed", "Optimising"].map((n, i) => level(i, n)),
    capability: ["Incomplete", "Performed", "Managed", "Defined"].map((n, i) => level(i, n)),
  },
  targets: { maturity: 3, capability: 2 },
  domains: [
    {
      id: "business",
      name: "Business",
      description: "Why the SOC exists.",
      scopable: false,
      capability: false,
      aspects: ["drivers", "customers", "charter", "governance", "privacy"].map((id) => ({ id, name: id })),
    },
    {
      id: "technology",
      name: "Technology",
      description: "The platforms the SOC runs.",
      scopable: true,
      capability: true,
      aspects: ["log", "network", "endpoint", "secops"].map((id) => ({ id, name: id })),
    },
  ],
} satisfies SocModel;

const q = (id: string, aspect: string, kind: SocQuestion["kind"] = "maturity"): SocQuestion => ({
  id,
  aspect,
  kind,
  question: "How well is this done?",
  why: "Because it matters to the SOC.",
  levels: Array.from({ length: kind === "maturity" ? 6 : 4 }, (_, i) => `${aspect} at level ${i}`),
  refs: [],
});
const questions = [
  ...["drivers", "customers", "charter", "governance", "privacy"].map((a, i) => q(`SOC-BUS-00${i + 1}`, a)),
  ...["log", "network", "endpoint", "secops"].flatMap((a, i) => [q(`SOC-TEC-00${2 * i + 1}`, a), q(`SOC-TEC-00${2 * i + 2}`, a, "capability")]),
];
const business = { "SOC-BUS-001": 3, "SOC-BUS-002": 2, "SOC-BUS-003": 3, "SOC-BUS-004": 2, "SOC-BUS-005": 1 } as const;
const technology = { "SOC-TEC-001": 3, "SOC-TEC-002": 2, "SOC-TEC-005": 4, "SOC-TEC-006": 2, "SOC-TEC-007": 1, "SOC-TEC-008": 1 } as const;

describe("socMaturity", () => {
  it("scores domains as the unweighted mean of their in-scope aspects, with capability alongside", () => {
    const r = socMaturity(model, questions, { answers: { ...business, ...technology }, outOfScope: ["network"] });
    const [bus, tec] = r.domains;
    expect(bus).toMatchObject({ maturity: 2.2, capability: null, target: { maturity: 3 } });
    expect(tec).toMatchObject({ maturity: 2.67, capability: 1.67, target: { maturity: 3, capability: 2 } });
    expect(tec.aspects.find((a) => a.id === "network")).toMatchObject({ inScope: false, maturity: null, capability: null });
    expect(levelFor(model.scales.maturity, bus.maturity!).name).toBe("Managed");
    expect(r.overall).toBe(2.44);
    expect(r).toMatchObject({ answered: 11, unknown: 0, total: 11, confidence: 1, overallTarget: 3 });
  });

  it("scores Unknown, unanswered and out-of-range answers as 0 and lowers confidence", () => {
    const r = socMaturity(model, questions, { answers: { ...business, ...technology, "SOC-TEC-007": "unknown", "SOC-TEC-008": 5 }, outOfScope: ["network"] });
    expect(r.domains[1].maturity).toBe(2.33);
    expect(r.domains[1].aspects.find((a) => a.id === "secops")).toMatchObject({ maturity: 0, capability: 0, unknown: 1 });
    expect(r).toMatchObject({ answered: 10, unknown: 1, total: 11, confidence: 0.82 });
  });

  it("leaves a domain unassessed when every aspect is out of scope", () => {
    const r = socMaturity(model, questions, { answers: business, outOfScope: ["log", "network", "endpoint", "secops"] });
    expect(r.domains[1]).toMatchObject({ maturity: null, capability: null });
    expect(r.overall).toBe(2.2);
    expect(r.total).toBe(5);
  });

  it("ignores scope-outs in domains that can't be scoped", () => {
    const r = socMaturity(model, questions, { answers: business, outOfScope: ["charter"] });
    expect(r.domains[0].maturity).toBe(2.2);
  });

  it("lists aspects below target, largest gap first in model order, with what the target looks like", () => {
    const r = socMaturity(model, questions, { answers: { ...business, ...technology }, outOfScope: ["network"], targets: { business: { maturity: 2.5 } } });
    expect(r.domains[0].target.maturity).toBe(2.5);
    expect(r.priorities.map((p) => [p.aspect.id, p.gap])).toEqual([
      ["secops", 2],
      ["privacy", 1.5],
      ["customers", 0.5],
      ["governance", 0.5],
    ]);
    expect(r.priorities[0].aim).toEqual({ level: 3, name: "Defined", description: "secops at level 3" });
    expect(r.capabilityGaps.map((p) => [p.aspect.id, p.score, p.aim?.name])).toEqual([["secops", 1, "Managed"]]);
    expect(r.overallTarget).toBe(2.75);
  });

  it("never names the bottom level when nobody rated the aspects behind a 0", () => {
    const name = (answers: Record<string, SocAnswer>) => {
      const d = socMaturity(model, questions, { answers, outOfScope: [] }).domains[0];
      return levelName(model, "maturity", d.maturity!, d.aspects);
    };
    const all = (answer: SocAnswer) => Object.fromEntries(Object.keys(business).map((id) => [id, answer]));
    const [first] = Object.keys(business);
    expect(name(all("unknown"))).toBe("Unknown");
    expect(name({})).toBe("Not answered");
    expect(name({ [first]: "unknown" })).toBe("Unknown");
    // One real rating of 0 is an answer, so the level stands.
    expect(name({ ...all("unknown"), [first]: 0 })).toBe(model.scales.maturity[0].name);
    const r = socMaturity(model, questions, { answers: { [first]: "unknown" }, outOfScope: [] });
    expect(new Set(r.priorities.map((p) => p.unrated))).toEqual(new Set(["Unknown", "Not answered"]));
  });

  it("names the level a score falls in without rounding up", () => {
    expect([0, 1.2, 2.6, 2.99, 3, 4.5, 5].map((s) => levelFor(model.scales.maturity, s).level)).toEqual([0, 1, 2, 2, 3, 4, 5]);
    expect(levelFor(model.scales.capability, 2.67).name).toBe("Managed");
  });

  it("rejects fractional, negative and non-finite ratings in isRating and scores them safely in socMaturity", () => {
    const matQ = questions[0];
    const capQ = questions.find((x) => x.kind === "capability")!;
    expect(isRating(matQ, 0)).toBe(true);
    expect(isRating(matQ, 5)).toBe(true);
    expect(isRating(capQ, 0)).toBe(true);
    expect(isRating(capQ, 3)).toBe(true);
    for (const invalid of [1.5, -1, 6, Number.NaN, Number.POSITIVE_INFINITY, "unknown", undefined]) {
      expect(isRating(matQ, invalid as never), String(invalid)).toBe(false);
    }
    expect(isRating(capQ, 4 as never)).toBe(false);

    const r = socMaturity(model, questions, {
      answers: { ...business, ...technology, "SOC-BUS-005": 1.5 as never, "SOC-TEC-008": -1 as never },
      outOfScope: ["network"],
    });
    expect(r.domains[0].maturity).toBe(2);
    expect(r.domains[1].maturity).toBe(2.67);
    expect(r.domains[1].capability).toBe(1.33);
    expect(r).toMatchObject({ answered: 9, unknown: 0, total: 11, confidence: 0.82 });
    expect(r.priorities.find((p) => p.aspect.id === "privacy")?.aim).toEqual({
      level: 3,
      name: "Defined",
      description: "privacy at level 3",
    });
    expect(r.capabilityGaps.find((p) => p.aspect.id === "secops")?.aim).toEqual({
      level: 2,
      name: "Managed",
      description: "secops at level 2",
    });
  });

  it("handles empty question lists and empty domain models without throwing", () => {
    const noQuestions = socMaturity(model, [], { answers: {}, outOfScope: [] });
    expect(noQuestions.overall).toBeNull();
    expect(noQuestions.overallTarget).toBe(model.targets.maturity);
    expect(noQuestions.priorities).toEqual([]);
    expect(noQuestions.capabilityGaps).toEqual([]);

    const emptyModel: SocModel = { ...model, domains: [] };
    const noDomains = socMaturity(emptyModel, [], { answers: {}, outOfScope: [] });
    expect(noDomains.domains).toEqual([]);
    expect(noDomains.overall).toBeNull();
    expect(noDomains.overallTarget).toBe(model.targets.maturity);
    expect(noDomains.confidence).toBe(0);
  });
});
