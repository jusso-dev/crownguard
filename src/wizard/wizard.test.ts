import { describe, expect, it, vi } from "vitest";
import { assessmentSchema, SCHEMA_VERSION, type Assessment, type CrownJewel } from "../format/schema";
import { hasProgress } from "./store";
import { clampStep, currentStep, migrateProgress, STEP_LAYOUT, stepIndex, stepsFor } from "./flow";
import { emptyAssessment } from "../format/empty";
import { relativeTime } from "./time";

describe("save and resume", () => {
  it("describes how long ago progress was saved", () => {
    const now = Date.parse("2026-10-08T10:00:00Z");
    expect(relativeTime("2026-10-08T09:59:40Z", now)).toBe("just now");
    expect(relativeTime("2026-10-08T09:55:00Z", now)).toBe("5 min ago");
    expect(relativeTime("2026-10-08T07:00:00Z", now)).toBe("3 hr ago");
    expect(relativeTime("2026-10-01T07:00:00Z", now)).toMatch(/1 Oct 2026/);
  });

  it("changes the date of the answers only when an answer changes, not when an old file is read or its report restyled", async () => {
    const { useStore } = await import("./store");
    const september = "2026-09-21T01:00:00.000Z";
    useStore.getState().load({ ...emptyAssessment(), org: { ...emptyAssessment().org, name: "Acme" }, platforms: ["microsoft"], updatedAt: september });
    const s = useStore.getState();
    const date = () => useStore.getState().assessment.updatedAt;
    s.setStep(1);
    s.setSection("identity");
    s.setBranding({ preparedFor: "The board" });
    s.setOrg({ abn: "51824753556" });
    s.update(() => ({ essentials: { chapter: "cloud" } }));
    expect(date()).toBe(september);
    // Those are still kept, and the header says when.
    expect(useStore.getState().keptAt! > september).toBe(true);

    for (const change of [() => s.setAnswer("MS-ID-001", "yes"), () => s.setNote("MS-ID-001", "Checked"), () => s.setAction("MS-ID-002", { owner: "Priya" }), () => s.removeJewel("none"), () => s.setSocIncluded(true)]) {
      useStore.setState((x) => ({ assessment: { ...x.assessment, updatedAt: september } }));
      change();
      expect(date() > september).toBe(true);
    }
    s.reset();
  });

  it("only offers to resume a started assessment", () => {
    const a = emptyAssessment();
    expect(hasProgress(a)).toBe(false);
    expect(hasProgress({ ...a, org: { ...a.org, name: "Acme" } })).toBe(true);
    expect(hasProgress({ ...a, answers: { "MS-ID-001": "yes" } })).toBe(true);
  });

  it("keeps a resumed step inside the step list", () => {
    for (const mode of ["full", "ai-register", "soc"] as const) {
      const last = stepsFor(mode).length - 1;
      expect([undefined, -3, 2.7, 99].map((n) => clampStep(n, mode))).toEqual([0, 0, 2, last]);
    }
  });

  it("opens a saved position no further than the assessment can reach", async () => {
    const blank = { ...emptyAssessment(), progress: { step: 99, layout: STEP_LAYOUT } };
    expect(currentStep(blank)).toBe(0);
    const named = { ...blank, org: { ...blank.org, name: "Acme" }, platforms: ["microsoft"] };
    expect(stepsFor()[currentStep(named)]).toBe("Crown jewels");
    expect(stepsFor()[currentStep({ ...named, jewels: [{ id: "j1" } as CrownJewel] })]).toBe("Report");
    expect(stepsFor("ai-register")[currentStep({ ...blank, mode: "ai-register" as const, org: named.org })]).toBe("Report");
    expect(stepsFor("soc")[currentStep({ ...blank, mode: "soc" as const, org: named.org })]).toBe("Report");
    // load() stores the capped step, so Generate on Report can't be reached by editing the file.
    const { useStore } = await import("./store");
    useStore.getState().load(blank);
    expect(useStore.getState().assessment.progress?.step).toBe(0);
    useStore.getState().reset();
  });

  it("resumes on the same step after steps were added to the list", () => {
    // Layout 1 had no SOC maturity or AI register steps; layout 2 had no AI register step.
    const stepAfter = (p: { step: number; layout?: number }) => stepsFor()[migrateProgress(p)!.step];
    expect(stepAfter({ step: 3 })).toBe("Controls");
    expect(stepAfter({ step: 4 })).toBe("Review");
    expect(stepAfter({ step: 6 })).toBe("Report");
    expect(stepAfter({ step: 4, layout: 2 })).toBe("SOC maturity");
    expect(stepAfter({ step: 5, layout: 2 })).toBe("Review");
    expect(stepAfter({ step: 5, layout: STEP_LAYOUT })).toBe("AI register");
    expect(migrateProgress({ step: 3, section: "microsoft:identity" })).toMatchObject({ section: "microsoft:identity", layout: STEP_LAYOUT });
    expect(stepsFor("ai-register")[migrateProgress({ step: 3, aiSection: "x" }, "ai-register")!.step]).toBe("Branding");
  });

  it("accepts files with an AI register, and rejects values off the DTA's lists", async () => {
    const { exampleEntries } = await import("../engine/aiExamples");
    const entries = exampleEntries({ jewels: [] });
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), aiRegister: { entries } }).success).toBe(true);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), aiRegister: { entries: [{ ...entries[0], lifecycle: "pilot" }] } }).success).toBe(false);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), aiRegister: { entries: [{ ...entries[0], impactAssessmentDate: "1 July 2026" }] } }).success).toBe(false);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), aiRegister: { entries: [{ ...entries[0], answers: { "AIR-ACC-001": "maybe" } }] } }).success).toBe(false);
  });

  it("accepts saved files with and without progress", () => {
    const { progress: _omit, ...legacy } = { ...emptyAssessment() };
    void _omit;
    expect(assessmentSchema.safeParse(legacy).success).toBe(true);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), progress: { step: 3, section: "microsoft:identity" } }).success).toBe(true);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), progress: { step: 500 } }).success).toBe(false);
  });

  it("accepts the optional Essentials chapter, opens older files without it, and rejects an unknown chapter", () => {
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), essentials: { chapter: "enterprise-it" } }).success).toBe(true);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), essentials: { chapter: "cloud" } }).success).toBe(true);
    const older = assessmentSchema.safeParse(emptyAssessment());
    expect(older.success && older.data.essentials).toBeUndefined();
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), essentials: { chapter: "ot" } }).success).toBe(false);
  });

  it("accepts files with SOC maturity answers, and rejects ratings or targets off the scale", () => {
    const soc = { answers: { "SOC-BUS-001": 3, "SOC-TEC-002": "unknown" }, outOfScope: ["network-monitoring"], targets: { technology: { maturity: 3.5, capability: 2 } }, provider: "outsourced" };
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), soc }).success).toBe(true);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), soc: { ...soc, answers: { "SOC-BUS-001": 6 } } }).success).toBe(false);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), soc: { ...soc, answers: { "SOC-BUS-001": "mostly" } } }).success).toBe(false);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), soc: { ...soc, targets: { business: { maturity: 3.3 } } } }).success).toBe(false);
    expect(assessmentSchema.safeParse({ ...emptyAssessment(), soc: { ...soc, provider: "vendor" } }).success).toBe(false);
  });
});

