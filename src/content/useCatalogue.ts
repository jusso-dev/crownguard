import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  catalogue,
  ensurePlatforms,
  ensureReportContent,
  platformsContentLoaded,
  reportContentLoaded,
} from "./catalogue";

let tick = 0;
const listeners = new Set<() => void>();

function bump() {
  tick += 1;
  for (const l of listeners) l();
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

const getTick = () => tick;

/** True once every known platform's questions/assets are in the catalogue. */
export function useEnsurePlatforms(ids: readonly string[]): boolean {
  useSyncExternalStore(subscribe, getTick, getTick);
  const key = useMemo(
    () => [...new Set(ids)].filter((id) => catalogue.platforms.has(id)).sort().join(","),
    [ids],
  );
  const needed = useMemo(() => (key ? key.split(",") : []), [key]);
  const ready = platformsContentLoaded(needed);

  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    void ensurePlatforms(needed)
      .then(() => {
        if (!cancelled) bump();
      })
      .catch((err: unknown) => {
        console.error("Failed to load platform content:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, needed]);

  return ready;
}

/** True once full frameworks (ISM etc.) are merged for report / baseline annotation. */
export function useEnsureReportContent(): boolean {
  useSyncExternalStore(subscribe, getTick, getTick);
  const ready = reportContentLoaded();

  useEffect(() => {
    if (ready) return;
    let cancelled = false;
    void ensureReportContent()
      .then(() => {
        if (!cancelled) bump();
      })
      .catch((err: unknown) => {
        console.error("Failed to load report content:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [ready]);

  return ready;
}
