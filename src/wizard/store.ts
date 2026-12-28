import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { SocAnswer, SocProvider, Answer, Mode } from "../format/vocab";
import type { AiKind } from "../content/schema";
import { exampleEntries } from "../engine/aiExamples";
import { newUseCase } from "../engine/aiRegister";
import { NOTE_MAX, OWNER_MAX, type ActionPlan, type AiUseCase, type Assessment, type Branding, type CrownJewel, type OrgProfile } from "../format/schema";
import { applyScan as mergeScan } from "../imports/apply";
import { applySocWorkbook } from "../imports/applySoc";
import type { SocCmmImportResult } from "../imports/socCmm";
import type { ScanResult } from "../imports/types";
import { autosaveKeys, isDesktop, platform } from "../platform";
import { emptyAssessment } from "../format/empty";
import { clampStep, currentStep, migrateProgress, modeOf, reachableStep, STEP_LAYOUT } from "./flow";
import { checkedStorage, invalidateProtection, keepOverOtherTab, rewriteProtection, setStorageReadOnly, STORAGE_KEY } from "./persistence";
import { sameWork } from "./work";

export { sameWork };


/** True when the platform can keep progress between visits (false in some private windows or locked-down browser profiles). */
export function storageAvailable(): boolean {
  try {
    const k = autosaveKeys.probe;
    const store = platform.autosave();
    if (!store) return false;
    store.setItem(k, "1");
    store.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

/** Whether there's a started assessment worth offering to resume. */
export const hasProgress = (a: Assessment) =>
  a.org.name.trim() !== "" ||
  a.jewels.length > 0 ||
  Object.keys(a.answers).length > 0 ||
  Object.keys(a.soc?.answers ?? {}).length > 0 ||
  Boolean(a.soc?.workbook) ||
  (a.aiRegister?.entries.length ?? 0) > 0;

/**
 * Whether anything the user entered would be lost with this assessment. Wider than `hasProgress`, which only decides
 * whether to offer "Welcome back": an ABN or a logo with no organisation name yet counts here. Choosing what to start
 * from the home screen, which sets the mode, the platform and an empty module, doesn't.
 */
export function hasWork(a: Assessment): boolean {
  if (hasProgress(a)) return true;
  const { createdAt: _started, entries = [], ...register } = a.aiRegister ?? {};
  void _started;
  const { answers = {}, outOfScope = [], ...socRest } = a.soc ?? {};
  const untouched = blank();
  return (
    entries.length + Object.keys(register).length + Object.keys(answers).length + outOfScope.length + Object.keys(socRest).length > 0 ||
    !sameWork(
      { ...a, mode: undefined, platforms: [], modules: {}, licence: {}, aiRegister: undefined, soc: undefined },
      { ...untouched, createdAt: a.createdAt },
    )
  );
}

const soc = (a: Assessment): NonNullable<Assessment["soc"]> => a.soc ?? { answers: {}, outOfScope: [] };

const blank = (): Assessment => ({ ...emptyAssessment(), progress: { step: 0, layout: STEP_LAYOUT } });

/** Move within the saved position, which always records the current step layout. */
const at = (a: Assessment, patch: Partial<NonNullable<Assessment["progress"]>>): Partial<Assessment> => ({
  progress: { ...a.progress, step: a.progress?.step ?? 0, ...patch, layout: STEP_LAYOUT },
});

const editEntry = (a: Assessment, id: string, fn: (e: AiUseCase) => AiUseCase): Partial<Assessment> => ({
  aiRegister: { ...a.aiRegister, entries: (a.aiRegister?.entries ?? []).map((e) => (e.id === id ? fn(e) : e)) },
});

interface State {
  assessment: Assessment;
  setStep: (step: number) => void;
  /**
   * Switch between the full assessment and a standalone flow (AI register or SOC maturity), at the step given
   * (default: the start). Everything already recorded is kept, so a standalone flow can become a full assessment later.
   */
  setMode: (mode: Mode, step?: number) => void;
  setSection: (section: string) => void;
  /** The open SOC maturity domain, kept apart from the Controls section so each step resumes where it was left. */
  setSocSection: (domain: string) => void;
  update: (fn: (a: Assessment) => Partial<Assessment>) => void;
  setOrg: (org: Partial<OrgProfile>) => void;
  setBranding: (b: Partial<Branding>) => void;
  setAnswer: (questionId: string, answer: Answer) => void;
  /** Turn the optional SOC maturity assessment on or off. Turning it off keeps nothing. */
  setSocIncluded: (included: boolean) => void;
  setSocAnswer: (questionId: string, answer: SocAnswer) => void;
  setSocNote: (questionId: string, note: string) => void;
  setSocScope: (aspectId: string, inScope: boolean) => void;
  /** Override a domain's target; undefined goes back to the model's default. */
  setSocTarget: (domainId: string, kind: "maturity" | "capability", value: number | undefined) => void;
  setSocProvider: (provider: SocProvider | undefined) => void;
  /** Apply an imported official SOC-CMM Excel workbook to the assessment. */
  importSocWorkbook: (imported: SocCmmImportResult) => void;
  /** Remove the imported SOC-CMM workbook while leaving manual answers editable. */
  clearSocWorkbook: () => void;
  setNote: (questionId: string, note: string) => void;
  /** Record who will close an open control and by when. Clearing both removes the entry. */
  setAction: (questionId: string, patch: PlanPatch) => void;
  /** Changes to several controls in one update, by question id, such as one due date for a whole roadmap phase. */
  setActions: (patches: Record<string, PlanPatch>) => void;
  /** Turn the optional AI use-case register on or off. Turning it off keeps nothing. */
  setAiIncluded: (included: boolean) => void;
  /** Register-level fields: when it was created, when it was last shared with the DTA, who confirmed the dates. */
  updateAiRegister: (patch: Partial<NonNullable<Assessment["aiRegister"]>>) => void;
  /** The open AI register entry, so the step resumes on it. */
  setAiSection: (entryId: string) => void;
  /** Add an entry from a preset and open it. Returns its id. */
  addAiUseCase: (kind: AiKind) => string;
  /**
   * Add an entry pre-filled from the consent import's "Found apps" panel. It keeps the panel and the open entry as
   * they are, so several apps can be added in one sitting. The entry never carries a readiness answer.
   */
  addImportedAiUseCase: (entry: AiUseCase) => void;
  updateAiUseCase: (id: string, patch: Partial<Omit<AiUseCase, "id" | "example">>) => void;
  removeAiUseCase: (id: string) => void;
  setAiAnswer: (id: string, questionId: string, answer: Answer) => void;
  setAiNote: (id: string, questionId: string, note: string) => void;
  /** Add the example entries (replacing any already loaded), starting the register if needed. */
  loadAiExamples: () => void;
  removeAiExamples: () => void;
  upsertJewel: (jewel: CrownJewel) => void;
  removeJewel: (id: string) => void;
  /** Apply an automated scan: attach evidence everywhere, set answers where decisive. Returns answers set. */
  applyScan: (scan: ScanResult, opts: { platform: string; overwrite: boolean; licence: boolean }) => number;
  load: (a: Assessment) => void;
  /**
   * Open something that must not be written back over the user's own progress: a file saved by a newer crownguard.
   * While this is set, nothing is written to this browser or to the open file, until the page is reloaded.
   */
  setReadOnly: (readOnly: boolean) => void;
  readOnly: boolean;
  reset: () => void;
  /** When this tab last had something to keep, including moves between steps. Undefined until then. Never saved. */
  keptAt?: string;
  /**
   * The earlier assessment this one is being compared with. In memory only, and never saved: it can be a decrypted
   * file. It lasts while the user goes to a control and back, and goes when a different assessment is opened.
   */
  comparedWith?: { fileName: string; assessment: Assessment };
  setComparedWith: (baseline: { fileName: string; assessment: Assessment } | undefined) => void;
  /** Goes up each time a different assessment replaces this one, so a screen can drop what it held about the last. */
  session: number;
}

type PlanPatch = Pick<ActionPlan, "owner" | "due">;

/** Plans with each control's patch applied. An entry left with nothing in it is removed, and so is an empty set of plans. */
function withPlans(current: Assessment["actions"], patches: Record<string, PlanPatch>): Assessment["actions"] {
  const actions = { ...current };
  for (const [id, patch] of Object.entries(patches)) {
    const plan: ActionPlan = { ...actions[id], ...patch };
    if (!plan.owner) delete plan.owner;
    else plan.owner = plan.owner.slice(0, OWNER_MAX);
    if (!plan.due) delete plan.due;
    if (Object.keys(plan).length) actions[id] = plan;
    else delete actions[id];
  }
  return Object.keys(actions).length ? actions : undefined;
}

/**
 * Fields that say nothing about how things stand: where the user is, how the report looks and who it's for. Reports date
 * the answers by `updatedAt`, so opening an old file to read it, or to add a logo, must leave that date alone.
 */
const NOT_ANSWERS: ReadonlySet<string> = new Set<keyof Assessment>(["progress", "mode", "org", "branding", "ismBaseline", "essentials"]);
const changesAnswers = (patch: Partial<Assessment>) => Object.keys(patch).some((key) => !NOT_ANSWERS.has(key));

export const useStore = create<State>()(
  persist(
    (set) => {
      const update: State["update"] = (fn) =>
        set((s) => {
          const patch = fn(s.assessment);
          const now = new Date().toISOString();
          return { assessment: { ...s.assessment, ...patch, ...(changesAnswers(patch) && { updatedAt: now }) }, keptAt: now };
        });
      return {
        assessment: blank(),
        readOnly: false,
        session: 0,
        setComparedWith: (comparedWith) => set({ comparedWith }),
        setReadOnly: (readOnly) => {
          setStorageReadOnly(readOnly);
          set({ readOnly });
        },
        setStep: (step) => update((a) => at(a, { step: clampStep(step, modeOf(a)) })),
        setMode: (mode, step) =>
          update((a) => ({
            // "full" is the default and is left out of saved files, so older crownguards open them without a warning.
            ...(mode === "full" ? { mode: undefined } : { mode }),
            ...at(a, { step: clampStep(step ?? 0, mode) }),
          })),
        setSection: (section) => update((a) => at(a, { section })),
        setSocSection: (socSection) => update((a) => at(a, { socSection })),
        update,
        setOrg: (org) => update((a) => ({ org: { ...a.org, ...org } })),
        setBranding: (b) => update((a) => ({ branding: { ...a.branding, ...b } })),
        setAnswer: (id, answer) => update((a) => ({ answers: { ...a.answers, [id]: answer } })),
        setNote: (id, note) => update((a) => ({ notes: { ...a.notes, [id]: note.slice(0, NOTE_MAX) } })),
        setAction: (id, patch) => update((a) => ({ actions: withPlans(a.actions, { [id]: patch }) })),
        setActions: (patches) => update((a) => ({ actions: withPlans(a.actions, patches) })),
        setSocIncluded: (included) => update((a) => ({ soc: included ? (a.soc ?? { answers: {}, outOfScope: [] }) : undefined })),
        setSocAnswer: (id, answer) => update((a) => ({ soc: { ...soc(a), answers: { ...a.soc?.answers, [id]: answer } } })),
        setSocNote: (id, note) => update((a) => ({ soc: { ...soc(a), notes: { ...a.soc?.notes, [id]: note.slice(0, NOTE_MAX) } } })),
        setSocScope: (aspect, inScope) =>
          update((a) => {
            const out = new Set(soc(a).outOfScope);
            if (inScope) out.delete(aspect);
            else out.add(aspect);
            return { soc: { ...soc(a), outOfScope: [...out].sort() } };
          }),
        setSocTarget: (domain, kind, value) =>
          update((a) => {
            const target = { ...a.soc?.targets?.[domain], [kind]: value };
            if (value === undefined) delete target[kind];
            return { soc: { ...soc(a), targets: { ...a.soc?.targets, [domain]: target } } };
          }),
        setSocProvider: (provider) => update((a) => ({ soc: { ...soc(a), provider } })),
        importSocWorkbook: (imported) => update((a) => applySocWorkbook(a, imported)),
        clearSocWorkbook: () =>
          update((a) => {
            if (!a.soc) return {};
            const { workbook: _omit, ...rest } = a.soc;
            void _omit;
            return { soc: rest };
          }),
        setAiIncluded: (included) =>
          update((a) => ({
            // Turning the register on starts the DTA's six-monthly sharing clock, so the date it was created is
            // recorded then and can be edited afterwards if the agency keeps its own.
            aiRegister: included ? { createdAt: new Date().toISOString().slice(0, 10), ...a.aiRegister, entries: a.aiRegister?.entries ?? [] } : undefined,
          })),
        updateAiRegister: (patch) => update((a) => ({ aiRegister: { entries: a.aiRegister?.entries ?? [], ...a.aiRegister, ...patch } })),
        setAiSection: (aiSection) => update((a) => at(a, { aiSection })),
        addAiUseCase: (kind) => {
          const id = crypto.randomUUID();
          update((a) => ({
            aiRegister: { ...a.aiRegister, entries: [...(a.aiRegister?.entries ?? []), newUseCase(kind, id)] },
            ...at(a, { aiSection: id }),
          }));
          return id;
        },
        addImportedAiUseCase: (entry) => update((a) => ({ aiRegister: { ...a.aiRegister, entries: [...(a.aiRegister?.entries ?? []), entry] } })),
        updateAiUseCase: (id, patch) => update((a) => editEntry(a, id, (e) => ({ ...e, ...patch }))),
        removeAiUseCase: (id) => update((a) => ({ aiRegister: { ...a.aiRegister, entries: (a.aiRegister?.entries ?? []).filter((e) => e.id !== id) } })),
        setAiAnswer: (id, q, answer) => update((a) => editEntry(a, id, (e) => ({ ...e, answers: { ...e.answers, [q]: answer } }))),
        setAiNote: (id, q, note) => update((a) => editEntry(a, id, (e) => ({ ...e, notes: { ...e.notes, [q]: note.slice(0, NOTE_MAX) } }))),
        loadAiExamples: () =>
          update((a) => {
            const examples = exampleEntries(a);
            return {
              aiRegister: { ...a.aiRegister, entries: [...(a.aiRegister?.entries ?? []).filter((e) => !e.example), ...examples] },
              ...at(a, { aiSection: examples[0].id }),
            };
          }),
        removeAiExamples: () => update((a) => ({ aiRegister: { ...a.aiRegister, entries: (a.aiRegister?.entries ?? []).filter((e) => !e.example) } })),
        upsertJewel: (j) =>
          update((a) => ({
            jewels: a.jewels.some((x) => x.id === j.id) ? a.jewels.map((x) => (x.id === j.id ? j : x)) : [...a.jewels, j],
          })),
        removeJewel: (id) =>
          update((a) => ({
            jewels: a.jewels.filter((j) => j.id !== id),
            ...(a.aiRegister && { aiRegister: { ...a.aiRegister, entries: a.aiRegister.entries.map((e) => (e.jewels.includes(id) ? { ...e, jewels: e.jewels.filter((x) => x !== id) } : e)) } }),
          })),
        applyScan: (scan, opts) => {
          let applied = 0;
          set((s) => {
            const merged = mergeScan(s.assessment, scan, opts);
            applied = merged.applied;
            return { assessment: merged.assessment, keptAt: merged.assessment.updatedAt };
          });
          return applied;
        },
        load: (assessment) => {
          const mode = modeOf(assessment);
          const progress = migrateProgress(assessment.progress ?? { step: 0 }, mode)!;
          // A file can say it was on Report with no organisation or crown jewels: open it no further than it can reach.
          set((s) => ({ session: s.session + 1, comparedWith: undefined, keptAt: new Date().toISOString(), assessment: { ...assessment, progress: { ...progress, step: currentStep({ ...assessment, progress }) } } }));
        },
        // A fresh assessment is the user's own, so it is never read-only, even after a newer file or newer progress.
        reset: () => {
          invalidateProtection();
          setStorageReadOnly(false);
          set((s) => ({ session: s.session + 1, assessment: blank(), readOnly: false, keptAt: undefined, comparedWith: undefined }));
        },
      };
    },
    {
      name: STORAGE_KEY,
      // v4: storage may wrap the JSON in an encryption envelope; state shape is unchanged.
      version: 4,
      storage: checkedStorage,
      // Desktop progress lives in SQLite, which is ready only after the platform has loaded (main.tsx rehydrates then).
      skipHydration: isDesktop,
      // Only the assessment is persisted; older saves kept the step beside it.
      partialize: (s) => ({ assessment: s.assessment }),
      migrate: (persisted, version) => {
        const p = persisted as { assessment: Assessment; step?: number };
        const mode = p.assessment ? modeOf(p.assessment) : "full";
        if (version === 0 && p.assessment && !p.assessment.progress) p.assessment.progress = { step: clampStep(p.step, mode) };
        // migrateProgress reads the saved layout, so running it again on newer saves is harmless.
        if (version < 3 && p.assessment) p.assessment.progress = migrateProgress(p.assessment.progress, mode);
        // v3 → v4: plain JSON passes through untouched (encryption is a storage-layer concern).
        return { assessment: p.assessment } as State;
      },
    },
  ),
);

export const useStep = () => useStore((s) => currentStep(s.assessment));
export const useReachable = () => useStore((s) => reachableStep(s.assessment));

const persistedValue = () => {
  const options = useStore.persist.getOptions();
  return { state: options.partialize!(useStore.getState()), version: options.version };
};

/** Await the actual persistence operation, rather than Zustand's void update action. */
export const applyProtection = (pass: string | null) => rewriteProtection(pass, persistedValue);

/** Save this tab's version over the one another tab left, and carry on saving from here. False if it couldn't. */
export const keepThisTab = () => keepOverOtherTab(() => checkedStorage.setItem(STORAGE_KEY, persistedValue()));
