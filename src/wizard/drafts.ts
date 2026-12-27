import { useEffect } from "react";
import { confirmAction } from "./confirmAction";

/** Forms on screen with changes not yet saved to the assessment: what each is about, by id. */
const drafts = new Map<string, string>();

export const hasDrafts = () => drafts.size > 0;

/** Count a form as holding unsaved changes for as long as it's on screen and `changed`. */
export function useDraft(id: string, name: string, changed: boolean) {
  useEffect(() => {
    if (!changed) return;
    drafts.set(id, name);
    return () => {
      drafts.delete(id);
    };
  }, [id, name, changed]);
}

/** Ask before closing one form, or every form when no id is given. True when nothing would be lost, or the user agrees. */
export async function mayDiscardDraft(id?: string): Promise<boolean> {
  const names = id === undefined ? [...drafts.values()] : drafts.has(id) ? [drafts.get(id)!] : [];
  if (names.length === 0) return true;
  const what = names.length === 1 ? `“${names[0]}”` : `${names.length} crown jewels`;
  return confirmAction(`Discard your changes to ${what}? They haven't been saved. Choose Cancel, then Save crown jewel, to keep them.`);
}
