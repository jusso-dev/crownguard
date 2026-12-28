import type { Mode } from "../format/vocab";

/** A file name from free text, e.g. an organisation's name. */
const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "assessment";

const p2 = (n: number) => String(n).padStart(2, "0");
/** Local date for a file name, e.g. 2026-11-07, with the time as well (2026-11-07-1405) when `withTime`. */
const fileDate = (d: Date, withTime = false) =>
  `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}${withTime ? `-${p2(d.getHours())}${p2(d.getMinutes())}` : ""}`;

const modeSuffix: Record<Mode, string> = {
  full: "",
  "ai-register": "-ai-register",
  soc: "-soc-maturity",
};

/** The names crownguard gives the files it writes. */
export const fileNames = {
  assessment: (org: string, mode: Mode) => `${slug(org)}${modeSuffix[mode]}.crownguard.json`,
  report: (org: string, mode: Mode, at: Date) =>
    mode === "full" ? `${slug(org)}-crown-jewel-risk-${fileDate(at, true)}.pdf` : `${slug(org)}${modeSuffix[mode]}.pdf`,
  accessibleReport: (org: string, mode: Mode, at: Date) =>
    `${slug(org)}${{ full: "-crown-jewel-risk", "ai-register": "-ai-use-case-register", soc: "-soc-maturity" }[mode]}-${fileDate(at, true)}.html`,
  socDocx: (org: string) => `${slug(org)}-soc-maturity-executive-report.docx`,
  socScores: (org: string, ext: "csv" | "xlsx", at: Date) => `${slug(org)}-soc-maturity-${fileDate(at)}.${ext}`,
  /** Several SOC assessments in one report, or the set it's made from. */
  socGroup: (org: string, ext: "pdf" | "docx" | "html" | "json", at: Date) => `${slug(org)}-soc-comparison-${ext === "json" ? "set" : "report"}-${fileDate(at)}.${ext}`,
  riskRegister: (org: string, ext: "csv" | "xlsx", at: Date) => `${slug(org)}-risk-register-${fileDate(at)}.${ext}`,
  dueDates: (org: string, at: Date) => `${slug(org)}-remediation-due-dates-${fileDate(at)}.ics`,
  register: (org: string, ext: "csv" | "xlsx", at: Date) => `${slug(org)}-ai-use-case-register-${fileDate(at)}.${ext}`,
  comparison: (org: string, at: Date, ext: "txt" | "md" = "txt") => `${slug(org)}-comparison-${fileDate(at)}.${ext}`,
};

/**
 * Ask the app shell to open its "Open file" picker: the shell owns the picker (the hidden file input on the web) and
 * what happens to the file it opens. `defaultPath` starts the desktop open dialog at a recent file.
 */
export const OPEN_FILE_EVENT = "crownguard:open-file";
/** Ask the app shell to show the screen that combines SOC-CMM assessments, which any SOC report can start from. */
export const SOC_GROUP_EVENT = "crownguard:soc-group";
export const requestSocGroup = () => window.dispatchEvent(new Event(SOC_GROUP_EVENT));

export const requestOpenFile = (defaultPath?: string) =>
  window.dispatchEvent(new CustomEvent<{ defaultPath?: string }>(OPEN_FILE_EVENT, { detail: { defaultPath } }));
