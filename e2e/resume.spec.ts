import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { buildXlsx } from "../src/lib/xlsx";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

// These tests exercise the download fallback; the native save picker has its own spec (save.spec.ts).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
});

/** Start an assessment and stop part-way through the controls, in the second section. */
async function startAndStopMidway(page: Page) {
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
  const sectionName = (await second.textContent())!.replace(/\d+\/\d+$/, "").trim();
  await second.click();
  await page.locator("article[data-question]").first().getByRole("radio", { name: "No", exact: true }).click();
  return sectionName;
}

test("a fresh visit offers the two flows, and the full assessment starts at the first step", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByText("Welcome back")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "AI use-case register only" })).toBeVisible();
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.getByLabel("Organisation name")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved in this browser" })).toBeVisible();
});

test("coming back resumes at the same step and section with answers intact", async ({ page }) => {
  const section = await startAndStopMidway(page);
  await page.reload();

  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Resume Health" })).toBeVisible();
  await expect(page.getByText("Controls", { exact: true })).toBeVisible();
  await expect(page.getByText(/^1 of \d+$/)).toBeVisible();

  await page.getByRole("button", { name: "Continue where you left off" }).click();
  await expect(page.getByRole("heading", { name: "How well are they protected?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: section, level: 2 })).toBeVisible();
  await expect(page.locator("article[data-question]").first().getByRole("radio", { name: "No", exact: true })).toHaveAttribute("aria-checked", "true");
});

test("Ctrl/Cmd+S saves the assessment directly from the resume card", async ({ page }) => {
  await startAndStopMidway(page);
  await page.reload();
  await expect(page.getByText("Welcome back")).toBeVisible();

  const dl = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const download = await dl;
  expect(download.suggestedFilename()).toBe("resume-health.crownguard.json");
  const saved = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(saved.org.name).toBe("Resume Health");
  await expect(page.getByText("Welcome back")).toBeVisible();
});

test("starting a new assessment from the welcome screen clears the old one", async ({ page }) => {
  await startAndStopMidway(page);
  await page.reload();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Start a new assessment" }).click();
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.getByLabel("Organisation name")).toHaveValue("");
  await page.reload();
  await expect(page.getByText("Welcome back")).toHaveCount(0);
});

test("a saved file reopens at the same place, even after clearing the browser", async ({ page }) => {
  const section = await startAndStopMidway(page);
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const download = await dl;
  expect(download.suggestedFilename()).toBe("resume-health.crownguard.json");
  const file = await download.path();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();

  await page.getByTestId("import-input").setInputFiles(file);
  await expect(page.getByText(/Opened Resume Health\. Picking up at Controls\./)).toBeVisible();
  await expect(page.getByRole("heading", { name: section, level: 2 })).toBeVisible();
  await expect(page.locator("article[data-question]").first().getByRole("radio", { name: "No", exact: true })).toHaveAttribute("aria-checked", "true");
});

test("a bad file is rejected and the current assessment is untouched", async ({ page }) => {
  await page.goto("./");
  // On the start screen the import is right there.
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/ScubaResults.json");
  await expect(page.getByRole("alert")).toHaveText("ScubaResults.json is a scan result, not a saved assessment. To use it, choose Import scan file on the start screen, or Import scan results on the Controls step.");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Keep Me Pty Ltd");
  const open = (name: string, contents: string | Buffer) =>
    page.getByTestId("import-input").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(contents) });
  const says = (text: string) => expect(page.getByRole("alert")).toHaveText(text);
  // Each message says what the file is, as far as the app can tell, and what to do instead.
  await open("bad.json", '{"version":2}');
  await says("bad.json isn't a saved crownguard assessment. Choose a file ending in .crownguard.json.");
  await open("notes.txt", "Call the MSP about backups");
  await says("notes.txt isn't a saved crownguard assessment. Choose a file ending in .crownguard.json.");
  await open("cut-off.crownguard.json", '{"schemaVersion":7,"org":{"name":"Keep');
  await says("cut-off.crownguard.json is damaged or incomplete, so it can't be opened. Try another saved copy.");
  await open("ScubaResults.json", await readFile("e2e/fixtures/ScubaResults.json"));
  await says("ScubaResults.json is a scan result, not a saved assessment. To use it, choose Import scan file on the start screen, or Import scan results on the Controls step.");
  await expect(page.getByLabel("Organisation name")).toHaveValue("Keep Me Pty Ltd");
});

