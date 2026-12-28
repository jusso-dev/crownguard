import { expect, test } from "@playwright/test";
import { expectReport, runJourney } from "./journey";

test("Microsoft 365 journey with an IDCF level produces a complete branded PDF", async ({ page }) => {
  const pages = await runJourney(page, "Microsoft 365", { dsl: "DSL-3" });
  expectReport(pages);
  const all = pages.join("\n");
  expect(all).toContain("IDCF Data Security Levels (indicative)");
  expect(all).toMatch(/is labelled DSL-3\. Under IDCF Rule 2/);
  expect(all).not.toContain("SOC maturity (indicative)");
});

test("the licence isn't assumed: questions say what a fix needs until a tier is chosen", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  const next = () => page.getByRole("button", { name: /^Next:/ }).click();
  const step = (name: RegExp) => page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name }).click();
  await next();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  const tier = page.getByLabel("Licence tier");
  await expect(tier).toHaveValue("");
  await expect(page.getByText(/^Until you choose one, the report lists the licence each fix needs/)).toBeVisible();
  await next();
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next();

  // The Report step is the last chance to notice.
  await step(/Report/);
  await expect(page.getByText("Microsoft 365 & Entra ID: not specified")).toBeVisible();
  await step(/Controls/);

  // MFA for all users needs Entra ID P1.
  const mfa = page.locator('article[data-question="MS-ID-001"]');
  await mfa.locator("summary").last().click();
  await expect(mfa).toContainText(/Needs Microsoft Entra ID P1.*\. Choose your licence tier on the Environment step to see whether you have it\./);

  await step(/Environment/);
  await tier.selectOption({ label: "Microsoft 365 Business Basic" });
  await expect(page.getByText(/^Until you choose one/)).toHaveCount(0);
  await step(/Controls/);
  await mfa.locator("summary").last().click();
  await expect(mfa).toContainText("which your selected licence tier doesn't include.");

  await step(/Environment/);
  await tier.selectOption({ label: "Microsoft 365 Business Premium" });
  await step(/Controls/);
  await mfa.locator("summary").last().click();
  await expect(mfa).not.toContainText("Needs Microsoft Entra ID P1");
});
