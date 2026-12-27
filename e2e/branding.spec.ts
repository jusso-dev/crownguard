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

test("Reset default colours clears invalid hex input and error even when primary value was unchanged", async ({ page }) => {
  await page.goto("./#/soc");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Branding/ }).click();
  const primary = primaryHex(page);
  const accent = page.getByLabel("Accent colour", { exact: true });
  const initialPrimary = await primary.inputValue();
  const initialAccent = await accent.inputValue();

  await accent.fill("#E0A100");
  await accent.blur();
  await primary.fill("ZZZ");
  await primary.blur();
  await expect(page.getByText("Use a hex code like #0B5D4B or #0B5.")).toBeVisible();
  await expect(primary).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("button", { name: "Reset default colours" }).click();
  await expect(primary).toHaveValue(initialPrimary);
  await expect(accent).toHaveValue(initialAccent);
  await expect(page.getByText("Use a hex code like #0B5D4B or #0B5.")).toHaveCount(0);
  await expect(primary).not.toHaveAttribute("aria-invalid", "true");
  await expect(primary).toBeFocused();
});

test("long custom protective markings stay editable past preset prefixes and wrap cleanly in the cover preview", async ({ page }) => {
  await page.goto("./#/soc");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Branding/ }).click();

  await page.getByLabel(/^Protective marking/).selectOption("__custom");
  const customInput = page.getByLabel(/^Custom protective marking/);
  await expect(customInput).toBeFocused();

  // Typing a built-in preset prefix must not collapse the custom input mid-typing.
  await customInput.pressSequentially("OFFICIAL: Board only");
  await expect(customInput).toHaveValue("OFFICIAL: Board only");

  const longMarking = "A".repeat(80);
  await customInput.fill(longMarking);
  const previewCard = page.locator("figure");
  await expect(previewCard).toContainText(longMarking);

  const overflow = await previewCard.evaluate((fig, expected) => {
    const markingEl = [...fig.querySelectorAll("div")].find((el) => el.children.length === 0 && el.textContent === expected);
    if (!markingEl) return { found: false, markingOverflow: true, figOverflow: true };
    const figRect = fig.getBoundingClientRect();
    const markRect = markingEl.getBoundingClientRect();
    return {
      found: true,
      markingOverflow: markingEl.scrollWidth > markingEl.clientWidth + 1 || markRect.right > figRect.right + 1,
      figOverflow: fig.scrollWidth > fig.clientWidth + 1,
    };
  }, longMarking);
  expect(overflow).toEqual({ found: true, markingOverflow: false, figOverflow: false });
});
