import { platform } from "../platform";
import { useStore } from "./store";

/**
 * Ask before something that can't be undone. True only if the user agrees and the assessment they were asked about is
 * still the open one: on macOS a double-clicked file opens in the running app, even while a prompt is waiting.
 */
export async function confirmAction(message: string): Promise<boolean> {
  const { session } = useStore.getState();
  return (await platform.confirm(message)) && useStore.getState().session === session;
}
