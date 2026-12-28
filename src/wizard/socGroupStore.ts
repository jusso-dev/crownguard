import { create } from "zustand";
import { emptyAssessment } from "../format/empty";
import type { Assessment } from "../format/schema";
import { socGroupLimits, type SocGroupInput, type SocGroupItem } from "../format/socGroup";
import { dayText } from "../format/vocab";

/** An assessment in the set being put together. `id` and `source`, what was first added, are only for this session. */
export type SocGroupDraft = SocGroupItem & { id: string; source: string };
type Draft = Omit<SocGroupInput, "entries"> & { entries: SocGroupDraft[] };

interface State {
  draft: Draft;
  /** What the set's file last held, to know whether leaving the page would lose anything. */
  savedAs?: string;
  set: (patch: Partial<Omit<Draft, "entries">>) => void;
  /**
   * Add an assessment's SOC results. The report takes its organisation, logo and colours from the first assessment that
   * has them. Returns why not, for the user, when it can't be added.
   */
  add: (entry: SocGroupItem, from: Assessment) => string | undefined;
  /** Something to tell the user when they next see the set, such as why the open assessment couldn't join it. */
  problem?: string;
  setProblem: (problem: string | undefined) => void;
  edit: (id: string, patch: Partial<Pick<SocGroupItem, "label" | "date" | "context" | "includeNotes">>) => void;
  move: (id: string, by: -1 | 1) => void;
  remove: (id: string) => void;
  open: (input: SocGroupInput) => void;
  /** Record what a file now holds: the set as it was written, not as it has become since. */
  markSaved: (written: SocGroupInput) => void;
  clear: () => void;
}

const blank = (): Draft => ({ org: "", branding: emptyAssessment().branding, view: "teams", about: "", entries: [] });
/** The same results for the same team on the same day. Ratings alone aren't enough: two teams can score alike. */
const sourceOf = ({ label, date, soc }: SocGroupItem) => JSON.stringify([label, date, soc]);
const withId = (e: SocGroupItem): SocGroupDraft => ({ ...e, id: crypto.randomUUID(), source: sourceOf(e) });

/** The set without session ids, as reports and files take it. */
export const toInput = ({ entries, ...rest }: Draft): SocGroupInput => ({ ...rest, entries: entries.map(({ id, source, ...e }) => (void id, void source, e)) });

/** The label, with its date or a number if another assessment already has it, so two are never confused in a report. */
function unique({ label, date }: SocGroupItem, taken: string[]): string {
  if (!taken.includes(label)) return label;
  // Shorten the label, never the part that tells the two apart.
  const ending = (suffix: string) => `${label.slice(0, socGroupLimits.label - suffix.length)}${suffix}`;
  const day = date ? `, ${dayText(date)}` : "";
  let name = ending(day);
  for (let n = 2; taken.includes(name); n++) name = ending(`${day} (${n})`);
  return name;
}

/**
 * The combined SOC report being put together. Kept in memory, so it lasts while the user moves around the app, and in
 * a file when they save it. It never touches the open assessment or this browser's storage.
 */
export const useSocGroup = create<State>()((set, get) => {
  const draft = (fn: (d: Draft) => Partial<Draft>) => set((s) => ({ draft: { ...s.draft, ...fn(s.draft) } }));
  const entries = (fn: (e: SocGroupDraft[]) => SocGroupDraft[]) => draft((d) => ({ entries: fn(d.entries) }));
  return {
    draft: blank(),
    set: (patch) => draft(() => patch),
    setProblem: (problem) => set({ problem }),
    add: (entry, { org, branding }) => {
      const { entries: now } = get().draft;
      if (now.some((e) => e.source === sourceOf(entry))) return "it's already in the report";
      if (now.length >= socGroupLimits.entries) return `a report can hold up to ${socGroupLimits.entries} assessments`;
      draft((d) => {
        const plain = emptyAssessment().branding;
        const unstyled = !d.branding.logoDataUrl && d.branding.primary === plain.primary;
        return {
          entries: [...d.entries, { ...withId(entry), label: unique(entry, d.entries.map((e) => e.label)) }],
          // A workbook names the department it covers, not the organisation this report is for.
          org: d.org || (entry.soc.workbook ? "" : org.name),
          branding: {
            ...d.branding,
            ...(unstyled && { logoDataUrl: branding.logoDataUrl, logoBackdrop: branding.logoBackdrop, primary: branding.primary, accent: branding.accent }),
            ...(d.entries.length === 0 && { marking: branding.marking }),
            preparedFor: d.branding.preparedFor || branding.preparedFor,
            // A workbook names its assessors, who aren't who this report is prepared by.
            preparedBy: d.branding.preparedBy || (entry.soc.workbook ? "" : branding.preparedBy),
          },
        };
      });
      return undefined;
    },
    edit: (id, patch) => entries((now) => now.map((e) => (e.id === id ? { ...e, ...patch } : e))),
    move: (id, by) =>
      entries((now) => {
        const at = now.findIndex((e) => e.id === id);
        const to = at + by;
        if (at < 0 || to < 0 || to >= now.length) return now;
        const next = [...now];
        [next[at], next[to]] = [next[to], next[at]];
        return next;
      }),
    remove: (id) => entries((now) => now.filter((e) => e.id !== id)),
    open: (input) => {
      const opened = { ...input, entries: input.entries.map(withId) };
      set({ draft: opened, savedAs: JSON.stringify(toInput(opened)) });
    },
    markSaved: (written) => set({ savedAs: JSON.stringify(written) }),
    clear: () => set({ draft: blank(), savedAs: undefined, problem: undefined }),
  };
});

/** Whether the set holds something its file doesn't. */
export const socGroupUnsaved = () => {
  const { draft, savedAs } = useSocGroup.getState();
  return draft.entries.length > 0 && JSON.stringify(toInput(draft)) !== savedAs;
};
