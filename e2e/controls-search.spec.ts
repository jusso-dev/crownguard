import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

test.use({ reducedMotion: "reduce" });

async function toControls(page: Page) {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await next(page);
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  await expect(page.locator("article[data-question]").first()).toBeVisible();
}

test("a question in another section is found by its wording and opened with focus on it, even past a filter", async ({ page }) => {
  await toControls(page);
  const cards = page.locator("article[data-question]");
  const heading = page.getByRole("heading", { level: 2 });
  const section = await heading.innerText();
  // Answer Yes, then filter to unanswered, so the filter would hide an answered question.
  await cards.first().getByRole("radio", { name: "Yes", exact: true }).click();
  await page.getByTestId("controls-filter").getByRole("button", { name: /^Unanswered/ }).click();

  const find = page.getByTestId("find-question");
  const box = find.getByRole("searchbox", { name: /Find a question/ });
  await box.fill("phishing simulations");
  await expect(find.getByRole("status")).toHaveText(/^\d+ questions? match(es)?\.$/);
  const result = find.getByRole("button", { name: /MS-EXO-005/ });
  await expect(result).toContainText("Unanswered");

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  await result.click();
  const card = page.locator('article[data-question="MS-EXO-005"]');
  await expect(card.getByRole("heading")).toBeFocused();
  await expect(card).toBeInViewport();
  await expect(heading).not.toHaveText(section);
  await expect(box).toHaveValue("");
  await expect(find.getByRole("listitem")).toHaveCount(0);
  await expect(page.getByTestId("controls-filter").getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
});

test("Enter opens the best match, and a search with no match says so", async ({ page }) => {
  await toControls(page);
  const id = (await page.locator("article[data-question]").nth(2).getAttribute("data-question"))!;
  const find = page.getByTestId("find-question");
  const box = find.getByRole("searchbox");
  // An N/A with no reason reads as it does on its card, not as unanswered.
  const card = page.locator(`article[data-question="${id}"]`);
  await card.getByRole("radio", { name: "N/A", exact: true }).click();
  await box.fill(id);
  await expect(find.getByRole("button", { name: new RegExp(id) })).toContainText("N/A, reason needed");

  await box.fill("zzzz");
  await expect(find.getByRole("status")).toHaveText("No questions match. Try fewer words.");
  await box.press("Enter");
  await expect(box).toBeFocused();

  // Typed without its dashes and in lower case.
  await box.fill(id.toLowerCase().replaceAll("-", " "));
  await box.press("Enter");
  await expect(card.getByRole("heading")).toBeFocused();
});

test("a broad search lists a few results, says how many there are and fits a phone", async ({ page }) => {
  await toControls(page);
  await page.setViewportSize({ width: 375, height: 800 });
  const find = page.getByTestId("find-question");
  await find.getByRole("searchbox").fill("access");
  await expect(find.getByRole("listitem")).toHaveCount(8);
  await expect(find.getByRole("status")).toHaveText(/^\d+ questions match\. Showing the first 8: add a word to narrow it down\.$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
