import { expect, test } from "@playwright/test";

test("removing a crown jewel says what is lost, and only goes ahead when confirmed", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  const next = () => page.getByRole("button", { name: /^Next:/ }).click();
  await next();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next();
  const add = page.getByRole("button", { name: /^Add crown jewel:/ }).first();
  await add.click();
  await page.locator("form").first().getByLabel("Name").fill("Payroll system");
  await page.getByRole("button", { name: "Save crown jewel" }).click();

  const messages: string[] = [];
  const answer = async (accept: boolean) => {
    page.once("dialog", (d) => {
      messages.push(d.message());
      void (accept ? d.accept() : d.dismiss());
    });
    await page.getByRole("button", { name: "Remove Payroll system" }).click();
  };

  await answer(false);
  await expect(page.getByRole("button", { name: "Edit Payroll system" })).toBeVisible();
  expect(messages[0]).toBe("Remove \u201cPayroll system\u201d? Its ratings, exposures and description will be lost.");

  // Link it to an AI use case, which removing it would undo without a word.
  const steps = page.getByRole("navigation", { name: "Steps" });
  await steps.getByRole("button", { name: /AI register/ }).click();
  await page.getByRole("button", { name: "Start an AI use-case register" }).click();
  await page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" }).click();
  await page.getByRole("checkbox", { name: "Payroll system" }).check({ force: true });
  await steps.getByRole("button", { name: /Crown jewels/ }).click();

  await answer(true);
  await expect(page.getByRole("button", { name: "Edit Payroll system" })).toHaveCount(0);
  await expect(add).toBeFocused();
  expect(messages[1]).toBe(`${messages[0]} 1 AI use case will no longer link to it.`);
});
