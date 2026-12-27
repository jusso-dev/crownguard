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
 * Questions matching every word typed, by control id, wording, advice or framework reference (`ISM-1508`,
 * `NIST PR.AA-05`, `Essential Eight backups`). `frameworkName` gives the name shown beside a reference.
 * A word matches the start of a word, so "phish" finds "phishing" but "id" doesn't find "provide". Control ids come
 * first, then matches in the question itself, then the rest, each in the order given.
 */
export function findQuestions(questions: Question[], query: string, frameworkName: (id: string) => string = (id) => id): Question[] {
  const words = normalise(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const hasAll = (text: string) => words.every((w) => text.includes(` ${w}`));
  const ranked = questions.flatMap((q) => {
    if (hasAll(normalise(q.id))) return [{ q, rank: 0 }];
    const asked = normalise(`${q.id} ${q.question}`);
    if (hasAll(asked)) return [{ q, rank: 1 }];
    const rest = normalise(
      [
        q.why,
        q.yesLooksLike,
        q.remediation,
        ...q.refs.map((r) => `${frameworkName(r.framework)} ${r.ref}`),
        ...q.e8.map((t) => `E8 Essential Eight ${t.strategy} ML${t.level}`),
      ].join(" "),
    );
    return hasAll(asked + rest) ? [{ q, rank: 2 }] : [];
  });
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.q);
}
