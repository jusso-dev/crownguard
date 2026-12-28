import { expect, test } from "@playwright/test";

test("every step fits a 390px phone screen without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const noOverflow = async (name: string) => {
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(w, name).toBeLessThanOrEqual(390);
  };
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await noOverflow("start");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await noOverflow("org");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await noOverflow("env");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await noOverflow("jewels");
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await page.getByRole("button", { name: /^Next:/ }).click();
  await page.locator("article[data-question] details").first().click();
  await noOverflow("controls");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await noOverflow("soc intro");
  await page.getByRole("button", { name: "Include SOC maturity in this report" }).click();
  await page.locator("article[data-soc-question] details").first().click();
  await noOverflow("soc");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await noOverflow("review");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await noOverflow("brand");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await noOverflow("report");
});

test("the import cards give their text the full width on a phone, with the button underneath", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stacked = async (card: string, button: string | RegExp) => {
    const region = page.getByRole("region", { name: card });
    const text = (await region.locator("p").first().boundingBox())!;
    const action = (await region.getByRole("button", { name: button }).boundingBox())!;
    expect(text.width, card).toBeGreaterThan(280);
    expect(action.y, card).toBeGreaterThanOrEqual(text.y + text.height);
  };
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  const next = () => page.getByRole("button", { name: /^Next:/ }).click();
  await next();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next();
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next();
  await stacked("Import automated scan results", "Import scan results");
  await next();
  await stacked("Import official SOC-CMM workbook", "Import SOC-CMM (.xlsx)");
});

test("choosing a crown jewel on a phone shows its breakdown, and its risk score fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  const next = () => page.getByRole("button", { name: /^Next:/ }).click();
  await next();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next();
  for (let i = 0; i < 6; i++) {
    await page.getByRole("button", { name: /^Add crown jewel:/ }).nth(i).click();
    await page.getByRole("button", { name: "Save crown jewel" }).click();
  }
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();

  const table = page.getByRole("region", { name: "Crown jewels by risk" });
  expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expect(table.getByText(/^\d+\/25$/).first()).toBeVisible();

  const choice = table.getByRole("button").first();
  await choice.click();
  const heading = page.getByRole("heading", { name: /^Score breakdown and gaps for/ });
  await expect(heading).toBeInViewport({ ratio: 1 });
  // Clear of the sticky header.
  const header = (await page.locator("header").first().boundingBox())!;
  expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height);
});

test("the header and crown jewel cards don't waste a phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  // One row of buttons, still read out in full.
  const y = async (name: string) => (await page.getByRole("banner").getByRole("button", { name, exact: true }).boundingBox())!.y;
  expect(await y("Remove from this browser")).toBe(await y("Save file"));

  await page.getByRole("button", { name: /^Next:/ }).click();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await page.getByRole("button", { name: /^Next:/ }).click();
  const add = page.getByRole("button", { name: "Add crown jewel: Microsoft Entra ID tenant & identity plane" });
  const description = page.getByText(/^The directory that every Microsoft 365/);
  const right = async (l: typeof add) => { const b = (await l.boundingBox())!; return b.x + b.width; };
  expect(await right(description)).toBeGreaterThanOrEqual((await right(add)) - 1);
});
