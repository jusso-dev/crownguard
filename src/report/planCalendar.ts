import type { Catalogue } from "../content/schema";
import { assessmentRoadmap, effortLabels } from "../engine/roadmap";
import type { Assessment } from "../format/schema";

/** RFC 5545 text: backslashes, commas and semicolons are escaped and line breaks become `\n`. */
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");

/** RFC 5545 folds lines at 75 bytes, continuing on the next line after a space, without splitting a character. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  let out = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).byteLength;
    if (bytes + size > 75) {
      out += "\r\n ";
      bytes = 1;
    }
    out += char;
    bytes += size;
  }
  return out;
}

/** `2027-01-15` as `20270115`, or the day after it. */
const compactDay = (iso: string, addDays = 0) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + addDays)).toISOString().slice(0, 10).replaceAll("-", "");
};

/** `20270115T093000Z` */
const utcStamp = (d: Date) => `${d.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;

export interface PlanCalendar {
  /** The `.ics` file's text. */
  ics: string;
  /** How many open actions have a due date, one all-day event each. */
  events: number;
}

/**
 * The open actions with a due date as an iCalendar file, one all-day event each.
 *
 * A calendar is often shared more widely than an assessment, and each event is about a gap that is still open. So the
 * title gives only the control's id, the detail goes in the description, and events are marked private and don't block
 * out the day. An event keeps the same UID from one export to the next, so importing again updates it where the
 * calendar supports that.
 */
export function planCalendar(catalogue: Catalogue, assessment: Assessment, asAt = new Date()): PlanCalendar {
  const planned = assessmentRoadmap(catalogue, assessment).flatMap((item) => (item.due ? [{ ...item, due: item.due }] : []));
  const file = assessment.createdAt.replace(/[^0-9A-Za-z]/g, "") || "assessment";
  const stamp = utcStamp(asAt);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//crownguard//Remediation plan//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...planned.flatMap(({ question: q, owner, due, jewels }) => [
      "BEGIN:VEVENT",
      `UID:${q.id}-${file}@crownguard`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compactDay(due)}`,
      `DTEND;VALUE=DATE:${compactDay(due, 1)}`,
      `SUMMARY:${escapeText(`Security action due: ${q.id}`)}`,
      `DESCRIPTION:${escapeText(
        [
          ...(assessment.branding.marking ? [assessment.branding.marking] : []),
          `Owner: ${owner ?? "not set"}`,
          `Severity: ${q.severity}. ${effortLabels[q.effort]} effort.`,
          ...(jewels.length ? [`Protects: ${jewels.map((j) => j.name).join(", ")}`] : []),
          "",
          q.remediation,
        ].join("\n"),
      )}`,
      "CLASS:PRIVATE",
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return { ics: `${lines.map(fold).join("\r\n")}\r\n`, events: planned.length };
}
