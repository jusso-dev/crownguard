import { z } from "zod";
import { isIsoDate } from "./vocab";
import { APP_VERSION, assessmentSchema, formatIssues, type Assessment } from "./schema";

/** Different teams assessed around the same time, or the same SOC assessed again. */
export type SocGroupView = "teams" | "time";
export type SocScores = NonNullable<Assessment["soc"]>;

export const socGroupLimits = { entries: 24, org: 200, label: 120, context: 4000, about: 4000 } as const;
const L = socGroupLimits;

/** The field that marks a saved report set, so it's never mistaken for an assessment. */
const MARKER = "crownguardSocReport";

/**
 * A set of SOC assessments being put into one report, as saved to a file. Each entry holds only the SOC scores: crown
 * jewels and other answers in the file it came from are never copied into something made to be shared.
 */
const socGroupSchema = z.object({
  [MARKER]: z.literal(1),
  org: z.string().max(L.org),
  branding: assessmentSchema.shape.branding,
  view: z.enum(["teams", "time"]),
  about: z.string().max(L.about),
  entries: z
    .array(
      z.object({
        label: z.string().max(L.label),
        date: z.string().refine(isIsoDate, "not a real date").optional(),
        context: z.string().max(L.context),
        soc: assessmentSchema.shape.soc.unwrap(),
        /** Print the free-text notes from its workbook. Off unless the author has read them and said so. */
        includeNotes: z.boolean().optional(),
      }),
    )
    .max(L.entries),
});

/** What the user gathered: assessments with SOC scores, and the words that explain them. */
export type SocGroupInput = Omit<z.infer<typeof socGroupSchema>, typeof MARKER>;
export type SocGroupItem = SocGroupInput["entries"][number];

export const isSocGroupFile = (raw: unknown): boolean => typeof raw === "object" && raw !== null && MARKER in raw;

export const toSocGroupFile = (input: SocGroupInput, now = new Date()): string =>
  JSON.stringify({ [MARKER]: 1, ...input, savedBy: { app: "crownguard", appVersion: APP_VERSION, savedAt: now.toISOString() } }, null, 2);

/** Read a saved set. Throws with what's wrong, in words for the user. */
export function parseSocGroupFile(raw: unknown): SocGroupInput {
  if (isSocGroupFile(raw) && (raw as Record<string, unknown>)[MARKER] !== 1) throw new Error("it was saved by a newer version of crownguard");
  const parsed = socGroupSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`it's damaged or incomplete (${formatIssues(parsed.error.issues, 2).join("; ")})`);
  const { [MARKER]: _marker, ...input } = parsed.data;
  void _marker;
  return input;
}