describe("SOC maturity in the store", () => {
  it("records answers, scope and targets, and drops everything when removed", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setSocIncluded(true);
    s.setSocAnswer("SOC-BUS-001", 2);
    s.setSocScope("network-monitoring", false);
    s.setSocTarget("technology", "maturity", 4);
    s.setSocTarget("technology", "capability", 2.5);
    s.setSocTarget("technology", "maturity", undefined);
    s.setSocProvider("hybrid");
    expect(useStore.getState().assessment.soc).toEqual({
      answers: { "SOC-BUS-001": 2 },
      outOfScope: ["network-monitoring"],
      targets: { technology: { capability: 2.5 } },
      provider: "hybrid",
    });
    s.setSocScope("network-monitoring", true);
    expect(useStore.getState().assessment.soc?.outOfScope).toEqual([]);
    s.setSocIncluded(false);
    expect(useStore.getState().assessment.soc).toBeUndefined();
  });

  it("keeps the Controls section and the SOC domain apart, so each step resumes where it was left", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setSection("microsoft:apps-consent");
    s.setSocSection("people");
    s.setSection("microsoft:identity");
    expect(useStore.getState().assessment.progress).toMatchObject({ section: "microsoft:identity", socSection: "people" });
  });

  it("caps notes at the length a saved file allows, and shortens longer notes in older files instead of refusing them", async () => {
    const { useStore } = await import("./store");
    const { NOTE_MAX } = await import("../format/schema");
    const s = useStore.getState();
    s.reset();
    s.setNote("MS-ID-001", "x".repeat(NOTE_MAX + 50));
    s.setSocIncluded(true);
    s.setSocNote("SOC-BUS-001", "y".repeat(NOTE_MAX + 50));
    const a = useStore.getState().assessment;
    expect(a.notes["MS-ID-001"]).toHaveLength(NOTE_MAX);
    expect(a.soc?.notes?.["SOC-BUS-001"]).toHaveLength(NOTE_MAX);
    const parsed = assessmentSchema.safeParse({ ...emptyAssessment(), notes: { "MS-ID-001": "z".repeat(NOTE_MAX + 10) } });
    expect(parsed.success && parsed.data.notes["MS-ID-001"].length).toBe(NOTE_MAX);
  });
});

