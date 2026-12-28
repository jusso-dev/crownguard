import { catalogue } from "../content/catalogue";
import { decryptJson, isEncryptedEnvelope, type EncryptedEnvelope } from "../format/crypto";
import { emptyAssessment } from "../format/empty";
import { parseAssessment } from "../format/parse";
import type { Assessment } from "../format/schema";
import { isSocGroupFile, parseSocGroupFile, socGroupLimits, type SocGroupInput, type SocGroupItem } from "../format/socGroup";
import { isIsoDate, localDay } from "../format/vocab";
import { assertAssessmentBytes, stripBom } from "../imports/limits";

export type SocSource =
  /** `from` is the assessment it came from, for its organisation and branding. `warning` is worth checking before relying on it. */
  | { kind: "entry"; entry: SocGroupItem; from: Assessment; warning?: string }
  | { kind: "set"; input: SocGroupInput }
  | { kind: "locked"; name: string; envelope: EncryptedEnvelope };

const baseName = (file: string) => file.replace(/(\.crownguard)?\.(json|xlsx)$/i, "").replace(/[-_]+/g, " ").trim();

/** The SOC part of an assessment, ready to add to a set. Undefined when it has no SOC answers. */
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

function fromJson(raw: unknown, name: string): SocSource {
  if (isEncryptedEnvelope(raw)) return { kind: "locked", name, envelope: raw };
  if (isSocGroupFile(raw)) return { kind: "set", input: parseSocGroupFile(raw) };
  const parsed = parseAssessment(raw);
  if (parsed.kind === "error" || !parsed.assessment) throw new Error("it isn't a crownguard assessment or a SOC-CMM workbook");
  const entry = socEntryOf(parsed.assessment, baseName(name));
  if (!entry) throw new Error("it has no SOC maturity answers");
  return { kind: "entry", entry, from: parsed.assessment };
}

/** Read one chosen file. Throws with the reason, to follow "Couldn't add <file>: ". */
export async function readSocSource(file: File): Promise<SocSource> {
  if (/\.xlsx$/i.test(file.name)) {
    const [{ assertXlsxBytes, importSocCmmWorkbook }, { applySocWorkbook }] = await Promise.all([import("../imports/socCmm"), import("../imports/applySoc")]);
    assertXlsxBytes(file.size);
    const imported = await importSocCmmWorkbook(new Uint8Array(await file.arrayBuffer()), file.name, catalogue.soc);
    const from = applySocWorkbook(emptyAssessment(), imported);
    return {
      kind: "entry",
      entry: socEntryOf({ ...from, org: { ...from.org, name: "" } }, baseName(file.name))!,
      from,
      ...(imported.allZero && { warning: `Every score in ${file.name} reads 0. If it was filled in or saved outside Excel, open it in Excel, save it, then remove it here and add it again.` }),
    };
  }
  assertAssessmentBytes(file.size);
  let raw: unknown;
  try {
    raw = JSON.parse(stripBom(await file.text()));
  } catch {
    throw new Error("it isn't a crownguard assessment or a SOC-CMM workbook");
  }
  return fromJson(raw, file.name);
}

/** Read an encrypted file once the user has given its passphrase. */
export const unlockSocSource = async ({ envelope, name }: Extract<SocSource, { kind: "locked" }>, passphrase: string) => fromJson(await decryptJson(envelope, passphrase), name);
