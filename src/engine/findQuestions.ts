import type { Question } from "../content/schema";

/** Lower case, accents removed and punctuation as spaces, with a space at each end so whole words can be matched. */
const normalise = (s: string) =>
  ` ${s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/**
 * Questions matching every word typed, by control id, wording, advice or framework reference (`ISM-1508`, `PR.AA-05`).
 * A word matches the start of a word, so "phish" finds "phishing" but "id" doesn't find "provide". Control ids come
 * first, then matches in the question itself, then the rest, each in the order given.
 */
export function findQuestions(questions: Question[], query: string): Question[] {
  const phrase = normalise(query);
  const words = phrase.split(" ").filter(Boolean);
  if (!words.length) return [];
  const hasAll = (text: string) => words.every((w) => text.includes(` ${w}`));
  const ranked = questions.flatMap((q) => {
    if (normalise(q.id).includes(phrase.trimEnd())) return [{ q, rank: 0 }];
    const asked = normalise(`${q.id} ${q.question}`);
    if (hasAll(asked)) return [{ q, rank: 1 }];
    const rest = normalise([q.why, q.yesLooksLike, q.remediation, ...q.refs.map((r) => r.ref)].join(" "));
    return hasAll(asked + rest) ? [{ q, rank: 2 }] : [];
  });
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.q);
}
