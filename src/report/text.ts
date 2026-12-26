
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


