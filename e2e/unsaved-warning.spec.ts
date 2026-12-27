import { expect, test, type Page } from "@playwright/test";

/** Reload and say whether the browser asked first. Staying on the page leaves everything as it was. */
async function asksBeforeReload(page: Page) {
  let asked = false;
  page.once("dialog", (d) => {
    asked = d.type() === "beforeunload";
    void d.dismiss();
  });
  await page.evaluate(() => { (window as unknown as { stillHere: boolean }).stillHere = true; });
  // A refused reload never finishes, so don't wait for it.
  await page.evaluate(() => setTimeout(() => location.reload()));
  await expect
    .poll(() => asked || page.evaluate(() => !(window as unknown as { stillHere?: boolean }).stillHere).catch(() => false))
    .toBe(true);
  return asked;
}

const start = async (page: Page) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
};

test("leaving warns when the browser was too full to save the latest work", async ({ page }) => {
  await start(page);
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "crownguard:v1") throw new DOMException("quota", "QuotaExceededError");
      set.call(this, key, value);
    };
  });
  await page.getByLabel("Organisation name").fill("Riverbend Health Network");
  await expect(page.getByText(/Couldn.t save in this browser/)).toBeVisible();
  expect(await asksBeforeReload(page)).toBe(true);
  await expect(page.getByLabel("Organisation name")).toHaveValue("Riverbend Health Network");
});

test("leaving warns when the browser has nowhere to save", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } });
  });
  await start(page);
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await expect(page.getByText(/Not kept in this browser/)).toBeVisible();
  expect(await asksBeforeReload(page)).toBe(true);
});

test("leaving doesn't warn when the browser holds everything", async ({ page }) => {
  await start(page);
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  expect(await asksBeforeReload(page)).toBe(false);
  // Nor on the way back in, before anything has been changed.
  await page.getByRole("button", { name: "Continue where you left off" }).click();
  expect(await asksBeforeReload(page)).toBe(false);
});
