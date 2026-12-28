import { lazy, Suspense, useState } from "react";
import type { Assessment } from "../format/schema";
import { useStore } from "./store";

const ComparePanel = lazy(() => import("./ComparePanel"));

/**
 * Optional on-screen comparison against an earlier `.crownguard.json` file. Keeps the diff engine and comparison UI
 * out of the initial entry bundle until the user opens the section.
 */
export function CompareCard({
  current,
  onJumpToControl,
}: {
  current: Assessment;
  onJumpToControl?: (platform: string, domain: string, questionId: string) => void;
}) {
  // Back from a control: open where the comparison was left.
  const [opened, setOpened] = useState(() => useStore.getState().comparedWith !== undefined);
  const [startOpen] = useState(opened);

  return (
    <details
      className="mt-4 rounded-[var(--radius-card)] border border-rule bg-surface px-5 py-4 text-sm"
      data-testid="compare-baseline"
      open={startOpen || undefined}
      onToggle={(e) => {
        if (e.currentTarget.open && !opened) setOpened(true);
      }}
    >
      <summary className="cursor-pointer font-medium text-ink">Compare with an earlier assessment</summary>
      {opened && (
        <Suspense fallback={<p className="mt-3 text-xs text-muted">Loading comparison tools…</p>}>
          <ComparePanel current={current} onJumpToControl={onJumpToControl} />
        </Suspense>
      )}
    </details>
  );
}