describe("telling whether work would be lost", () => {
  it("ignores where the assessment was left, but not a change to it", async () => {
    const { sameWork } = await import("./store");
    const a = { ...emptyAssessment(), notes: { "MS-ID-001": "Tracked in CHG-1042." } };
    expect(sameWork(a, { ...a, progress: { step: 5 }, updatedAt: "2027-01-01T00:00:00.000Z" })).toBe(true);
    expect(sameWork(a, { ...a, notes: {} })).toBe(false);
    expect(sameWork(a, { ...a, org: { ...a.org, name: "Riverbend Health" } })).toBe(false);
  });

  it("matches a field cleared and typed again, which moves it to the end of its object", async () => {
    const { sameWork, useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setAction("MS-ID-001", { owner: "Alex Chen", due: "2027-01-15" });
    const saved = useStore.getState().assessment;
    s.setAction("MS-ID-001", { owner: "" });
    expect(sameWork(saved, useStore.getState().assessment)).toBe(false);
    s.setAction("MS-ID-001", { owner: "Alex Chen" });
    expect(sameWork(saved, useStore.getState().assessment)).toBe(true);
    s.reset();
  });

  it("counts anything entered, even before there is an organisation name, but not just starting", async () => {
    const { hasWork, useStore } = await import("./store");
    const s = useStore.getState();
    const now = () => hasWork(useStore.getState().assessment);
    s.reset();
    expect(now()).toBe(false);
    s.setStep(0);
    s.update(() => ({ platforms: ["aws"], licence: { aws: "aws-standard" } }));
    expect(now()).toBe(false);
    s.setMode("ai-register");
    s.setAiIncluded(true);
    expect(now()).toBe(false);
    s.updateAiRegister({ lastSharedWithDta: "2026-12-01" });
    expect(now()).toBe(true);

    for (const enter of [
      () => s.setOrg({ abn: "51824753556" }),
      () => s.setOrg({ sector: "Health" }),
      () => s.setOrg({ regulations: ["privacy-act"] }),
      () => s.setBranding({ logoDataUrl: "data:image/png;base64,AAAA" }),
      () => s.setSocProvider("in-house"),
      () => s.setNote("MS-ID-001", "Tracked in CHG-1042."),
    ]) {
      s.reset();
      enter();
      expect(now(), enter.toString()).toBe(true);
    }
    s.reset();
  });
});

describe("confirming something that can't be undone", () => {
  it("counts a yes only while the assessment it was asked about is still open", async () => {
    const { useStore } = await import("./store");
    const { platform } = await import("../platform");
    const { confirmAction } = await import("./confirmAction");
    const ask = vi.spyOn(platform, "confirm");
    try {
      ask.mockResolvedValue(true);
      expect(await confirmAction("Remove it?")).toBe(true);
      ask.mockResolvedValue(false);
      expect(await confirmAction("Remove it?")).toBe(false);

      // Another assessment opens before the answer.
      ask.mockImplementation(async () => {
        useStore.getState().load(emptyAssessment());
        return true;
      });
      expect(await confirmAction("Remove it?")).toBe(false);
      // Editing the same one doesn't make the answer stale.
      ask.mockImplementation(async () => {
        useStore.getState().setNote("MS-ID-001", "Still the same assessment");
        return true;
      });
      expect(await confirmAction("Remove it?")).toBe(true);
    } finally {
      ask.mockRestore();
      useStore.getState().reset();
    }
  });
});

describe("owners and due dates in the store", () => {
  it("records, edits and clears a plan, leaving nothing behind in the file", async () => {
    const { useStore } = await import("./store");
    const { OWNER_MAX } = await import("../format/schema");
    const s = useStore.getState();
    s.reset();
    s.setAction("MS-ID-001", { owner: "Alex Chen" });
    s.setAction("MS-ID-001", { due: "2027-01-15" });
    s.setAction("MS-ID-002", { owner: "y".repeat(OWNER_MAX + 20) });
    const { actions } = useStore.getState().assessment;
    expect(actions?.["MS-ID-001"]).toEqual({ owner: "Alex Chen", due: "2027-01-15" });
    expect(actions?.["MS-ID-002"]?.owner).toHaveLength(OWNER_MAX);

    s.setAction("MS-ID-002", { owner: "" });
    s.setAction("MS-ID-001", { owner: "" });
    expect(useStore.getState().assessment.actions).toEqual({ "MS-ID-001": { due: "2027-01-15" } });
    s.setAction("MS-ID-001", { due: undefined });
    expect(useStore.getState().assessment.actions).toBeUndefined();
    s.reset();
  });

  it("changes several plans at once without touching the rest", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setAction("MS-ID-001", { owner: "Alex Chen" });
    s.setAction("MS-ID-003", { owner: "Priya Nair", due: "2027-03-01" });
    s.setActions({ "MS-ID-001": { due: "2027-01-26" }, "MS-ID-002": { due: "2027-01-26" } });
    expect(useStore.getState().assessment.actions).toEqual({
      "MS-ID-001": { owner: "Alex Chen", due: "2027-01-26" },
      "MS-ID-002": { due: "2027-01-26" },
      "MS-ID-003": { owner: "Priya Nair", due: "2027-03-01" },
    });
    s.reset();
  });

  it("marks when another assessment replaces the open one, but not when it is edited", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    const session = () => useStore.getState().session;
    const start = session();
    s.setAction("MS-ID-001", { owner: "Alex Chen" });
    expect(session()).toBe(start);
    s.load(emptyAssessment());
    expect(session()).toBe(start + 1);
    s.reset();
    expect(session()).toBe(start + 2);
  });

  it("keeps a field a later build added to a plan", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.load({ ...emptyAssessment(), actions: { "MS-ID-001": { owner: "Alex Chen", status: "started" } } } as Assessment);
    s.setAction("MS-ID-001", { owner: "" });
    expect(useStore.getState().assessment.actions).toEqual({ "MS-ID-001": { status: "started" } });
    s.reset();
  });
});

