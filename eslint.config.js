import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import layerBoundaries from "./scripts/eslint/layer-boundaries.js";

export default tseslint.config(
  { ignores: ["dist", "dist-desktop", "src-tauri", "tui", "playwright-report", "test-results", "public/trusted-types.js"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"],
    plugins: { local: { rules: { "layer-boundaries": layerBoundaries } } },
    rules: { "local/layer-boundaries": "error" },
  },
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // On desktop Tauri's dialog plugin makes these async, so `if (confirm(...))` would always go ahead.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/platform/web.ts", "src/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-globals": ["error", ...["confirm", "alert", "prompt"].map((name) => ({ name, message: "Use confirmAction, which waits for the answer on desktop too." }))],
      "no-restricted-properties": [
        "error",
        ...["confirm", "alert", "prompt"].map((property) => ({ object: "window", property, message: "Use confirmAction, which waits for the answer on desktop too." })),
        { object: "platform", property: "confirm", message: "Use confirmAction, which also checks the same assessment is still open." },
      ],
    },
  },
  { files: ["src/wizard/confirmAction.ts"], rules: { "no-restricted-properties": "off" } },
);
