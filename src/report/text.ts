
import { dayText, ISO_DATE, stampText } from "../format/vocab";

export const firstSentence = (t: string) => t.split(/(?<=\.)\s/)[0];

export const sentence = (t: string) => (/[.?!]$/.test(t) ? t : `${t}.`);

export const exceedsLength = (t: string, maxChars: number) => Array.from(t).length > maxChars;

/** Truncate cleanly by Unicode code point (never splitting surrogate pairs) at a word boundary when sensible. */
export function truncateText(t: string, maxChars: number, suffix = "…"): string {
  const chars = Array.from(t);
  if (chars.length <= maxChars) return t;
  const cut = chars.slice(0, maxChars).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > maxChars / 2 ? cut.slice(0, space) : cut).trimEnd()}${suffix}`;
}

/** Format a valid `YYYY-MM-DD` date in en-AU style, or return the raw string if it isn't a valid ISO calendar day. */
export function safeDayText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (ISO_DATE.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(trimmed)) return dayText(trimmed);
  }
  return trimmed;
}

/** Format a timestamp or `YYYY-MM-DD` string without ever producing "Invalid Date". */
export function safeStampText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (ISO_DATE.test(trimmed)) {
    const d = new Date(`${trimmed}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().startsWith(trimmed)) return dayText(trimmed);
    return trimmed;
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? trimmed : stampText(d);
}


