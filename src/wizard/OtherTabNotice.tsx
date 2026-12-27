import { useSyncExternalStore } from "react";
import { otherTabSnapshot, subscribeProtection } from "./persistence";
import { hasWork, keepThisTab, useStore } from "./store";
import { Button } from "./ui";
import { THIS } from "./where";

/** For a prompt about removing the assessment: the version another tab saved goes with it. */
export const alsoRemovesOtherTab = () => {
  const other = otherTabSnapshot();
  return other === "changed" || other === "protected" ? " The version saved from another tab will be removed too, and Save file in this tab won't include it." : "";
};

/** Shown while this tab has stopped saving because another tab changed the saved progress. The user picks a version. */
export function OtherTabNotice({ onKept }: { onKept: () => void }) {
  const other = useSyncExternalStore(subscribeProtection, otherTabSnapshot);
  const working = useStore((s) => hasWork(s.assessment));
  if (!other) return null;

  const stopped = "so this tab has stopped saving.";
  const [text, load] = working
    ? {
        changed: [`Another tab has saved changes, ${stopped} Choose which version to keep; the other will be lost. To keep both, use Save file here first.`, "Use the other tab\u2019s version"],
        protected: [`Another tab protected the saved assessment with a passphrase, ${stopped} You need that passphrase to open it. To keep what is in this tab, use Save file first.`, "Open protected version"],
        removed: [`Another tab removed the saved assessment, ${stopped} This tab\u2019s copy is no longer saved in ${THIS}.`, "Remove it here too"],
      }[other]
    : {
        changed: ["Another tab has started an assessment. Anything you start in this tab won\u2019t be saved.", "Switch to that assessment"],
        protected: [`Another tab protected the saved assessment with a passphrase, ${stopped} You need that passphrase to open it.`, "Open protected version"],
        removed: ["Another tab removed the saved assessment. Reload this tab to start a new one.", "Reload this tab"],
      }[other];
  return (
    <div role="alert" className="border-t border-warn/20 bg-warn-soft py-2 text-sm text-warn">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 sm:px-6">
        <p className="min-w-0 flex-1 basis-72">{text}</p>
        <div className="flex flex-wrap gap-2">
          {/* Reloading reads the saved version through every check a fresh start makes. The browser asks first if this tab has edits. */}
          <Button variant="secondary" onClick={() => location.reload()}>
            {load}
          </Button>
          {working && other !== "protected" && (
            <Button
              variant="secondary"
              onClick={async () => {
                if (!(await keepThisTab())) return;
                onKept();
                document.getElementById("step-heading")?.focus({ preventScroll: true });
              }}
            >
              {other === "removed" ? `Keep it in ${THIS}` : "Keep this tab\u2019s version"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