describe("AI register in the store", () => {
  it("adds, edits and removes use cases, and keeps example entries apart", async () => {
    const { useStore } = await import("./store");
    const { catalogue } = await import("../content/catalogue");
    const kinds = catalogue.aiRegister!.model.kinds;
    const s = useStore.getState();
    s.reset();
    s.setAiIncluded(true);
    expect(useStore.getState().assessment.aiRegister).toMatchObject({ entries: [] });
    // Turning it on starts the DTA six-monthly sharing clock.
    expect(useStore.getState().assessment.aiRegister?.createdAt).toBe(new Date().toISOString().slice(0, 10));
    const id = s.addAiUseCase(kinds.find((k) => k.id === "m365-copilot")!);
    expect(useStore.getState().assessment.progress?.aiSection).toBe(id);
    s.updateAiUseCase(id, { ownerName: "Jo", criteria: ["c4"] });
    s.setAiAnswer(id, "AIR-ACC-001", "yes");
    s.setAiNote(id, "AIR-ACC-001", "z".repeat(5000));
    s.loadAiExamples();
    s.loadAiExamples();
    let entries = useStore.getState().assessment.aiRegister!.entries;
    expect(entries.filter((e) => e.example)).toHaveLength(3);
    const mine = entries.find((e) => e.id === id)!;
    expect(mine).toMatchObject({ ownerName: "Jo", criteria: ["c4"], answers: { "AIR-ACC-001": "yes" } });
    const { NOTE_MAX } = await import("../format/schema");
    expect(mine.notes["AIR-ACC-001"]).toHaveLength(NOTE_MAX);
    s.removeAiExamples();
    entries = useStore.getState().assessment.aiRegister!.entries;
    expect(entries.map((e) => e.id)).toEqual([id]);
    s.removeAiUseCase(id);
    expect(useStore.getState().assessment.aiRegister!.entries).toEqual([]);
    s.setAiIncluded(false);
    expect(useStore.getState().assessment.aiRegister).toBeUndefined();
  });

  it("unlinks a crown jewel from AI use cases when it's removed", async () => {
    const { useStore } = await import("./store");
    const { catalogue } = await import("../content/catalogue");
    const { fixtureAssessment } = await import("../report/fixture");
    const s = useStore.getState();
    s.reset();
    const jewel = fixtureAssessment(catalogue, ["microsoft"]).jewels[0];
    s.upsertJewel(jewel);
    s.setAiIncluded(true);
    const id = s.addAiUseCase(catalogue.aiRegister!.model.kinds[0]);
    s.updateAiUseCase(id, { jewels: [jewel.id] });
    s.removeJewel(jewel.id);
    expect(useStore.getState().assessment.aiRegister!.entries[0].jewels).toEqual([]);
  });
});

