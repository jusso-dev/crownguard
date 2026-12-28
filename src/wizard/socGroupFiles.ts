import { catalogue } from "../content/catalogue";
import { decryptJson, isEncryptedEnvelope, type EncryptedEnvelope } from "../format/crypto";
import { emptyAssessment } from "../format/empty";
import { parseAssessment } from "../format/parse";
import type { Assessment } from "../format/schema";
import { isSocGroupFile, parseSocGroupFile, type SocGroupInput, type SocGroupItem } from "../format/socGroup";
import { assertAssessmentBytes, stripBom } from "../imports/limits";
import { fileLabel, socEntryOf } from "../imports/socEntry";

export type SocSource =
  /** `from` is the assessment it came from, for its organisation and branding. `warning` is worth checking before relying on it. */
  | { kind: "entry"; entry: SocGroupItem; from: Assessment; warning?: string }
  | { kind: "set"; input: SocGroupInput }
  | { kind: "locked"; name: string; envelope: EncryptedEnvelope };

function fromJson(raw: unknown, name: string): SocSource {
  if (isEncryptedEnvelope(raw)) return { kind: "locked", name, envelope: raw };
  if (isSocGroupFile(raw)) return { kind: "set", input: parseSocGroupFile(raw) };
  const parsed = parseAssessment(raw);
  if (parsed.kind === "error" || !parsed.assessment) throw new Error("it isn't a crownguard assessment or a SOC-CMM workbook");
  const entry = socEntryOf(parsed.assessment, fileLabel(name));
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
      entry: socEntryOf({ ...from, org: { ...from.org, name: "" } }, fileLabel(file.name))!,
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
