import { create } from "zustand";
import { emptyAssessment } from "../format/empty";
import type { Assessment } from "../format/schema";
import { socGroupLimits, type SocGroupInput, type SocGroupItem } from "../format/socGroup";
import { dayText } from "../format/vocab";

/** An assessment in the set being put together. `id` is only for this session. */
export type SocGroupDraft = SocGroupItem & { id: string };
type Draft = Omit<SocGroupInput, "entries"> & { entries: SocGroupDraft[] };

interface State {
  draft: Draft;
  /** What the set's file last held, to know whether leaving the page would lose anything. */
  savedAs?: string;
  set: (patch: Partial<Omit<Draft, "entries">>) => void;
  /**
   * Add an assessment's SOC results. The report takes its organisation, logo and colours from the first assessment that
   * has them. The same results are never added twice.
   */
  add: (entry: SocGroupItem, from: Assessment) => void;
  edit: (id: string, patch: Partial<Pick<SocGroupItem, "label" | "date" | "context" | "includeNotes">>) => void;
  move: (id: string, by: -1 | 1) => void;
  remove: (id: string) => void;
  open: (input: SocGroupInput) => void;
  markSaved: () => void;
  clear: () => void;
}

const blank = (): Draft => ({ org: "", branding: emptyAssessment().branding, view: "teams", about: "", entries: [] });
const withId = (e: SocGroupItem): SocGroupDraft => ({ ...e, id: crypto.randomUUID() });

/** The set without session ids, as reports and files take it. */
export const toInput = ({ entries, ...rest }: Draft): SocGroupInput => ({ ...rest, entries: entries.map(({ id, ...e }) => (void id, e)) });

/** The label, with its date or a number if another assessment already has it, so two are never confused in a report. */
function unique({ label, date }: SocGroupItem, taken: string[]): string {
  if (!taken.includes(label)) return label;
  const base = date ? `${label}, ${dayText(date)}` : label;
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} (${n})`;
  return name.slice(0, socGroupLimits.label);
}

/**
 * The combined SOC report being put together. Kept in memory, so it lasts while the user moves around the app, and in
 * a file when they save it. It never touches the open assessment or this browser's storage.
 */
export const useSocGroup = create<State>()((set) => {
  const draft = (fn: (d: Draft) => Partial<Draft>) => set((s) => ({ draft: { ...s.draft, ...fn(s.draft) } }));
  const entries = (fn: (e: SocGroupDraft[]) => SocGroupDraft[]) => draft((d) => ({ entries: fn(d.entries) }));
  return {
    draft: blank(),
    set: (patch) => draft(() => patch),
    add: (entry, { org, branding }) =>
      draft((d) => {
        if (d.entries.some((e) => JSON.stringify(e.soc) === JSON.stringify(entry.soc))) return {};
        const plain = emptyAssessment().branding;
        const unstyled = !d.branding.logoDataUrl && d.branding.primary === plain.primary;
        return {
          entries: [...d.entries, withId({ ...entry, label: unique(entry, d.entries.map((e) => e.label)) })],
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
      }),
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
    markSaved: () => set((s) => ({ savedAs: JSON.stringify(toInput(s.draft)) })),
    clear: () => set({ draft: blank(), savedAs: undefined }),
  };
});

/** Whether the set holds something its file doesn't. */
export const socGroupUnsaved = () => {
  const { draft, savedAs } = useSocGroup.getState();
  return draft.entries.length > 0 && JSON.stringify(toInput(draft)) !== savedAs;
};
