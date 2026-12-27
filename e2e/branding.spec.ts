import { expect, test } from "@playwright/test";

const primaryHex = (page: import("@playwright/test").Page) => page.getByLabel("Primary colour", { exact: true });

test("colours can be typed as hex codes, and bad codes are rejected", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/branded.crownguard.json");
  await expect(page.getByRole("heading", { name: "Brand the report" })).toBeVisible();

  await primaryHex(page).fill("#0b5");
  await primaryHex(page).blur();
  await expect(primaryHex(page)).toHaveValue("#00BB55");
  await expect(page.getByLabel("Primary colour picker")).toHaveValue("#00bb55");

  await primaryHex(page).fill("#12");
  await primaryHex(page).blur();
  await expect(page.getByText("Use a hex code like #0B5D4B or #0B5.")).toBeVisible();
  await expect(page.getByLabel("Primary colour picker")).toHaveValue("#00bb55");
});

test("reopening a saved file restores its colours, and a new logo doesn't overwrite them", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/branded.crownguard.json");
  await expect(primaryHex(page)).toHaveValue("#7A1F5C");
  await expect(page.getByLabel("Accent colour", { exact: true })).toHaveValue("#E0A100");

  await page.getByTestId("logo-input").setInputFiles("e2e/fixtures/logo.svg");
  await expect(page.getByText("Kept your report colours.")).toBeVisible();
  await expect(primaryHex(page)).toHaveValue("#7A1F5C");

  await page.getByRole("button", { name: "Use logo colours" }).click();
  await expect(primaryHex(page)).not.toHaveValue("#7A1F5C");
});

test("on a new assessment the logo sets the colours automatically", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Fresh Co");
  await page.getByTestId("org-logo-input").setInputFiles("e2e/fixtures/logo.svg");
  await expect(page.getByAltText("Current logo")).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("crownguard:v1")!).state.assessment.branding.primary);
  expect(stored).not.toBe("#1f3a5f");
});

test("a logo with its own background goes on the cover without a white panel", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/branded.crownguard.json");
  await page.getByTestId("logo-input").setInputFiles("e2e/fixtures/logo-on-red.svg");
  const group = page.getByRole("radiogroup", { name: "Logo background on the cover" });
  await expect(group.getByRole("radio", { name: "None" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByAltText("Logo preview")).not.toHaveClass(/bg-surface/);

  await group.getByRole("radio", { name: "White panel" }).click();
  await expect(page.getByAltText("Logo preview")).toHaveClass(/bg-surface/);
});

test("a transparent logo that would vanish on the cover colour gets a white panel", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/branded.crownguard.json");
  // Dark-green transparent logo on a dark plum cover: too little contrast.
  await page.getByTestId("logo-input").setInputFiles("e2e/fixtures/logo.svg");
  await expect(page.getByRole("radiogroup", { name: "Logo background on the cover" }).getByRole("radio", { name: "White panel" })).toHaveAttribute("aria-checked", "true");
});

test("cover preview title reflects standalone AI register and standalone SOC modes", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "AI use-case register only" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Branding/ }).click();
  await expect(page.locator("figure")).toContainText("AI use-case register");

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await page.getByRole("button", { name: "SOC maturity only" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Branding/ }).click();
  await expect(page.locator("figure")).toContainText("SOC maturity assessment");
});

test("Reset default colours restores the original palette", async ({ page }) => {
  await page.goto("./#/soc");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Branding/ }).click();
  await expect(page.getByRole("heading", { name: "Brand the report" })).toBeFocused();
  const primary = page.getByLabel("Primary colour", { exact: true });
  const initial = await primary.inputValue();
  await expect(page.getByRole("button", { name: "Reset default colours" })).toHaveCount(0);
  await primary.fill("#4A1942");
  await primary.blur();
  await expect(page.getByRole("button", { name: "Reset default colours" })).toBeVisible();
  await page.getByRole("button", { name: "Reset default colours" }).click();
  await expect(primary).toHaveValue(initial);
  await expect(page.getByRole("button", { name: "Reset default colours" })).toHaveCount(0);
});