test("a file from a newer crownguard is offered read-only and can't be written over", async ({ page }) => {
  const newer = JSON.parse(await readFile("e2e/fixtures/schema3.crownguard.json", "utf8"));
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("My Own Work");
  await next(page);

  await page.getByTestId("import-input").setInputFiles({
    name: "future.crownguard.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...newer, schemaVersion: 99 })),
  });
  await expect(page.getByRole("status").filter({ hasText: /saved by a newer version of crownguard/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open read-only" })).toBeVisible();
  await page.getByRole("button", { name: "Open read-only" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Opened Current Co read-only/ })).toBeVisible();

  // Neither the button nor the keyboard can save over the file, or over the progress in this browser.
  await expect(page.getByRole("button", { name: "Save file" })).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("alert").filter({ hasText: /can't be saved from here/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "My Own Work" })).toBeVisible();
});

test("progress this browser can't read is kept aside, and the app starts clean", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("crownguard:v1", "{not json"));
  await page.goto("./");

  await expect(page.getByRole("alert").filter({ hasText: /couldn't be read/ })).toBeVisible();
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.getByLabel("Organisation name")).toHaveValue("");

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the unreadable data" }).click();
  const download = await dl;
  expect(await readFile(await download.path(), "utf8")).toBe("{not json");
});

test("answers for questions that are gone are reported and kept", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Orphan Co");
  await page.evaluate(() => {
    const key = "crownguard:v1";
    const stored = JSON.parse(localStorage.getItem(key)!);
    stored.state.assessment.answers["MS-RETIRED-001"] = "no";
    localStorage.setItem(key, JSON.stringify(stored));
  });
  await page.reload();

  await expect(page.getByRole("status").filter({ hasText: /MS-RETIRED-001/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Orphan Co" })).toBeVisible();
});


test("an existing empty recovery backup survives reload and disappears after explicit forget", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("crownguard:v1:unreadable", ""));
  await page.reload();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the unreadable data" }).click();
  expect(await readFile(await (await dl).path(), "utf8")).toBe("");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await expect(page.getByRole("button", { name: "Download the unreadable data" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Download the unreadable data" })).toHaveCount(0);
});

function sparseRow(cells: Record<number, string>): string[] {
  const max = Math.max(-1, ...Object.keys(cells).map(Number));
  const out = Array<string>(max + 1).fill("");
  for (const [col, val] of Object.entries(cells)) out[Number(col)] = val;
  return out;
}

function makeSocCmmXlsx(): Buffer {
  return Buffer.from(
    buildXlsx([
      { name: "Introduction - INT", rows: [sparseRow({ 1: "Version", 6: "2.4.2, advanced version" })] },
      {
        name: "General - PRO",
        rows: [
          sparseRow({ 1: "Department(s)", 6: "Riverbend Cyber Operations" }),
          sparseRow({ 1: "SOC organisational model", 6: "Hybrid SOC" }),
        ],
      },
      {
        name: "Results - OVR",
        rows: [
          sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
          sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "3.42" }),
          sparseRow({ 2: "overall", 3: "Business", 7: "3.42", 9: "3.0" }),
          sparseRow({ 1: "Technology", 3: "1. Log monitoring", 7: "2.95", 11: "2.15", 15: "Yes" }),
          sparseRow({ 3: "2. Network Monitoring", 7: "0", 11: "0", 15: "No" }),
          sparseRow({ 2: "overall", 3: "Technology", 7: "2.95", 9: "3.0", 11: "2.15", 13: "2.0" }),
        ],
      },
    ]),
  );
}

test("resuming a standalone SOC workbook shows workbook metadata and in-scope aspects instead of 0 of 37", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-soc-xlsx-input").setInputFiles({
    name: "riverbend-soc-cmm-2.4.2.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: makeSocCmmXlsx(),
  });
  await expect(page.getByRole("heading", { name: "Review your SOC maturity" })).toBeVisible();

  await page.reload();
  await expect(page.getByText("Welcome back")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Riverbend Cyber Operations" })).toBeVisible();
  await expect(page.getByText("SOC workbook", { exact: true })).toBeVisible();
  await expect(page.getByText("riverbend-soc-cmm-2.4.2.xlsx (SOC-CMM v2.4.2, advanced version)")).toBeVisible();
  await expect(page.getByText("In-scope aspects", { exact: true })).toBeVisible();
  await expect(page.getByText("2 of 3 · overall 3.19 / 5")).toBeVisible();
  await expect(page.getByText("SOC questions")).toHaveCount(0);
  await expect(page.getByText(/0 of 37/)).toHaveCount(0);
});

test("StartCard shows busy loading state while importing a scan file and prevents double-clicks", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => {
    const original = Blob.prototype.text;
    const w = window as unknown as { releaseRead: () => void; readStarted: boolean; restoreRead: () => void };
    w.readStarted = false;
    const gate = new Promise<void>((resolve) => { w.releaseRead = resolve; });
    w.restoreRead = () => { Blob.prototype.text = original; };
    Blob.prototype.text = async function (...args: Parameters<Blob["text"]>) {
      w.readStarted = true;
      await gate;
      return original.apply(this, args);
    };
  });

  try {
    await page.getByTestId("start-scan-input").setInputFiles("e2e/fixtures/m365-secure-scan.json");
    await expect.poll(() => page.evaluate(() => (window as unknown as { readStarted: boolean }).readStarted)).toBe(true);
    await expect(page.getByTestId("start-import-status")).toHaveText("Importing scan m365-secure-scan.json…");
    await expect(page.getByRole("button", { name: "Importing scan…" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Importing scan…" })).toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("button", { name: "Import SOC-CMM (.xlsx)" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Full crown-jewel assessment" })).toBeDisabled();

    await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
    await expect(page.getByRole("status").filter({ hasText: /Imported \d+ answers? from/ })).toBeVisible();
  } finally {
    await page.evaluate(() => {
      const w = window as unknown as { releaseRead?: () => void; restoreRead?: () => void };
      w.releaseRead?.();
      w.restoreRead?.();
    });
  }
});
