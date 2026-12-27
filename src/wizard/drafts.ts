import { useEffect } from "react";
import { confirmAction } from "./confirmAction";

/**
 * Forms on screen with changes not yet saved to the assessment: what each is about, by the place on
 * screen that holds it. Not by record id, which an opened file can repeat.
 */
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

const describe = (names: string[]) => (names.length === 1 ? `“${names[0]}”` : `${names.length} crown jewels`);

/** What a file saved now would leave out, if anything. */
export const draftsLeftOut = () => (hasDrafts() ? describe([...drafts.values()]) : undefined);

/** For a prompt that suggests Save file: what the file would leave out. */
export const draftNote = () => {
  const leftOut = draftsLeftOut();
  return leftOut ? ` Save file leaves out your changes to ${leftOut} until you press Save crown jewel.` : "";
};

/** Ask before closing one form, or every form when no id is given. True when nothing would be lost, or the user agrees. */
export async function mayDiscardDraft(id?: string): Promise<boolean> {
  const names = [...drafts].filter(([at]) => id === undefined || at === id).map(([, name]) => name);
  if (names.length === 0) return true;
  return confirmAction(`Discard your changes to ${describe(names)}? They haven't been saved. Choose Cancel, then Save crown jewel, to keep them.`);
}
