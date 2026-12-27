import { allQuestionIds } from "../content/catalogue";
import type { Assessment } from "../format/schema";
import { decryptJson, isEncryptedEnvelope } from "../format/crypto";
import { parseAssessment } from "../format/parse";
import { backupIsEncrypted, dropProgress, markStored, readProgress, STORAGE_KEY } from "./persistence";
import { getLockedEnvelope, setLockedEnvelope, setSessionPassphrase } from "./sessionSecrets";
import { useStore } from "./store";
import { HERE } from "./where";

type UnlockResult = { ok: true; assessment: Assessment } | { ok: false; error: string };

/**
 * Decrypt locked (or on-disk encrypted) progress with the passphrase, load it into the store, and keep the
 * passphrase in memory for this visit so further writes stay encrypted.
 */
export async function unlockProgress(passphrase: string): Promise<UnlockResult> {
  const raw = getLockedEnvelope() ?? readProgress(STORAGE_KEY);
  if (!raw) return { ok: false, error: `No encrypted progress found ${HERE}.` };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: `Encrypted progress ${HERE} is damaged.` };
  }
  if (!isEncryptedEnvelope(parsed)) return { ok: false, error: `Progress ${HERE} is not encrypted.` };

  let stored: unknown;
  try {
    stored = await decryptJson(parsed, passphrase);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  // Another tab saved while this was being decrypted: unlock that copy instead of putting the older one back.
  const now = readProgress(STORAGE_KEY);
  if (now !== null && now !== raw && backupIsEncrypted(now)) {
    setLockedEnvelope(now);
    return unlockProgress(passphrase);
  }

  const state = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as { state?: unknown }).state : undefined;
  const assessment = state && typeof state === "object" && !Array.isArray(state) ? (state as { assessment?: Assessment }).assessment : undefined;
  if (!assessment) return { ok: false, error: "Encrypted progress had no assessment." };

  const result = parseAssessment(assessment, { questionIds: allQuestionIds });
  if (result.kind === "error") {
    return { ok: false, error: `Encrypted progress couldn't be read (${result.issues[0] ?? result.message}).` };
  }
  if (result.kind === "newer" || !result.assessment) {
    return { ok: false, error: "Encrypted progress was saved by a newer crownguard and can't be unlocked here. Reload to update, then try again." };
  }

  if (now === raw) markStored(result.assessment);
  setSessionPassphrase(passphrase);
  setLockedEnvelope(null);
  useStore.getState().load(result.assessment);
  return { ok: true, assessment: useStore.getState().assessment };
}

/** Drop the assessment kept here, encrypted or not, with its passphrase, and start blank. */
export function forgetProgress() {
  setSessionPassphrase(null);
  setLockedEnvelope(null);
  // Reset first: resetting saves the blank assessment, and dropping afterwards leaves nothing behind.
  useStore.getState().reset();
  dropProgress(STORAGE_KEY);
}
