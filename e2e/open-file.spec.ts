import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const file = (org: string) => {
  const a = JSON.parse(readFileSync("e2e/fixtures/schema5.crownguard.json", "utf8")) as { org: { name: string } };
  a.org.name = org;
  return { name: `${org}.crownguard.json`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(a)) };
};
const open = (page: Page, org: string) => page.locator('input[type="file"][accept*="json"]').first().setInputFiles(file(org));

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
