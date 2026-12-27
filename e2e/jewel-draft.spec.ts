import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const description = (page: Page) => page.getByLabel("What is it and why does it matter?");
const steps = (page: Page) => page.getByRole("navigation", { name: "Steps" });
const add = (page: Page) => page.getByRole("button", { name: /^Add crown jewel:/ }).first();

/** Every prompt shown, each answered with whatever `accept` holds at the time. */
function prompts(page: Page) {
  const seen = { messages: [] as string[], types: [] as string[], accept: false };
  page.on("dialog", (d) => {
    seen.messages.push(d.message());
    seen.types.push(d.type());
    void (seen.accept ? d.accept() : d.dismiss());
  });
  return seen;
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("button", { name: /^Next:/ }).click();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).first().check();
  await page.getByRole("button", { name: /^Next:/ }).click();
  await add(page).click();
});

test("Escape, another form and another step ask before losing a crown jewel being written", async ({ page }) => {
  const asked = prompts(page);
  await description(page).fill("Holds patient records");

  await description(page).press("Escape");
  await expect.poll(() => asked.messages.length).toBe(1);
  expect(asked.messages[0]).toMatch(/^Discard your changes to “.+”\? They haven't been saved\./);
  await add(page).click();
  await expect.poll(() => asked.messages.length).toBe(2);
  await steps(page).getByRole("button", { name: /Environment/ }).click();
  await expect.poll(() => asked.messages.length).toBe(3);
  await expect(page).toHaveTitle(/Crown jewels/);
  await expect(description(page)).toHaveValue("Holds patient records");

  asked.accept = true;
  await steps(page).getByRole("button", { name: /Environment/ }).click();
  await expect(page).toHaveTitle(/Environment/);
  expect(asked.messages).toHaveLength(4);
});

test("closing the tab warns while a crown jewel is being written", async ({ page }) => {
  const asked = prompts(page);
  await description(page).fill("Holds patient records");
  await page.evaluate(() => setTimeout(() => location.reload()));
  await expect.poll(() => asked.types).toEqual(["beforeunload"]);
  await expect(description(page)).toHaveValue("Holds patient records");
});

test("nothing is asked when there is nothing to lose, or after Cancel", async ({ page }) => {
  const asked = prompts(page);
  await description(page).press("Escape");
  await expect(description(page)).toHaveCount(0);

  await add(page).click();
  await description(page).fill("Changed my mind");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(description(page)).toHaveCount(0);

  await add(page).click();
  await description(page).fill("Holds patient records");
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await steps(page).getByRole("button", { name: /Environment/ }).click();
  await expect(page).toHaveTitle(/Environment/);
  expect(asked.messages).toEqual([]);
});

test("opening a file asks, then closes the form with the assessment it belonged to", async ({ page }) => {
  const asked = prompts(page);
  await description(page).fill("Holds patient records");
  const file = JSON.parse(readFileSync("e2e/fixtures/schema5.crownguard.json", "utf8")) as { org: { name: string } };
  file.org.name = "Wattle Creek Council";
  // Left on Crown jewels too, so the step on screen doesn't change.
  const buffer = Buffer.from(JSON.stringify({ ...file, progress: { step: 2, layout: 9 } }));
  const open = () =>
    page.getByTestId("import-input").setInputFiles({ name: "wattle.crownguard.json", mimeType: "application/json", buffer });

  await open();
  await expect.poll(() => asked.messages.length).toBe(1);
  await expect(description(page)).toHaveValue("Holds patient records");

  asked.accept = true;
  await open();
  await expect(page).toHaveTitle(/Crown jewels \| Wattle Creek Council/);
  await expect(description(page)).toHaveCount(0);
});
