import { rejectScanBeforeRead } from "./import-files";
/**
 * The desktop build (`vite build --mode desktop`) under the desktop webview's rules: the CSP from tauri.conf.json
 * (connect-src limited to the IPC bridge), a frozen Object.prototype (`freezePrototype: true`) and no global Tauri
 * object. The Rust side is replaced by an in-memory stand-in for SQLite, the native dialogs and the file system, so
 * these journeys check frontend wiring, not Tauri ACL enforcement or native runtime behaviour. Native checks
 * remain a separate manual checklist in docs/desktop/offline-test.md.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { decrypt } from "../src/format/crypto";
import { expectReport, pdfText, runJourney } from "./journey";

interface Desktop {
  beforeAutosave?: (cmd: string, key: string, value?: string) => Promise<void>;
  cancelSave?: boolean;
  cancelAsk?: boolean;
  /** Holds the next native prompt open until it settles. */
  holdAsk?: Promise<void>;
  failSave?: boolean;
  updateAvailableInBuild?: boolean;
  failUpdateToggle?: boolean;
  /** The autosave table, key → value, as the Rust side would hold it. */
  db: Map<string, string>;
  /** Files written through the fs plugin, by path. */
  files: Map<string, Uint8Array>;
  /** What the next open dialog returns. */
  openPaths: string[];
  /** Every command that crossed the IPC bridge, with its arguments. */
  calls: { cmd: string; args: unknown }[];
  opened: string[];
  asked: string[];
  unknown: string[];
  /** Requests that left the app's origin, and CSP violations reported by the page. */
  external: string[];
}

const text = (b: Uint8Array | undefined) => new TextDecoder().decode(b);