describe("the standalone AI register mode", () => {
  it("runs its own step list and reaches the register from an organisation name alone", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setMode("ai-register", 0);
    s.setAiIncluded(true);
    const a = useStore.getState().assessment;
    expect(a.mode).toBe("ai-register");
    expect(clampStep(a.progress?.step, "ai-register")).toBe(0);
    // An organisation name is all the standalone flow gates on.
    s.setOrg({ name: "Riverbend Health" });
    expect(hasProgress(useStore.getState().assessment)).toBe(true);
  });

  it("upgrading to a full assessment keeps every register entry, answer and note", async () => {
    const { useStore } = await import("./store");
    const { catalogue } = await import("../content/catalogue");
    const s = useStore.getState();
    s.reset();
    s.setMode("ai-register", 0);
    s.setAiIncluded(true);
    const id = s.addAiUseCase(catalogue.aiRegister!.model.kinds.find((k) => k.id === "m365-copilot")!);
    s.updateAiUseCase(id, { ownerName: "Priya Natarajan", notes: { "AIR-ACC-001": "Checked with the service owner." } });
    s.setAiAnswer(id, "AIR-ACC-001", "yes");
    // The Report step's "Turn this into a full crown-jewel assessment" button: full mode, at Environment.
    s.setMode("full", stepIndex("full", "environment"));
    const a = useStore.getState().assessment;
    expect(a.mode).toBeUndefined();
    expect(stepsFor()[a.progress!.step]).toBe("Environment");
    expect(a.aiRegister?.entries.map((e) => e.id)).toEqual([id]);
    expect(a.aiRegister?.entries[0]).toMatchObject({
      ownerName: "Priya Natarajan",
      answers: { "AIR-ACC-001": "yes" },
      notes: { "AIR-ACC-001": "Checked with the service owner." },
    });
  });

  it("carries the mode through a save and reopen, and opens older files in the full assessment", async () => {
    const { useStore } = await import("./store");
    const { toSaveFile } = await import("../format/saveFile");
    const { parseAssessment } = await import("../format/parse");
    const s = useStore.getState();
    s.reset();
    s.setMode("ai-register", 2);
    s.setOrg({ name: "Riverbend Health" });
    const raw = JSON.parse(toSaveFile(useStore.getState().assessment)) as Record<string, unknown>;
    expect(raw.mode).toBe("ai-register");
    expect(raw.schemaVersion).toBe(SCHEMA_VERSION);
    const parsed = parseAssessment(raw);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind === "ok") {
      expect(parsed.assessment.mode).toBe("ai-register");
      expect(parsed.assessment.progress?.step).toBe(2);
    }
    // A full assessment omits the field entirely, so older crownguards open it without a warning.
    s.reset();
    const full = JSON.parse(toSaveFile(useStore.getState().assessment)) as Record<string, unknown>;
    expect(full.mode).toBeUndefined();
    const older = parseAssessment(full);
    expect(older.kind).toBe("ok");
    if (older.kind === "ok") expect(older.notices).toEqual([]);
  });

  it("counts started registers as progress worth resuming", async () => {
    const { useStore } = await import("./store");
    const { catalogue } = await import("../content/catalogue");
    const s = useStore.getState();
    s.reset();
    s.setMode("ai-register", 0);
    s.setAiIncluded(true);
    expect(hasProgress(useStore.getState().assessment)).toBe(false);
    s.addAiUseCase(catalogue.aiRegister!.model.kinds[0]);
    expect(hasProgress(useStore.getState().assessment)).toBe(true);
  });
});

describe("the standalone SOC maturity mode", () => {
  it("runs its own five-step list and reaches Report from an organisation name alone", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setMode("soc", 0);
    s.setSocIncluded(true);
    expect(stepsFor("soc")).toEqual(["Organisation", "SOC maturity", "Review", "Branding", "Report"]);
    expect(useStore.getState().assessment.mode).toBe("soc");
    expect(hasProgress(useStore.getState().assessment)).toBe(false);
    s.setSocAnswer("SOC-BUS-001", 3);
    expect(hasProgress(useStore.getState().assessment)).toBe(true);
  });

  it("upgrading to a full assessment keeps every SOC answer, target, note and provider", async () => {
    const { useStore } = await import("./store");
    const s = useStore.getState();
    s.reset();
    s.setMode("soc", 0);
    s.setSocIncluded(true);
    s.setSocProvider("hybrid");
    s.setSocAnswer("SOC-BUS-001", 3);
    s.setSocNote("SOC-BUS-001", "Charter approved.");
    s.setSocTarget("business", "maturity", 4);
    s.setSocScope("network-monitoring", false);

    s.setMode("full", stepIndex("full", "environment"));
    const a = useStore.getState().assessment;
    expect(a.mode).toBeUndefined();
    expect(stepsFor()[a.progress!.step]).toBe("Environment");
    expect(a.soc).toEqual({
      provider: "hybrid",
      answers: { "SOC-BUS-001": 3 },
      notes: { "SOC-BUS-001": "Charter approved." },
      targets: { business: { maturity: 4 } },
      outOfScope: ["network-monitoring"],
    });
  });

  it("carries mode: 'soc' through a save and reopen", async () => {
    const { useStore } = await import("./store");
    const { toSaveFile } = await import("../format/saveFile");
    const { parseAssessment } = await import("../format/parse");
    const s = useStore.getState();
    s.reset();
    s.setMode("soc", 1);
    s.setOrg({ name: "Riverbend Health" });
    s.setSocIncluded(true);
    s.setSocAnswer("SOC-BUS-001", 2);
    const raw = JSON.parse(toSaveFile(useStore.getState().assessment)) as Record<string, unknown>;
    expect(raw.mode).toBe("soc");
    expect(raw.schemaVersion).toBe(SCHEMA_VERSION);
    const parsed = parseAssessment(raw);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind === "ok") {
      expect(parsed.assessment.mode).toBe("soc");
      expect(parsed.assessment.progress?.step).toBe(1);
      expect(parsed.assessment.soc?.answers["SOC-BUS-001"]).toBe(2);
    }
  });
});

