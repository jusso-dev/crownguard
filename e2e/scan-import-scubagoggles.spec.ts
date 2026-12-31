import { expect, test, type Page } from "@playwright/test";
import { downloadPdf } from "./journey";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();
const card = (page: Page, id: string) => page.locator(`article[data-question="${id}"]`);
const BREAK_GLASS = "break.glass.admin@example.com";

/** A Google assessment with Gmail and Gemini in scope. */
async function toControls(page: Page) {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Example Co");
  await next(page);
  await page.getByRole("checkbox", { name: /Google Workspace/ }).check();
  await next(page);
  for (const name of [/^Add crown jewel: Gmail mailboxes/, /^Add crown jewel: Gemini/]) {
    await page.getByRole("button", { name }).click();
    await page.getByRole("button", { name: "Save crown jewel" }).click();
  }
  await next(page);
  await page.getByRole("navigation", { name: "Control sections" }).getByRole("button", { name: /^Gmail/ }).click();
}

test("a ScubaGoggles report pre-fills Google answers, and the report names the scanner", async ({ page }) => {
  await toControls(page);

  await page.getByTestId("scan-input").setInputFiles("e2e/fixtures/ScubaResults.json");
  const preview = page.getByTestId("scan-preview");
  await expect(preview).toContainText("ScubaGoggles 1.0.1");
  await expect(preview).toContainText("example.com");
  await expect(preview).toContainText("1 failing check crownguard has no question for");
  const reminder = "Check Google Vault separately";
  await expect(preview.getByRole("status").filter({ hasText: reminder })).toBeVisible();
  await preview.getByRole("button", { name: /^Apply \d+ answers?$/ }).click();
  await expect(page.getByText(/Imported \d+ answers? from the scan of example\.com/)).toBeVisible();

  // DMARC is at p=none where the control wants p=reject: the check fails, so the answer is No.
  const auth = card(page, "GO-GML-001");
  await expect(auth.getByRole("radio", { name: "No", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(auth.getByTestId("evidence")).toContainText("GWS.GMAIL.4.2v1 (Gmail, shall)");

  await page.getByRole("navigation", { name: "Control sections" }).getByRole("button", { name: /^Gemini/ }).click();
  const history = card(page, "GO-GEM-005");
  await expect(history.getByRole("radio", { name: "Yes", exact: true })).toHaveAttribute("aria-checked", "true");
  const evidence = history.getByTestId("evidence");
  await evidence.locator("summary").press("Enter");
  await expect(evidence.getByText(reminder)).toBeVisible();

  await page.getByRole("button", { name: /Report$/ }).click();
  const text = (await downloadPdf(page)).join("\n");
  expect(text).toMatch(/pre-filled from an automated ScubaGoggles 1\.0\.1 scan of example\.com/);
  expect(text).toContain("Scan evidence (ScubaGoggles 1.0.1");
  expect(text).toContain("GWS.GMAIL.4.2v1 (Gmail, shall)");
  expect(text).toContain(reminder);

  // Nothing from the report's Raw section (super admin and break-glass accounts) survives.
  expect(text).not.toContain(BREAK_GLASS);
  const stored = await page.evaluate(() => Object.values(localStorage).join("\n"));
  expect(stored).not.toContain(BREAK_GLASS);
});

test("a ScubaGear (Microsoft 365) report is refused with a plain message", async ({ page }) => {
  await toControls(page);
  await page.getByTestId("scan-input").setInputFiles("e2e/fixtures/ScubaResults-scubagear.json");
  await expect(page.getByRole("alert")).toContainText("ScubaGear report for Microsoft 365");
  await expect(page.getByRole("alert")).toContainText("ScubaGoggles reports for Google Workspace");
  await expect(page.getByTestId("scan-preview")).toHaveCount(0);
});