/** Load the desktop build with a stand-in for the Tauri runtime. The state survives reloads, like SQLite does. */
async function desktop(page: Page, baseURL: string, state?: Desktop): Promise<Desktop> {
  const d: Desktop = state ?? { db: new Map(), files: new Map(), openPaths: [], calls: [], opened: [], asked: [], unknown: [], external: [] };
  const origin = new URL(baseURL).origin;
  page.on("request", (r) => {
    const url = r.url();
    if (!url.startsWith("data:") && !url.startsWith("blob:") && new URL(url).origin !== origin) d.external.push(url);
  });
  page.on("pageerror", (e) => d.unknown.push(`pageerror: ${e.message}`));
  await page.exposeFunction("__cgIpc", async (cmd: string, args: Record<string, unknown> | number[] | null, headers: Record<string, string> | null) => {
    d.calls.push({ cmd, args });
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "autosave_load":
        return Object.fromEntries(d.db);
      case "autosave_set":
        await d.beforeAutosave?.(cmd, a.key as string, a.value as string);
        d.db.set(a.key as string, a.value as string);
        return null;
      case "autosave_remove":
        await d.beforeAutosave?.(cmd, a.key as string);
        d.db.delete(a.key as string);
        return null;
      case "recent_record":
        return null;
      case "settings_set_update_check":
        if (d.failUpdateToggle) throw new Error("settings database locked");
        return null;
      case "recent_list":
        return [];
      case "launch_file_take":
        return null;
      case "settings_get":
        return { updateCheck: false, updateAvailableInBuild: Boolean(d.updateAvailableInBuild) };
      case "plugin:event|listen":
        return 1;
      case "plugin:event|unlisten":
        return null;
      case "plugin:dialog|save":
        if (d.cancelSave) return null;
        return `/home/tester/Documents/${(a.options as { defaultPath: string }).defaultPath}`;
      case "plugin:dialog|open":
        return d.openPaths.shift() ?? null;
      case "plugin:dialog|message": {
        // Return the selected native button label, including cancellation when requested.
        d.asked.push(String(a.message));
        // Only the next prompt is held: one that opens meanwhile is answered as usual.
        const held = d.holdAsk;
        d.holdAsk = undefined;
        await held;
        const buttons = a.buttons as { OkCancelCustom?: string[]; OkCustom?: string } | string | undefined;
        if (typeof buttons === "object") return buttons.OkCancelCustom?.[d.cancelAsk ? 1 : 0] ?? buttons.OkCustom;
        if (buttons === "OkCancel" && d.cancelAsk) return "Cancel";
        return buttons === "YesNo" ? "Yes" : "Ok";
      }
      case "plugin:fs|write_text_file":
      case "plugin:fs|write_file":
        if (d.failSave) throw new Error("read-only file system");
        d.files.set(decodeURIComponent(headers!.path), Uint8Array.from(args as number[]));
        return null;
      case "plugin:fs|read_text_file": {
        const f = d.files.get(a.path as string);
        if (!f) throw new Error(`no such file: ${a.path}`);
        return Array.from(f);
      }
      case "plugin:opener|open_url":
        d.opened.push(a.url as string);
        return null;
      default:
        d.unknown.push(cmd);
        throw new Error(`unexpected command ${cmd}`);
    }
  });
  await page.addInitScript(() => {
    // What Tauri's freezePrototype does before any app script runs.
    Object.freeze(Object.prototype);
    const w = window as unknown as Record<string, unknown> & { __cgIpc: (...a: unknown[]) => Promise<unknown> };
    let next = 1;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
      transformCallback: () => next++,
      unregisterCallback: () => {},
      convertFileSrc: (p: string) => p,
      invoke: (cmd: string, args: unknown, options?: { headers?: Record<string, string> }) =>
        w.__cgIpc(cmd, args instanceof Uint8Array ? Array.from(args) : (args ?? null), options?.headers ?? null),
    };
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    // The dialog plugin replaces these when it loads. Both are async, so code that expects an answer at once breaks.
    const ask = (message: unknown, buttons?: string) => w.__cgIpc("plugin:dialog|message", { message: String(message), buttons }, null);
    window.alert = (message) => void ask(message);
    window.confirm = (async (message: unknown) => (await ask(message, "OkCancel")) === "Ok") as unknown as typeof window.confirm;
    (w as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (w as unknown as { __csp: string[] }).__csp.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}:${e.columnNumber}`));
  });
  return d;
}

/** Generate the PDF through the native save dialog and return what was written. */
const savePdf = (d: Desktop) => async (page: Page) => {
  const before = d.files.size;
  await page.getByRole("button", { name: "Generate PDF report" }).click();
  await expect.poll(() => d.files.size, { timeout: 60_000 }).toBe(before + 1);
  const [path, bytes] = [...d.files].at(-1)!;
  expect(path).toMatch(/riverbend-health-crown-jewel-risk-\d{4}-\d{2}-\d{2}-\d{4}\.pdf$/);
  return bytes;
};

/**
 * CSP violations the page reported. One is expected and harmless: yoga's Emscripten loader first tries to fetch its
 * inlined WebAssembly from a data: URL, which connect-src refuses, and then decodes the same bytes itself.
 */
const cspViolations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __csp: string[] }).__csp.filter((v) => !/^connect-src data .*\/assets\/browserPdf-/.test(v)));
const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

for (const platform of ["Microsoft 365", "Google Workspace", "Amazon Web Services"]) {
  test(`${platform}: a full assessment and PDF, offline, with no outbound connections`, async ({ page, baseURL }) => {
    const d = await desktop(page, baseURL!);
    const pages = await runJourney(page, platform, { jewelCount: 2, generatePdf: savePdf(d) });
    expectReport(pages);
    expect(d.external).toEqual([]);
    expect(d.unknown).toEqual([]);
    expect(await cspViolations(page)).toEqual([]);
    // Autosave went to the SQLite store, not to browser storage.
    expect(JSON.parse(d.db.get("crownguard:v1")!).state.assessment.org.name).toBe("Riverbend Health");
    expect(await page.evaluate(() => localStorage.getItem("crownguard:v1"))).toBeNull();
  });
}

test("scan imports and XLSX/CSV exports work offline, including cancelled output", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Example Co");
  await next(page);
  for (const p of ["Microsoft 365", "Google Workspace", "Amazon Web Services"]) await page.getByRole("checkbox", { name: new RegExp(p) }).check();
  await next(page);
  for (const name of ["Microsoft Entra ID tenant", "Gmail mailboxes", "AWS data stores"]) {
    await page.getByRole("button", { name: new RegExp(`^Add crown jewel: ${name}`) }).click();
    await page.getByRole("button", { name: "Save crown jewel" }).click();
  }
  await next(page);
  const beforeImport = d.db.get("crownguard:v1");
  await rejectScanBeforeRead(page);
  expect(d.db.get("crownguard:v1")).toBe(beforeImport);
  for (const fixture of ["m365-secure-scan.json", "prowler-aws.csv", "ScubaResults.json"]) {
    await page.getByTestId("scan-input").setInputFiles(`e2e/fixtures/${fixture}`);
    const preview = page.getByTestId("scan-preview");
    await preview.getByRole("button", { name: /^Apply \d+ answers?$/ }).click();
    await expect(page.getByText(/Imported \d+ answers? from the scan of/).last()).toBeVisible();
  }
  const imports = JSON.parse(d.db.get("crownguard:v1")!).state.assessment.imports as { source: string }[];
  expect(imports.map((i) => i.source)).toHaveLength(3);

  await next(page);
  await next(page);
  await expect(page.getByRole("heading", { name: "Which AI tools and agents do you use?" })).toBeVisible();
  await page.getByRole("button", { name: "Load example entries" }).click();
  await page.getByRole("button", { name: "Download XLSX" }).click();
  await expect.poll(() => [...d.files.keys()].find((k) => k.endsWith(".xlsx"))).toBeTruthy();
  const xlsx = d.files.get([...d.files.keys()].find((k) => k.endsWith(".xlsx"))!)!;
  expect(text(xlsx.slice(0, 2))).toBe("PK");
  const beforeFiles = [...d.files.entries()];
  const beforeWrites = d.calls.filter((c) => c.cmd === "plugin:fs|write_file").length;
  const beforeDialogs = d.calls.filter((c) => c.cmd === "plugin:dialog|save").length;
  d.cancelSave = true;
  await page.getByRole("button", { name: "Download CSV" }).click();
  await expect.poll(() => d.calls.filter((c) => c.cmd === "plugin:dialog|save").length).toBe(beforeDialogs + 1);
  expect(d.calls.filter((c) => c.cmd === "plugin:fs|write_file")).toHaveLength(beforeWrites);
  expect([...d.files.entries()]).toEqual(beforeFiles);
  d.cancelSave = false;
  await page.getByRole("button", { name: "Download CSV" }).click();
  await expect.poll(() => [...d.files.keys()].find((k) => k.endsWith(".csv"))).toBeTruthy();
  const csvPath = [...d.files.keys()].find((k) => k.endsWith(".csv"))!;
  expect(csvPath).toMatch(/^\/home\/tester\/Documents\/.*\.csv$/);
  expect(text(d.files.get(csvPath))).toContain("Microsoft 365 Copilot");
  expect(d.calls.filter((c) => c.cmd === "plugin:fs|write_file")).toHaveLength(beforeWrites + 1);
  expect(d.calls.filter((c) => c.cmd === "plugin:dialog|save").at(-1)?.args).toMatchObject({
    options: { filters: [{ name: "CSV file", extensions: ["csv"] }] },
  });
  expect(d.external).toEqual([]);
  expect(d.unknown).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test("cancelling a confirmation stops the action, and only confirming goes ahead", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  const next = () => page.getByRole("button", { name: /^Next:/ }).click();
  await next();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next();
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.locator("form").first().getByLabel("Name").fill("Payroll system");
  await page.getByRole("button", { name: "Save crown jewel" }).click();

  const jewel = page.getByRole("button", { name: "Edit Payroll system" });
  const removeJewel = page.getByRole("button", { name: "Remove Payroll system" });
  const removeAll = page.getByRole("button", { name: /^Remove from this/ });

  d.cancelAsk = true;
  await removeJewel.click();
  await expect.poll(() => d.asked.length).toBe(1);
  await removeAll.click();
  await expect.poll(() => d.asked.length).toBe(2);
  expect(d.asked[0]).toContain("Payroll system");
  expect(d.asked[1]).toMatch(/^Remove this assessment from/);
  await expect(jewel).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Identify your crown jewels" })).toBeVisible();
  await expect.poll(() => [...d.db.values()].join("")).toContain("Payroll system");

  d.cancelAsk = false;
  await removeJewel.click();
  await expect(jewel).toHaveCount(0);
  await removeAll.click();
  await expect(page.getByRole("button", { name: "Full crown-jewel assessment" })).toBeVisible();
  await expect.poll(() => [...d.db.values()].join("")).not.toContain("Riverbend Health");
});

test("a yes given for one assessment never removes another opened while the prompt waited", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  const path = "/home/tester/Documents/other.crownguard.json";
  const other = JSON.parse(await readFile("e2e/fixtures/schema5.crownguard.json", "utf8")) as { org: { name: string } };
  other.org.name = "Wattle Creek Council";
  d.files.set(path, new TextEncoder().encode(JSON.stringify(other)));
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");

  let release = () => {};
  d.holdAsk = new Promise((resolve) => (release = resolve));
  await page.getByRole("button", { name: /^Remove from this/ }).click();
  await expect.poll(() => d.asked.length).toBe(1);

  d.openPaths.push(path);
  await page.getByRole("button", { name: "Open file" }).click();
  await expect(page).toHaveTitle(/Wattle Creek Council/);
  // Opening it asked too, as the first assessment was never saved to a file.
  expect(d.asked[1]).toMatch(/^Open Wattle Creek Council\? It will replace Riverbend Health on this device, which/);
  release();
  await expect.poll(() => [...d.db.values()].join("")).toContain("Wattle Creek Council");
  // Give a wrongly accepted answer time to clear it.
  await page.waitForTimeout(500);
  await expect(page).toHaveTitle(/Wattle Creek Council/);
  expect([...d.db.values()].join("")).toContain("Wattle Creek Council");
});

test("closing and reopening restores the assessment, step and section from SQLite", async ({ page, context, baseURL }) => {
  const d = await desktop(page, baseURL!);
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Resume Health");
  await next(page);
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  const second = page.getByRole("button", { name: /\d+\/\d+$/ }).nth(1);
  const section = (await second.textContent())!.replace(/\d+\/\d+$/, "").trim();
  await second.click();
  await page.locator("article[data-question]").first().getByRole("radio", { name: "No", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved on this device" })).toBeVisible();
  await expect.poll(() => JSON.parse(d.db.get("crownguard:v1") ?? "{}").state?.assessment?.progress?.section).toBeTruthy();
  await page.close();

  // A new window over the same database: nothing carried over in browser storage.
  const again = await context.newPage();
  await desktop(again, baseURL!, d);
  await again.goto("./");
  expect(await again.evaluate(() => localStorage.length)).toBe(0);
  await expect(again.getByText("Welcome back")).toBeVisible();
  await again.getByRole("button", { name: "Continue where you left off" }).click();
  await expect(again.getByRole("heading", { name: section, level: 2 })).toBeVisible();
  await expect(again.locator("article[data-question]").first().getByRole("radio", { name: "No", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(d.unknown).toEqual([]);
});

test("an encrypted assessment reaches SQLite and disk only as its envelope", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  await page.goto("./");
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.getByRole("textbox", { name: /^Passphrase/ }).fill("correct horse battery");
  await page.getByLabel("Confirm passphrase").fill("correct horse battery");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Secretive Holdings");
  await next(page);
  await expect.poll(() => d.db.get("crownguard:v1") ?? "").toContain("crownguardEncrypted");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => d.files.size).toBe(1);

  // Every value that crossed into "SQLite" or onto "disk" is ciphertext.
  const everything = JSON.stringify(d.calls) + [...d.files.values()].map(text).join("");
  expect(everything).not.toContain("Secretive Holdings");
  expect(JSON.parse(d.db.get("crownguard:v1")!)).toHaveProperty("crownguardEncrypted", 1);
  expect(JSON.parse(text([...d.files.values()][0]))).toHaveProperty("crownguardEncrypted", 1);
  expect(d.unknown).toEqual([]);
});

test("files round-trip between the web app and the desktop app, and Ctrl/⌘ S saves back to the opened file", async ({ page, browser, baseURL }) => {
  const d = await desktop(page, baseURL!);
  // A file saved by the web app opens on desktop through the native dialog.
  const webFile = await readFile("e2e/fixtures/schema3.crownguard.json");
  d.files.set("/home/tester/from-web.crownguard.json", new Uint8Array(webFile));
  d.openPaths.push("/home/tester/from-web.crownguard.json");
  await page.goto("./");
  await page.getByRole("button", { name: "Open file" }).click();
  const org = JSON.parse(webFile.toString()).org.name as string;
  await expect(page.getByText(`Opened ${org}. Picking up at`, { exact: false })).toBeVisible();

  // Save goes straight back to the same file: no save dialog.
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("status").filter({ hasText: "Saved to from-web.crownguard.json" })).toBeVisible();
  expect(d.calls.filter((c) => c.cmd === "plugin:dialog|save")).toHaveLength(0);
  const saved = d.files.get("/home/tester/from-web.crownguard.json")!;
  expect(JSON.parse(text(saved)).org.name).toBe(org);

  // The desktop file opens in the web app, and the web app saves exactly the same file (apart from when it was saved).
  const web = await browser.newPage({ baseURL: "http://localhost:4173" });
  await web.addInitScript(() => delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  await web.goto("./");
  await web.getByTestId("import-input").setInputFiles({ name: "from-desktop.crownguard.json", mimeType: "application/json", buffer: Buffer.from(saved) });
  await expect(web.getByText(`Opened ${org}. Picking up at`, { exact: false })).toBeVisible();
  const download = web.waitForEvent("download");
  await web.getByRole("button", { name: "Save file" }).click();
  const fromWeb = JSON.parse(await readFile(await (await download).path(), "utf8"));
  const fromDesktop = JSON.parse(text(saved));
  for (const f of [fromWeb, fromDesktop]) delete f.savedBy.savedAt;
  expect(fromDesktop).toEqual(fromWeb);
  await web.close();
  expect(d.unknown).toEqual([]);
});

test("the CSP blocks network requests from the webview, and external links open only after confirming", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  await page.goto("./");
  const result = await page.evaluate(() =>
    fetch("https://example.com").then(
      () => "allowed",
      (e: Error) => `blocked: ${e.message}`,
    ),
  );
  expect(result).toMatch(/^blocked/);
  expect(await cspViolations(page)).toContainEqual(expect.stringMatching(/^connect-src https:\/\/example\.com/));
  expect(d.external).toEqual([]);

  // A footer link: no navigation, a confirmation, then the system browser.
  await page.getByRole("link", { name: "GitHub issue" }).click();
  await expect.poll(() => d.opened).toEqual(["https://github.com/jusso-dev/crownguard/issues"]);
  expect(d.asked[0]).toContain("https://github.com/jusso-dev/crownguard/issues");
  d.cancelAsk = true;
  await page.getByRole("link", { name: "GitHub issue" }).click();
  await expect.poll(() => d.asked.length).toBe(2);
  expect(d.opened).toEqual(["https://github.com/jusso-dev/crownguard/issues"]);
  expect(new URL(page.url()).origin).toBe(new URL(baseURL!).origin);
  expect(d.unknown).toEqual([]);
});

test("the PDF is generated from bundled fonts only", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  const fonts: string[] = [];
  page.on("request", (r) => {
    if (/\.(ttf|woff2?)$/.test(r.url())) fonts.push(new URL(r.url()).origin);
  });
  await page.goto("./#/ai-register");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await next(page);
  await page.getByRole("button", { name: "Start an AI use-case register" }).click();
  await page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" }).click();
  await next(page);
  await next(page);
  await next(page);
  await page.getByRole("button", { name: "Generate PDF report" }).click();
  await expect.poll(() => [...d.files.keys()].find((k) => k.endsWith(".pdf")), { timeout: 60_000 }).toBeTruthy();
  const pdf = d.files.get([...d.files.keys()].find((k) => k.endsWith(".pdf"))!)!;
  expect((await pdfText(pdf))[0]).toContain("Riverbend Health");
  expect(new Set(fonts)).toEqual(new Set([new URL(baseURL!).origin]));
  expect(d.external).toEqual([]);
  expect(d.unknown).toEqual([]);
});


for (const fails of [false, true]) {
  test(`recovery protection waits for backup IPC acknowledgement (failure=${fails})`, async ({ page, baseURL }) => {
    const d = await desktop(page, baseURL!);
    const raw = " {private desktop raw\r\n秘密";
    d.db.set("crownguard:v1", raw);
    await page.goto("./");
    await expect(page.getByRole("button", { name: "Download the unreadable data" })).toBeVisible();
    let release!: () => void;
    let entered = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    d.beforeAutosave = async (cmd, key) => {
      if (cmd === "autosave_set" && key === "crownguard:v1:unreadable") {
        entered = true;
        await gate;
        if (fails) throw new Error("value too large");
      }
    };
    const before = d.calls.length;
    await page.getByRole("button", { name: "Protect with a passphrase" }).click();
    await page.locator("#start-pass").fill("desktop-passphrase");
    await page.locator("#start-confirm").fill("desktop-passphrase");
    await page.getByRole("button", { name: "Apply passphrase" }).click();
    await expect.poll(() => entered).toBe(true);
    await expect(page.getByText("Updating protection…", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Download the unreadable data" })).toBeDisabled();
    await expect(page.getByText(/^Protected with a passphrase/)).toHaveCount(0);
    expect(d.db.get("crownguard:v1:unreadable")).toBe(raw);
    expect(JSON.stringify(d.calls.slice(before))).not.toContain("private desktop raw");
    release();
    if (fails) {
      await expect(page.getByRole("alert").filter({ hasText: "Protection is incomplete" })).toBeVisible();
      expect(d.db.get("crownguard:v1:unreadable")).toBe(raw);
      await expect(page.getByText(/^Protected with a passphrase/)).toHaveCount(0);
      d.beforeAutosave = undefined;
      await page.getByRole("button", { name: "Apply passphrase" }).click();
    }
    await expect(page.getByText(/^Protected with a passphrase/)).toBeVisible();
    const protectedBackup = d.db.get("crownguard:v1:unreadable")!;
    expect(await decrypt(JSON.parse(protectedBackup), "desktop-passphrase")).toBe(raw);
    expect(JSON.parse(d.db.get("crownguard:v1")!).crownguardEncrypted).toBe(1);
    for (const outcome of ["cancelled", "failed", "saved"]) {
      d.cancelSave = outcome === "cancelled";
      d.failSave = outcome === "failed";
      await page.getByRole("button", { name: "Download the unreadable data" }).click();
      if (outcome === "failed") await expect.poll(() => d.asked.some((message) => message.includes("Couldn't save"))).toBe(true);
      if (outcome === "saved") await expect.poll(() => text(d.files.get("/home/tester/Documents/crownguard-unreadable.json"))).toBe(protectedBackup);
      expect(d.db.get("crownguard:v1:unreadable")).toBe(protectedBackup);
    }
    await page.reload();
    await expect(page.getByRole("button", { name: "Download the unreadable data" })).toBeVisible();
    expect(d.unknown).toEqual([]);
  });
}


test("failed ephemeral-flag removal blocks completion and retry survives reload", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  const raw = "{original recovery";
  d.db.set("crownguard:v1:unreadable", raw);
  await page.goto("./");
  const ephemeral = page.getByLabel(/Don't keep this assessment on this device/);
  // The box is ticked once the native dialog is answered, not on the click itself.
  await ephemeral.click();
  await expect(ephemeral).toBeChecked();
  await expect.poll(() => d.db.get("crownguard:v1:ephemeral")).toBe("1");
  await expect.poll(() => d.db.has("crownguard:v1:unreadable")).toBe(false);
  await expect(page.getByText("Updating protection…", { exact: true })).toHaveCount(0);
  d.beforeAutosave = async (cmd, key) => {
    if (cmd === "autosave_remove" && key === "crownguard:v1:ephemeral") throw new Error("locked");
  };
  await ephemeral.uncheck();
  await expect(page.getByRole("alert").filter({ hasText: "Protection is incomplete" })).toBeVisible();
  expect(d.db.get("crownguard:v1:ephemeral")).toBe("1");
  expect(d.db.has("crownguard:v1")).toBe(false);

  d.beforeAutosave = undefined;
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#start-pass").fill("retry-passphrase");
  await page.locator("#start-confirm").fill("retry-passphrase");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByText(/^Protected with a passphrase/)).toBeVisible();
  expect(d.db.has("crownguard:v1:ephemeral")).toBe(false);
  const backup = d.db.get("crownguard:v1:unreadable")!;
  expect(await decrypt(JSON.parse(backup), "retry-passphrase")).toBe(raw);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Enter passphrase" })).toBeVisible();
  expect(d.db.get("crownguard:v1:unreadable")).toBe(backup);
  expect(d.db.has("crownguard:v1")).toBe(true);
  expect(d.unknown).toEqual([]);
});

test("a later successful active save cannot hide failed backup protection", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  d.db.set("crownguard:v1", "{original");
  await page.goto("./");
  await expect(page.getByRole("button", { name: "Download the unreadable data" })).toBeVisible();
  d.beforeAutosave = async (cmd, key) => {
    if (cmd === "autosave_set" && key === "crownguard:v1:unreadable") throw new Error("disk full");
  };
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#start-pass").fill("desktop-passphrase");
  await page.locator("#start-confirm").fill("desktop-passphrase");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Protection is incomplete" })).toBeVisible();
  d.beforeAutosave = undefined;
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Later Co");
  await expect.poll(async () => {
    const raw = d.db.get("crownguard:v1");
    if (!raw) return "pending";
    return JSON.parse(await decrypt(JSON.parse(raw), "desktop-passphrase")).state.assessment.org.name;
  }).toBe("Later Co");
  await expect(page.getByRole("status").filter({ hasText: "Local protection incomplete" })).toBeVisible();
  expect(d.unknown).toEqual([]);
});

for (const fails of [false, true]) {
  test(`active IPC acknowledgement owns protection and newest edits (failure=${fails})`, async ({ page, baseURL }) => {
    page.setDefaultTimeout(10_000);
    const d = await desktop(page, baseURL!);
    await page.goto("./");
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    let entered = false;
    d.beforeAutosave = async (command, key) => {
      if (command === "autosave_set" && key === "crownguard:v1") { entered = true; await hold; if (fails) throw new Error("disk full"); }
    };
    try {
      await page.getByRole("button", { name: "Protect with a passphrase" }).click();
      await page.locator("#start-pass").fill("active-passphrase");
      await page.locator("#start-confirm").fill("active-passphrase");
      await page.getByRole("button", { name: "Apply passphrase" }).click();
      await expect.poll(() => entered).toBe(true);
      await expect(page.getByText(/^Protected with a passphrase/)).toHaveCount(0);
      expect(d.db.has("crownguard:v1")).toBe(false);
      release();
      if (fails) {
        await expect(page.getByRole("alert").filter({ hasText: "Protection is incomplete" })).toBeVisible();
        d.beforeAutosave = undefined;
        await page.getByRole("button", { name: "Apply passphrase" }).click();
      }
      await expect(page.getByText(/^Protected with a passphrase/)).toBeVisible();
    } finally { release(); d.beforeAutosave = undefined; }
    await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
    const saved = page.getByRole("status").filter({ hasText: /Saved on this device.*encrypted/ });
    await expect(saved).toBeVisible();
    let releaseEdit!: () => void;
    const editGate = new Promise<void>((resolve) => { releaseEdit = resolve; });
    let edits = 0;
    d.beforeAutosave = async (command, key) => {
      if (command === "autosave_set" && key === "crownguard:v1" && ++edits === 1) await editGate;
    };
    try {
      await page.getByLabel("Organisation name").fill("First desktop edit");
      await expect.poll(() => edits).toBe(1);
      await page.getByLabel("Organisation name").fill("Latest desktop edit");
      await expect(page.getByRole("status").filter({ hasText: "Updating protection" })).toBeVisible();
      releaseEdit();
      await expect(saved).toBeVisible();
      expect(JSON.parse(await decrypt(JSON.parse(d.db.get("crownguard:v1")!), "active-passphrase")).state.assessment.org.name).toBe("Latest desktop edit");
    } finally { releaseEdit(); d.beforeAutosave = undefined; }
    await page.reload();
    await page.getByLabel("Passphrase").fill("active-passphrase");
    await page.getByRole("button", { name: "Unlock", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Latest desktop edit" })).toBeVisible();
    expect(d.unknown).toEqual([]);
  });
}

test("standalone SOC exports Word (.docx), CSV and XLSX through native save dialogs offline", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  await page.goto("./#/soc");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();

  await page.getByRole("button", { name: "Download SOC maturity report (Word)" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SOC maturity report saved." })).toBeVisible();
  const docxSaveCall = [...d.calls].reverse().find((c) => c.cmd === "plugin:dialog|save");
  expect((docxSaveCall?.args as { options: { filters: unknown } }).options.filters).toEqual([
    { name: "Word document", extensions: ["docx"] },
  ]);
  const [docxPath, docxBytes] = [...d.files].at(-1)!;
  expect(docxPath).toMatch(/riverbend-health-soc-maturity-executive-report\.docx$/);
  expect(Buffer.from(docxBytes.subarray(0, 4)).toString("hex")).toBe("504b0304");
  expect(text(docxBytes)).toContain("word/document.xml");

  await page.getByRole("button", { name: "Download SOC scores (CSV)" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SOC maturity CSV saved." })).toBeVisible();
  const csvSaveCall = [...d.calls].reverse().find((c) => c.cmd === "plugin:dialog|save");
  expect((csvSaveCall?.args as { options: { filters: unknown } }).options.filters).toEqual([
    { name: "CSV file", extensions: ["csv"] },
  ]);
  const [csvPath, csvBytes] = [...d.files].at(-1)!;
  expect(csvPath).toMatch(/riverbend-health-soc-maturity-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(Array.from(csvBytes.subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  expect(text(csvBytes).startsWith("Domain,Aspect,Scope,")).toBe(true);

  await page.getByRole("button", { name: "Download SOC workbook (XLSX)" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SOC maturity XLSX saved." })).toBeVisible();
  const xlsxSaveCall = [...d.calls].reverse().find((c) => c.cmd === "plugin:dialog|save");
  expect((xlsxSaveCall?.args as { options: { filters: unknown } }).options.filters).toEqual([
    { name: "Excel workbook", extensions: ["xlsx"] },
  ]);
  const [xlsxPath, xlsxBytes] = [...d.files].at(-1)!;
  expect(xlsxPath).toMatch(/riverbend-health-soc-maturity-\d{4}-\d{2}-\d{2}\.xlsx$/);
  expect(Buffer.from(xlsxBytes.subarray(0, 4)).toString("hex")).toBe("504b0304");
  expect(text(xlsxBytes)).toContain("Aspect profile");

  expect(d.external).toEqual([]);
  expect(d.unknown).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});

test("DesktopPanel surfaces failed update-check IPC without flipping state or crashing", async ({ page, baseURL }) => {
  const d = await desktop(page, baseURL!);
  d.updateAvailableInBuild = true;
  d.failUpdateToggle = true;
  await page.goto("./");

  const toggle = page.getByRole("checkbox", { name: /Allow checking for updates/ });
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await toggle.click();

  await expect(page.getByRole("status").filter({ hasText: /settings database locked/ })).toBeVisible();
  await expect(toggle).not.toBeChecked();
  expect(d.external).toEqual([]);
  expect(d.unknown).toEqual([]);
  expect(await cspViolations(page)).toEqual([]);
});
