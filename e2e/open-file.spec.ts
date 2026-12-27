import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { encrypt } from "../src/format/crypto";

const contents = (org: string, change: Record<string, unknown> = {}) => {
  const a = JSON.parse(readFileSync("e2e/fixtures/schema5.crownguard.json", "utf8")) as { org: { name: string } };
  a.org.name = org;
  return JSON.stringify({ ...a, ...change });
};
const open = (page: Page, org: string, text = contents(org)) =>
  page
    .locator('input[type="file"][accept*="json"]')
    .first()
    .setInputFiles({ name: `${org}.crownguard.json`, mimeType: "application/json", buffer: Buffer.from(text) });

/** Every prompt shown, each answered with whatever `accept` holds at the time. */
function prompts(page: Page) {
  const seen = { messages: [] as string[], accept: false };
  page.on("dialog", (d) => {
    seen.messages.push(d.message());
    void (seen.accept ? d.accept() : d.dismiss());
  });
  return seen;
}

test.beforeEach(async ({ page }) => {
  // Save as a plain download, not through Chrome's file picker.
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
});

test("opening a file asks before replacing work that isn't in one", async ({ page }) => {
  const asked = prompts(page);
  await open(page, "Wattle Creek Council");
  await expect.poll(() => asked.messages.length).toBe(1);
  expect(asked.messages[0]).toMatch(/^Open Wattle Creek Council\? It will replace Riverbend Health in this browser, which has work that may not be saved/);
  await expect(page).toHaveTitle(/Riverbend Health/);
  await expect(page.getByLabel("Organisation name")).toHaveValue("Riverbend Health");

  asked.accept = true;
  await open(page, "Wattle Creek Council");
  await expect(page).toHaveTitle(/Wattle Creek Council/);
  expect(asked.messages).toHaveLength(2);
});

test("opening a file doesn't ask when the open work is already in one, until it is changed", async ({ page }) => {
  const asked = prompts(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  await download;
  // Moving on without changing anything leaves nothing to lose.
  await page.getByRole("button", { name: /^Next:/ }).click();
  await expect(page).toHaveTitle(/Environment/);
  await open(page, "Wattle Creek Council");
  await expect(page).toHaveTitle(/Wattle Creek Council/);

  // Nor does an opened file that hasn't been touched.
  await open(page, "Banksia Water");
  await expect(page).toHaveTitle(/Banksia Water/);
  expect(asked.messages).toEqual([]);

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Organisation/ }).click();
  await page.getByLabel("Organisation name").fill("Banksia Water Group");
  await open(page, "Riverbend Health");
  await expect.poll(() => asked.messages.length).toBe(1);
  expect(asked.messages[0]).toContain("It will replace Banksia Water Group");
  await expect(page).toHaveTitle(/Banksia Water Group/);
});

test("opening a file asks before replacing details entered without an organisation name", async ({ page }) => {
  const asked = prompts(page);
  await page.getByLabel("Organisation name").fill("");
  await page.getByLabel(/^ABN/).fill("51824753556");
  await open(page, "Wattle Creek Council");
  await expect.poll(() => asked.messages.length).toBe(1);
  expect(asked.messages[0]).toContain("It will replace the assessment you have open in this browser");
  await expect(page.getByLabel(/^ABN/)).toHaveValue(/51\s?824\s?753\s?556/);
});

test("cancelling after unlocking an encrypted file leaves no trace of it", async ({ page }) => {
  const asked = prompts(page);
  await open(page, "Wattle Creek Council", JSON.stringify(await encrypt(contents("Wattle Creek Council"), "correct horse battery")));
  await expect(page.getByText(/protected with a passphrase/)).toBeVisible();
  await page.getByLabel(/^Passphrase/).first().fill("correct horse battery");
  await page.getByLabel(/^Passphrase/).first().press("Enter");
  await expect.poll(() => asked.messages.length).toBe(1);
  await expect(page.getByText(/protected with a passphrase/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open file" })).toBeFocused();
  await expect(page.getByLabel("Organisation name")).toHaveValue("Riverbend Health");
  // The other file's passphrase wasn't taken on: a save is still plain.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  expect(readFileSync(await (await download).path(), "utf8")).toContain("Riverbend Health");
});

test("a newer file opened read-only asks first only when this session isn't kept", async ({ page }) => {
  const asked = prompts(page);
  const newer = contents("Wattle Creek Council", { schemaVersion: 99 });
  const readOnly = page.getByRole("button", { name: "Open read-only" });

  // Kept: the autosaved copy is untouched, and a reload brings it back.
  await open(page, "Wattle Creek Council", newer);
  await readOnly.click();
  await expect(page).toHaveTitle(/Wattle Creek Council/);
  expect(asked.messages).toEqual([]);
  await page.reload();
  await expect(page).toHaveTitle(/Welcome back \| Riverbend Health/);

  // Not kept: nothing would bring it back.
  asked.accept = true;
  await page.getByRole("checkbox", { name: /Don't keep this assessment/ }).click();
  await expect(page.getByRole("checkbox", { name: /Don't keep this assessment/ })).toBeChecked();
  asked.accept = false;
  await open(page, "Wattle Creek Council", newer);
  await readOnly.click();
  await expect.poll(() => asked.messages.length).toBe(2);
  expect(asked.messages[1]).toMatch(/^Open Wattle Creek Council\? It will replace Riverbend Health/);
  await expect(page).toHaveTitle(/Riverbend Health/);
});