describe("N/A needs a reason", () => {
  it("drops unjustified N/A answers from scoring, keeps justified ones", async () => {
    const { effectiveAnswers, needsReason } = await import("../engine/risk");
    const a = {
      ...emptyAssessment(),
      answers: { "MS-ID-001": "na", "MS-ID-002": "na", "MS-ID-003": "no" } as const,
      notes: { "MS-ID-002": "Cloud-only, no AD", "MS-ID-001": "   " },
    };
    expect(needsReason(a, "MS-ID-001")).toBe(true);
    expect(needsReason(a, "MS-ID-002")).toBe(false);
    expect(effectiveAnswers(a)).toEqual({ "MS-ID-002": "na", "MS-ID-003": "no" });
  });
});

describe("starting afresh in the store", () => {
  it("is never read-only, even after newer progress or a newer file made it so", async () => {
    const { useStore } = await import("./store");
    useStore.getState().setReadOnly(true);
    useStore.getState().reset();
    expect(useStore.getState().readOnly).toBe(false);
  });
});

describe("importing a scan in the store", () => {
  it("leaves a kept answer's evidence alone when a later scan is imported", async () => {
    const { useStore } = await import("./store");
    const scan = (source: string, suggestions: [string, "yes" | "no" | undefined][]) => ({
      tool: source,
      tenant: "Contoso",
      domain: "contoso.example",
      scannedAt: "2026-10-01T03:00:00Z",
      unmapped: 0,
      unmappedFailing: [],
      suggestions: suggestions.map(([question, suggested]) => ({ question, evidence: { source, tenant: "Contoso", scannedAt: "2026-10-01T03:00:00Z", suggested, checks: [] } })),
    });
    const s = useStore.getState();
    s.reset();
    s.applyScan(scan("first", [["MS-ID-001", "yes"], ["MS-ID-002", "yes"]]), { platform: "microsoft", overwrite: false, licence: false });
    // Keep my answers: MS-ID-001 keeps its answer and the evidence behind it; MS-ID-003 was unanswered, so it takes both.
    expect(s.applyScan(scan("second", [["MS-ID-001", "no"], ["MS-ID-003", "no"]]), { platform: "microsoft", overwrite: false, licence: false })).toBe(1);
    // Replace, but the scan is non-decisive for MS-ID-002: its answer and evidence stay.
    s.applyScan(scan("third", [["MS-ID-002", undefined]]), { platform: "microsoft", overwrite: true, licence: false });
    let a = useStore.getState().assessment;
    expect(a.answers).toMatchObject({ "MS-ID-001": "yes", "MS-ID-002": "yes", "MS-ID-003": "no" });
    expect(a.evidence?.["MS-ID-001"]?.source).toBe("first");
    expect(a.evidence?.["MS-ID-002"]?.source).toBe("first");
    expect(a.evidence?.["MS-ID-003"]?.source).toBe("second");
    // Replace with a decisive scan: the answer and its evidence both move.
    s.applyScan(scan("fourth", [["MS-ID-001", "no"]]), { platform: "microsoft", overwrite: true, licence: false });
    a = useStore.getState().assessment;
    expect(a.answers["MS-ID-001"]).toBe("no");
    expect(a.evidence?.["MS-ID-001"]?.source).toBe("fourth");
  });
});

