import "./zodConfig";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "./index.css";
import { App } from "./App";
import { ErrorBoundary } from "./wizard/ErrorBoundary";
import { isDesktop, platformReady } from "./platform";
import { watchOtherTabs } from "./wizard/persistence";
import { useStore } from "./wizard/store";

/**
 * React sets some DOM properties via innerHTML (style/script hoistables). With
 * `require-trusted-types-for 'script'`, those assignments need a Trusted Types policy.
 * A `default` policy lets the browser pass strings through that sink; we don't mint HTML from untrusted input ourselves.
 */
type TrustedTypePolicyFactory = {
  defaultPolicy: unknown;
  createPolicy: (
    name: string,
    rules: { createHTML?: (s: string) => string; createScript?: (s: string) => string; createScriptURL?: (s: string) => string },
  ) => unknown;
};
const tt = (window as unknown as { trustedTypes?: TrustedTypePolicyFactory }).trustedTypes;
if (tt && !tt.defaultPolicy) {
  tt.createPolicy("default", {
    createHTML: (s: string) => s,
    createScript: (s: string) => s,
    createScriptURL: (s: string) => s,
  });
}

const render = () =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );

if (isDesktop) {
  // Desktop: load progress from SQLite before the first render (see src/platform/).
  platformReady
    .then(() => useStore.persist.rehydrate())
    .then(render, (e: unknown) => {
      // No React yet: say what went wrong in plain text rather than leave an empty window.
      console.error("crownguard: desktop start-up failed", e);
      const p = document.createElement("p");
      p.setAttribute("role", "alert");
      p.style.cssText = "max-width:40rem;margin:4rem auto;padding:0 1rem;font:16px/1.5 system-ui,sans-serif";
      p.textContent = `crownguard couldn't start: ${e instanceof Error ? e.message : String(e)}`;
      document.getElementById("root")!.replaceChildren(p);
    });
} else {
  // Here rather than in App, so the crash screen hears of other tabs too.
  watchOtherTabs();
  render();
}
