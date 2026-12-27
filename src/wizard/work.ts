import type { Assessment } from "../format/schema";

/** Everything the user recorded: moving between steps, and the time that stamps, isn't work that could be lost. */
const workIn = (a: Assessment) => {
  const { progress, updatedAt, ...work } = a;
  void progress;
  void updatedAt;
  return JSON.stringify(sortKeys(work));
};

/** The same value with every object's keys in order: clearing a field and typing it again moves it to the end. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sortKeys(v)]));
}

/** Whether two assessments hold the same work, wherever each was left. */
export const sameWork = (a: Assessment, b: Assessment) => a === b || workIn(a) === workIn(b);
