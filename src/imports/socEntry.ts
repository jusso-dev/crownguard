import type { Assessment } from "../format/schema";
import { socGroupLimits, toSocGroupFile, type SocGroupInput, type SocGroupItem } from "../format/socGroup";
import { dayText, isIsoDate, localDay } from "../format/vocab";
import { importLimits } from "./limits";

/** A readable name from a file's: "perth-soc-2026.xlsx" gives "perth soc 2026". */
export const fileLabel = (file: string) => file.replace(/(\.crownguard)?\.(json|xlsx)$/i, "").replace(/[-_]+/g, " ").trim();

/** A report set's file, refused here if it would be too big to open again. */
export function socSetFile(input: SocGroupInput, now = new Date()): string {
  const text = toSocGroupFile(input, now);
  const bytes = new TextEncoder().encode(text).byteLength;
  const mb = (n: number) => Math.ceil(n / (1024 * 1024));
  if (bytes > importLimits.maxAssessmentBytes) throw new Error(`the set would be ${mb(bytes)} MB, and only sets up to ${mb(importLimits.maxAssessmentBytes)} MB can be opened again. Split it into smaller sets`);
  return text;
}

/** The SOC part of an assessment, ready to add to a combined report. Undefined when it has no SOC answers. */
export function socEntryOf(a: Assessment, fallbackLabel: string): SocGroupItem | undefined {
  const { soc } = a;
  if (!soc || (!soc.workbook && Object.keys(soc.answers).length === 0)) return undefined;
  const profile = soc.workbook?.profile;
  const changed = new Date(a.updatedAt);
  // A workbook's own date, or the day the answers were last changed. An imported file's import day isn't its date.
  const date = soc.workbook ? profile?.assessmentDate : Number.isNaN(changed.getTime()) ? undefined : localDay(changed);
  return {
    label: (profile?.departments?.split(/[,;\n]/)[0] || a.org.name || fallbackLabel).trim().slice(0, socGroupLimits.label),
    ...(date && isIsoDate(date) ? { date } : {}),
    context: "",
    soc,
  };
}

/** The label, with its date or a number if another assessment already has it, so two are never confused in a report. */
export function uniqueLabel({ label, date }: SocGroupItem, taken: string[]): string {
  if (!taken.includes(label)) return label;
  // Shorten the label, never the part that tells the two apart.
  const ending = (suffix: string) => `${label.slice(0, socGroupLimits.label - suffix.length)}${suffix}`;
  const day = date ? `, ${dayText(date)}` : "";
  let name = ending(day);
  for (let n = 2; taken.includes(name); n++) name = ending(`${day} (${n})`);
  return name;
}
