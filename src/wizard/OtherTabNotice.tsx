import { useSyncExternalStore } from "react";
import { otherTabSnapshot, subscribeProtection } from "./persistence";
import { hasWork, keepThisTab, useStore } from "./store";
import { Button } from "./ui";
import { THIS } from "./where";

/** For a prompt about removing the assessment: the version another tab saved goes with it. */
export const alsoRemovesOtherTab = () => {
  const other = otherTabSnapshot();
  return other === "changed" || other === "protected" ? " The version saved from another tab will be removed too." : "";
};

/** Shown while this tab has stopped saving because another tab changed the saved progress. The user picks a version. */
export function OtherTabNotice({ onKept }: { onKept: () => void }) {
  const other = useSyncExternalStore(subscribeProtection, otherTabSnapshot);
  const working = useStore((s) => hasWork(s.assessment));
  if (!other) return null;

  const [text, load] =
    other === "removed"
      ? [`Another tab removed this assessment from ${THIS}. This tab still has it, but has stopped saving it.`, "Close it here too"]
      : other === "protected"
        ? ["Another tab protected the saved assessment with a passphrase, so this tab has stopped saving. Open the protected version to carry on.", "Open protected version"]
        : working
          ? ["Another tab has saved changes, so this tab has stopped saving. Choose which version to keep.", "Use the other tab\u2019s version"]
          : ["Another tab has saved an assessment. Anything you start in this tab won't be saved.", "Open that assessment"];
  return (
    <div role="alert" className="border-t border-warn/20 bg-warn-soft px-4 py-2 text-sm text-warn sm:px-6">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2">
        <p className="min-w-0 flex-1 basis-72">{text}</p>
        <div className="flex flex-wrap gap-2">
          {/* Reloading reads the saved version through every check a fresh start makes. The browser asks first if this tab has edits. */}
          <Button variant="secondary" onClick={() => location.reload()}>
            {load}
          </Button>
          {working && other !== "protected" && (
            <Button
              variant="secondary"
              onClick={() => {
                keepThisTab();
                onKept();
                document.getElementById("step-heading")?.focus({ preventScroll: true });
              }}
            >
              {other === "removed" ? "Keep it" : "Keep this tab\u2019s version"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