describe("crash recovery and assessment file size limits", () => {
  it("builds a plaintext recovery payload when unlocked and an encrypted envelope when a passphrase is active", async () => {
    const { buildRecoveryPayload } = await import("./ErrorBoundary");
    const { decryptJson, isEncryptedEnvelope } = await import("../format/crypto");
    const a = { ...emptyAssessment(), org: { ...emptyAssessment().org, name: "Riverbend Health" } };

    const plain = await buildRecoveryPayload(a, "hash123");
    expect(plain.encrypted).toBe(false);
    expect(plain.exceedsOpenLimit).toBe(false);
    expect(plain.filename).toBe("riverbend-health.crownguard.json");
    expect(JSON.parse(plain.text).org.name).toBe("Riverbend Health");

    const enc = await buildRecoveryPayload(a, "hash123", "correct-horse-battery-staple");
    expect(enc.encrypted).toBe(true);
    expect(enc.exceedsOpenLimit).toBe(false);
    expect(enc.filename).toBe("riverbend-health.crownguard.json");
    const parsed = JSON.parse(enc.text) as unknown;
    expect(isEncryptedEnvelope(parsed)).toBe(true);
    const decrypted = (await decryptJson(parsed, "correct-horse-battery-staple")) as { org: { name: string } };
    expect(decrypted.org.name).toBe("Riverbend Health");

    // Flags payloads exceeding the reopen byte limit so recovery warns instead of promising direct restore.
    const { importLimits } = await import("../imports/limits");
    const originalMax = importLimits.maxAssessmentBytes;
    Object.assign(importLimits, { maxAssessmentBytes: 32 });
    try {
      const oversized = await buildRecoveryPayload(a, "hash123");
      expect(oversized.exceedsOpenLimit).toBe(true);
    } finally {
      Object.assign(importLimits, { maxAssessmentBytes: originalMax });
    }
  });

  it("blocks recovery backup downloads for locked or read-only newer-schema assessments", async () => {
    const { canRecoverBackup } = await import("./ErrorBoundary");
    const started = { ...emptyAssessment(), org: { ...emptyAssessment().org, name: "Riverbend Health" } };
    expect(canRecoverBackup({ readOnly: false, assessment: started }, false)).toBe(true);
    expect(canRecoverBackup({ readOnly: true, assessment: started }, false)).toBe(false);
    expect(canRecoverBackup({ readOnly: false, assessment: started }, true)).toBe(false);
    expect(canRecoverBackup({ readOnly: false, assessment: emptyAssessment() }, false)).toBe(false);
    // Work with no organisation name yet is still work.
    const unnamed = { ...emptyAssessment(), org: { ...emptyAssessment().org, abn: "51 824 753 556" } };
    expect(canRecoverBackup({ readOnly: false, assessment: unnamed }, false)).toBe(true);
  });

  it("enforces the 32 MB assessment file size bound across bytes and UTF-8 text", async () => {
    const { assertAssessmentBytes, assertAssessmentText, importLimits } = await import("../imports/limits");
    expect(() => assertAssessmentBytes(importLimits.maxAssessmentBytes)).not.toThrow();
    expect(() => assertAssessmentBytes(importLimits.maxAssessmentBytes + 1)).toThrow(/32 MB/);
    expect(assertAssessmentText("hello 界")).toBe(9);
  });
});

describe("ColorField state reconciliation", () => {
  it("resets invalid hex text and touched state when resetKey bumps even if value is unchanged", async () => {
    const { reconcileColorField } = await import("./ColorField");
    const next = reconcileColorField(
      { text: "ZZZ", seen: "#1f3a5f", seenReset: 0, touched: true },
      "#1f3a5f",
      1,
    );
    expect(next).toEqual({
      text: "#1F3A5F",
      seen: "#1f3a5f",
      seenReset: 1,
      touched: false,
    });
  });

  it("clears touched on external value changes and keeps valid shorthand text while typing", async () => {
    const { reconcileColorField } = await import("./ColorField");
    expect(
      reconcileColorField({ text: "ZZZ", seen: "#1f3a5f", seenReset: 0, touched: true }, "#4a1942", 0),
    ).toEqual({
      text: "#4A1942",
      seen: "#4a1942",
      seenReset: 0,
      touched: false,
    });
    expect(
      reconcileColorField({ text: "#0b5", seen: "#1f3a5f", seenReset: 0, touched: true }, "#00bb55", 0),
    ).toEqual({
      text: "#0b5",
      seen: "#00bb55",
      seenReset: 0,
      touched: false,
    });
  });
});

