import { expect, test, type Page } from "@playwright/test";

const orgName = (page: Page) => page.getByLabel("Organisation name");
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("crownguard:v1") ?? "");
const notSaving = (page: Page) => page.getByText("Not saving from this tab");

/** Every prompt shown, including the browser's own "leave this page?", each answered with whatever `accept` holds. */
function prompts(page: Page) {
  const seen = { types: [] as string[], messages: [] as string[], accept: false };
  page.on("dialog", (d) => {
    seen.types.push(d.type());
    seen.messages.push(d.message());
    void (seen.accept ? d.accept() : d.dismiss());
  });
  return seen;
}

/** A second tab in the same browser, with the first tab's assessment open. */
async function secondTab(page: Page) {
  const second = await page.context().newPage();
  await second.goto("./");
  await second.getByRole("button", { name: "Continue where you left off" }).click();
  await expect(second.locator("#step-heading")).toBeFocused();
  return second;
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await orgName(page).fill("Riverbend Health");
});

test("a tab stops saving once another has changed the assessment, then shows that version", async ({ page }) => {
  const asked = prompts(page);
  const second = await secondTab(page);
  // Looking around in the second tab changes nothing here.
  await second.getByRole("button", { name: /^Next:/ }).click();
  await expect(second).toHaveTitle(/Environment/);
  await expect(page.getByRole("alert")).toHaveCount(0);

  await second.getByRole("button", { name: "← Back" }).click();
  await orgName(second).fill("Riverbend Health Network");
  await expect(page.getByRole("alert")).toContainText("Another tab has saved changes, so this tab has stopped saving.");
  await expect(notSaving(page)).toBeVisible();

  // Nothing was typed here since, so there is nothing to warn about.
  await page.getByRole("button", { name: "Use the other tab’s version" }).click();
  await page.getByRole("button", { name: "Continue where you left off" }).click();
  await expect(orgName(page)).toHaveValue("Riverbend Health Network");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(asked.types).toEqual([]);
});

test("edits made after a tab stopped saving are not dropped or saved without asking", async ({ page }) => {
  const asked = prompts(page);
  const second = await secondTab(page);
  await orgName(second).fill("Second tab");
  await expect(page.getByRole("alert")).toBeVisible();
  await orgName(page).fill("First tab");
  expect(await stored(page)).toContain("Second tab");

  await page.getByRole("button", { name: "Use the other tab’s version" }).click();
  await expect.poll(() => asked.types).toEqual(["beforeunload"]);
  await expect(orgName(page)).toHaveValue("First tab");

  await page.getByRole("button", { name: "Keep this tab’s version" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await expect(page.getByText("This tab is saving again.")).toBeVisible();
  await expect(notSaving(page)).toHaveCount(0);
  expect(await stored(page)).toContain("First tab");
  // Now it's the second tab's turn to stop.
  await expect(notSaving(second)).toBeVisible();
});

test("an assessment removed in one tab isn't put back by another", async ({ page }) => {
  const second = await secondTab(page);
  prompts(second).accept = true;
  await second.getByRole("button", { name: "Remove from this browser" }).click();
  await expect(page.getByRole("alert")).toContainText("Another tab removed the saved assessment, so this tab has stopped saving.");
  await orgName(page).fill("Riverbend Health, edited");
  expect(await stored(page)).toBe("");

  await page.getByRole("button", { name: "Keep it in this browser" }).click();
  await expect.poll(() => stored(page)).toContain("Riverbend Health, edited");
});

test("a passphrase or no-saving choice in one tab isn't undone by another", async ({ page }) => {
  const second = await secondTab(page);
  await second.reload();
  await second.getByRole("button", { name: "Protect with a passphrase" }).click();
  await second.locator("#resume-pass").fill("correct horse battery");
  await second.locator("#resume-confirm").fill("correct horse battery");
  await second.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByRole("alert")).toContainText("Another tab protected the saved assessment with a passphrase");
  await expect(page.getByRole("button", { name: "Keep this tab’s version" })).toHaveCount(0);
  await orgName(page).fill("Plain copy");
  expect(await stored(page)).toContain("crownguardEncrypted");

  prompts(second).accept = true;
  await second.getByLabel(/Don.t keep this assessment/).check();
  await expect(page.getByText(/Not kept in this browser/)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await orgName(page).fill("Still plain");
  expect(await stored(page)).toBe("");
});

test("a tab left on the start screen offers the assessment begun in another", async ({ context }) => {
  // The first tab from beforeEach already has one; clear it so both start with nothing.
  const [first] = context.pages();
  prompts(first).accept = true;
  await first.getByRole("button", { name: "Remove from this browser" }).click();
  const waiting = await context.newPage();
  await waiting.goto("./");
  await first.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await orgName(first).fill("Wattle Creek Council");
  await expect(waiting.getByRole("alert")).toContainText("Another tab has started an assessment.");
  await expect(waiting.getByRole("button", { name: "Keep this tab’s version" })).toHaveCount(0);
  await waiting.getByRole("button", { name: "Switch to that assessment" }).click();
  await expect(waiting.getByRole("heading", { name: "Wattle Creek Council" })).toBeVisible();
});

test("a tab that has stopped saving says why a passphrase wasn't applied", async ({ page }) => {
  const second = await secondTab(page);
  // Back on the "Welcome back" screen, where the passphrase is set.
  await page.reload();
  await orgName(second).fill("Second tab");
  await expect(notSaving(page)).toBeVisible();
  await page.getByRole("button", { name: "Protect with a passphrase" }).click();
  await page.locator("#resume-pass").fill("correct horse battery");
  await page.locator("#resume-confirm").fill("correct horse battery");
  await page.getByRole("button", { name: "Apply passphrase" }).click();
  await expect(page.getByText(/^Passphrase not applied, because this tab has stopped saving/)).toBeVisible();
  expect(await stored(page)).toContain("Second tab");
  expect(await stored(page)).not.toContain("crownguardEncrypted");
});
