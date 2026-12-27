import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { encrypt } from "../src/format/crypto";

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

type Saved = { org: { name: string }; jewels: { id: string; name: string; assetType: string }[] };

/** Open a file left on Crown jewels, so the step on screen doesn't change. */
async function open(page: Page, org: string, change: (file: Saved) => object = () => ({})) {
  const file = JSON.parse(readFileSync("e2e/fixtures/schema5.crownguard.json", "utf8")) as Saved;
  file.org.name = org;
  const buffer = Buffer.from(JSON.stringify({ ...file, progress: { step: 2, layout: 9 }, ...change(file) }));
  await page.getByTestId("import-input").setInputFiles({ name: `${org}.crownguard.json`, mimeType: "application/json", buffer });
}

test("opening a file asks, then closes the form with the assessment it belonged to", async ({ page }) => {
  const asked = prompts(page);
  await description(page).fill("Holds patient records");
  await open(page, "Wattle Creek Council");
  await expect.poll(() => asked.messages.length).toBe(1);
  expect(asked.messages[0]).toMatch(/^Open Wattle Creek Council\? .+ Save file leaves out your changes to “.+” until you press Save crown jewel\.$/);
  await expect(description(page)).toHaveValue("Holds patient records");

  asked.accept = true;
  await open(page, "Wattle Creek Council");
  await expect(page).toHaveTitle(/Crown jewels \| Wattle Creek Council/);
  await expect(description(page)).toHaveCount(0);
});

test("opening the same file again, or a newer one read-only, asks about the form alone", async ({ page }) => {
  const asked = prompts(page);
  await page.getByRole("button", { name: "Cancel" }).click();
  asked.accept = true;
  await open(page, "Wattle Creek Council");
  await expect(page).toHaveTitle(/Crown jewels \| Wattle Creek Council/);
  asked.accept = false;
  asked.messages.length = 0;

  await add(page).click();
  await description(page).fill("Holds patient records");
  await open(page, "Wattle Creek Council");
  await expect.poll(() => asked.messages.length).toBe(1);
  await open(page, "Banksia Water", () => ({ schemaVersion: 99 }));
  await page.getByRole("button", { name: "Open read-only" }).click();
  await expect.poll(() => asked.messages.length).toBe(2);
  for (const message of asked.messages) expect(message).toMatch(/^Discard your changes to “/);
  await expect(description(page)).toHaveValue("Holds patient records");
  await expect(page).toHaveTitle(/Wattle Creek Council/);

  asked.accept = true;
  await page.getByRole("button", { name: "Open read-only" }).click();
  await expect(page).toHaveTitle(/Banksia Water/);
});

test("closing one form leaves another protected when a file gave both crown jewels the same id", async ({ page }) => {
  const asked = prompts(page);
  await page.getByRole("button", { name: "Cancel" }).click();
  asked.accept = true;
  await open(page, "Wattle Creek Council", ({ jewels: [first] }) => ({
    jewels: [first, { ...first, name: "Global admins", assetType: "ms-privileged-roles" }],
  }));
  await expect(page).toHaveTitle(/Crown jewels \| Wattle Creek Council/);
  asked.messages.length = 0;
  for (const name of ["Entra ID tenant", "Global admins"]) await page.getByRole("button", { name: `Edit ${name}` }).click();
  await description(page).first().fill("First");
  await description(page).last().fill("Second");
  await page.getByRole("button", { name: "Cancel" }).first().click();
  await expect(description(page)).toHaveCount(1);

  asked.accept = false;
  await steps(page).getByRole("button", { name: /Environment/ }).click();
  await expect.poll(() => asked.messages).toEqual([expect.stringMatching(/^Discard your changes to “Global admins”\?/)]);
  await expect(description(page)).toHaveValue("Second");
});

/** Save as a plain download, not through Chrome's file picker, and read what was saved. */
async function saveFile(page: Page) {
  await page.evaluate(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  return readFileSync((await (await download).path())!, "utf8");
}

test("Save file says when it leaves out a crown jewel being written, until a complete save", async ({ page }) => {
  const notice = page.getByText(/^Saved without your changes to “.+”\. To include them/);

  await description(page).fill("Holds patient records");
  expect(await saveFile(page)).not.toContain("Holds patient records");
  await expect(notice).toBeVisible();
  await expect(description(page)).toHaveValue("Holds patient records");

  await page.getByRole("button", { name: "Save crown jewel" }).click();
  expect(await saveFile(page)).toContain("Holds patient records");
  await expect(notice).toHaveCount(0);
});

test("saving twice while an encrypted file waits keeps its passphrase form", async ({ page }) => {
  await description(page).fill("Holds patient records");
  const buffer = Buffer.from(JSON.stringify(await encrypt("{}", "a-passphrase")));
  await page.getByTestId("import-input").setInputFiles({ name: "locked.crownguard.json", mimeType: "application/json", buffer });
  const passphrase = page.getByLabel("Passphrase for this file");
  await expect(passphrase).toBeVisible();
  await saveFile(page);
  await expect(page.getByText(/^Saved without your changes to/)).toBeVisible();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await saveFile(page);
  await expect(passphrase).toBeVisible();
});