describe("ResumeCard SOC workbook summary", () => {
  it("reports imported workbook metadata, in-scope aspects and scored progress ratio", async () => {
    const { summariseSocResume } = await import("./resumeSummary");
    const { catalogue } = await import("../content/catalogue");
    const { socMaturity } = await import("../engine/soc");
    const a: Assessment = {
      ...emptyAssessment(),
      mode: "soc",
      soc: {
        answers: {},
        outOfScope: ["network-monitoring"],
        workbook: {
          fileName: "riverbend-soc-cmm-2.4.2.xlsx",
          importedAt: "2026-10-08T10:00:00Z",
          version: "2.4.2, advanced version",
          domains: [
            {
              id: "business",
              name: "Business",
              maturity: 3.42,
              targetMaturity: 3,
              capability: null,
              aspects: [
                { id: "business-drivers", name: "Business Drivers", maturity: 3.42, capability: null, inScope: true },
              ],
            },
            {
              id: "technology",
              name: "Technology",
              maturity: 2.95,
              targetMaturity: 3,
              capability: 2.15,
              targetCapability: 2,
              aspects: [
                { id: "log-monitoring", name: "Log monitoring", maturity: 2.95, capability: 2.15, inScope: true },
                { id: "network-monitoring", name: "Network Monitoring", maturity: null, capability: null, inScope: false },
              ],
            },
          ],
        },
      },
    };
    const socResult = socMaturity(catalogue.soc!.model, catalogue.soc!.questions, a.soc!);
    expect(summariseSocResume(a, socResult)).toEqual({
      kind: "workbook",
      fileName: "riverbend-soc-cmm-2.4.2.xlsx",
      version: "2.4.2, advanced version",
      inScope: 2,
      totalAspects: 3,
      scoredAspects: 2,
      overall: 3.19,
      progressRatio: 1,
    });
  });

  it("computes partial ratios and omits the progress bar when no in-scope aspects are scored", async () => {
    const { summariseSocResume } = await import("./resumeSummary");
    const partial: Assessment = {
      ...emptyAssessment(),
      mode: "soc",
      soc: {
        answers: {},
        outOfScope: [],
        workbook: {
          fileName: "partial.xlsx",
          importedAt: "2026-10-08T10:00:00Z",
          domains: [
            {
              id: "business",
              name: "Business",
              maturity: 3,
              targetMaturity: 3,
              capability: null,
              aspects: [
                { id: "business-drivers", name: "Business Drivers", maturity: 3, capability: null, inScope: true },
                { id: "charter", name: "Charter", maturity: null, capability: null, inScope: true },
              ],
            },
          ],
        },
      },
    };
    expect(summariseSocResume(partial)).toMatchObject({
      kind: "workbook",
      inScope: 2,
      totalAspects: 2,
      scoredAspects: 1,
      progressRatio: 0.5,
    });

    const unscored: Assessment = {
      ...partial,
      soc: {
        ...partial.soc!,
        workbook: {
          ...partial.soc!.workbook!,
          domains: [
            {
              ...partial.soc!.workbook!.domains[0],
              maturity: null,
              aspects: [
                { id: "business-drivers", name: "Business Drivers", maturity: null, capability: null, inScope: true },
              ],
            },
          ],
        },
      },
    };
    expect(summariseSocResume(unscored)).toMatchObject({
      kind: "workbook",
      inScope: 1,
      scoredAspects: 0,
      progressRatio: null,
    });
  });

  it("reports manual SOC question progress when no workbook is imported", async () => {
    const { summariseSocResume } = await import("./resumeSummary");
    const { catalogue } = await import("../content/catalogue");
    const { socMaturity } = await import("../engine/soc");
    const a: Assessment = {
      ...emptyAssessment(),
      mode: "soc",
      soc: { answers: { "SOC-BUS-001": 3 }, outOfScope: [] },
    };
    const socResult = socMaturity(catalogue.soc!.model, catalogue.soc!.questions, a.soc!);
    expect(summariseSocResume(a, socResult)).toEqual({
      kind: "manual",
      answered: 1,
      total: socResult.total,
      progressRatio: 1 / socResult.total,
    });
  });
});

describe("ephemeral mode reactivity and branding cover preview", () => {
  it("notifies every ephemeral subscriber immediately when the flag toggles", async () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => { items.set(k, v); },
      removeItem: (k: string) => { items.delete(k); },
    });
    const { notifyEphemeral, subscribeEphemeral } = await import("./PrivacyControls");
    const { isEphemeralMode, setEphemeralMode } = await import("./persistence");
    const seenA: boolean[] = [];
    const seenB: boolean[] = [];
    const unsubA = subscribeEphemeral(() => seenA.push(isEphemeralMode()));
    const unsubB = subscribeEphemeral(() => seenB.push(isEphemeralMode()));
    try {
      setEphemeralMode(true);
      notifyEphemeral();
      expect(seenA.at(-1)).toBe(true);
      expect(seenB.at(-1)).toBe(true);
      setEphemeralMode(false);
      notifyEphemeral();
      expect(seenA.at(-1)).toBe(false);
      expect(seenB.at(-1)).toBe(false);
    } finally {
      unsubA();
      unsubB();
      setEphemeralMode(false);
      vi.unstubAllGlobals();
    }
  });

  it("applies break-words to the protective marking in the BrandingStep cover preview", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { BrandingStep } = await import("./steps/BrandingStep");
    const html = renderToStaticMarkup(createElement(BrandingStep));
    expect(html).toContain(
      `class="break-words text-[10px] font-semibold tracking-wider">${emptyAssessment().branding.marking}</div>`,
    );
  });
});
