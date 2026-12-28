import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { encrypt } from "../src/format/crypto";
import { pdfText } from "./journey";
import { sampleSocCmmXlsx } from "../src/imports/socCmmSample";

const axeTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const workbook = (name: string, over: Parameters<typeof sampleSocCmmXlsx>[0]) => ({ name, mimeType: XLSX, buffer: sampleSocCmmXlsx(over) });
const json = (name: string, data: unknown) => ({ name, mimeType: "application/json", buffer: Buffer.from(typeof data === "string" ? data : JSON.stringify(data)) });

const heading = (page: Page) => page.getByRole("heading", { level: 1, name: "Combine SOC-CMM assessments" });
const addFiles = (page: Page, files: ReturnType<typeof workbook>[]) => page.getByTestId("soc-group-input").setInputFiles(files);

async function download(page: Page, button: string) {
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  const file = await waiting;
  return { name: file.suggestedFilename(), bytes: await readFile((await file.path())!) };
}

test("two workbooks become one executive report, with the context written for each", async ({ page }) => {
  test.slow();
  await page.goto("./");
  await page.getByRole("button", { name: "Combine several in one report" }).click();
  await expect(heading(page)).toBeFocused();
  // The header's file buttons act on an assessment, and none is open here.
  await expect(page.getByRole("button", { name: "Save file" })).toBeHidden();

  await addFiles(page, [workbook("sydney.xlsx", { department: "Sydney SOC", people: "3.60" }), workbook("perth.xlsx", { department: "Perth SOC", people: "1.20" })]);
  await expect(page.getByRole("heading", { name: "Assessments (2)" })).toBeVisible();
  await expect(page.getByLabel("Name in the report").first()).toHaveValue("Sydney SOC");
  await expect(page.getByLabel("Date assessed").first()).toHaveValue("2026-04-16");
  await page.getByLabel(/^Context/).nth(1).fill("Two analysts left during the assessment.");
  await page.getByLabel(/^Introduction for the reader/).fill("Decide where next year's uplift funding goes.");
  await expect(page.getByLabel("Organisation")).toHaveValue("");
  await page.getByLabel("Organisation").fill("Riverbend Health");

  const preview = page.getByTestId("soc-group-preview");
  await expect(preview).toContainText("They differ most in People (2.40 apart), where Sydney SOC scores highest");
  await expect(preview.getByRole("row", { name: /Perth SOC/ })).toContainText("1.20 (below target)");

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes[0].target.join(" ")}`)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });

  const pdf = await download(page, "Download PDF");
  expect(pdf.name).toMatch(/^riverbend-health-soc-comparison-report-\d{4}-\d{2}-\d{2}\.pdf$/);
  const text = (await pdfText(new Uint8Array(pdf.bytes))).join("\n").replace(/\s+/g, " ");
  for (const phrase of ["Decide where next year's uplift funding goes.", "Two analysts left during the assessment.", "Domains side by side", "Sydney SOC", "Perth SOC"]) expect(text, phrase).toContain(phrase);

  const word = await download(page, "Download Word (.docx)");
  expect(word.name).toMatch(/\.docx$/);
  expect(word.bytes.toString("utf8")).toContain("Two analysts left during the assessment.");
});

test("a saved set reopens as it was left, and holds no crown jewels from the files it came from", async ({ page }) => {
  await page.goto("./#/soc-report");
  await expect(heading(page)).toBeVisible();
  const full = JSON.parse(await readFile("e2e/fixtures/schema5.crownguard.json", "utf8"));
  const jewel = full.jewels[0].name as string;
  await addFiles(page, [json("full.crownguard.json", full), workbook("perth.xlsx", { department: "Perth SOC" })]);
  await expect(page.getByRole("heading", { name: "Assessments (2)" })).toBeVisible();
  await page.getByRole("radio", { name: /One SOC over time/ }).click();
  await page.getByLabel("Name in the report").first().fill("November 2026");
  // Without a date it can't say what came first, so it asks instead of guessing.
  await page.getByLabel("Date assessed").first().fill("");
  await expect(page.getByText("To show change over time, add the date assessed for November 2026.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeDisabled();
  await page.getByLabel("Date assessed").first().fill("2026-11-05");
  const set = await download(page, "Save this set");
  expect(set.name).toMatch(/-soc-comparison-set-.*\.json$/);
  expect(set.bytes.toString("utf8")).not.toContain(jewel);

  // Saved, so there's nothing to warn about.
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.getByRole("heading", { name: "Assessments (0)" })).toBeVisible();
  await addFiles(page, [json(set.name, set.bytes.toString("utf8"))]);
  await expect(page.getByLabel("Name in the report").first()).toHaveValue("November 2026");
  await expect(page.getByRole("radio", { name: /One SOC over time/ })).toBeChecked();
  await expect(page.getByTestId("soc-group-preview")).toContainText("These assessments were scored in different ways, so this report can't say whether maturity rose or fell.");
});

test("files that can't be used are named, and a protected one asks for its passphrase", async ({ page }) => {
  await page.goto("./#/soc-report");
  const plain = JSON.parse(await readFile("e2e/fixtures/schema5.crownguard.json", "utf8"));
  const locked = await encrypt(JSON.stringify(plain), "correct horse");
  // Two teams can send files with the same name.
  const second = await encrypt(JSON.stringify({ ...plain, org: { ...plain.org, name: "Second Team" } }), "battery staple");
  await addFiles(page, [json("no-soc.crownguard.json", { ...plain, soc: undefined }), json("notes.json", "not json"), json("locked.crownguard.json", locked), json("locked.crownguard.json", second)]);
  await expect(page.getByRole("alert")).toContainText("Couldn't add no-soc.crownguard.json: it has no SOC maturity answers.");
  await expect(page.getByRole("alert")).toContainText("Couldn't add notes.json: it isn't a crownguard assessment or a SOC-CMM workbook.");

  const field = page.getByLabel("Passphrase for locked.crownguard.json");
  await field.fill("wrong");
  await page.getByRole("button", { name: "Unlock and add" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /passphrase/i })).toBeVisible();
  await field.fill("correct horse");
  await page.getByRole("button", { name: "Unlock and add" }).click();
  await expect(page.getByRole("heading", { name: "Assessments (1)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeDisabled();
  await expect(page.getByText("The set isn't encrypted, even if a file it came from is")).toBeVisible();
  await expect(field).toHaveValue("");
  await field.fill("battery staple");
  await page.getByRole("button", { name: "Unlock and add" }).click();
  await expect(page.getByRole("heading", { name: "Assessments (2)" })).toBeVisible();
  await expect(field).toHaveCount(0);

  // The same results again would count one SOC twice.
  await addFiles(page, [json("again.crownguard.json", plain)]);
  await expect(page.getByRole("alert")).toContainText("Couldn't add again.crownguard.json: it's already in the report.");
});

test("the Report step starts a combined report with the open assessment, and Back returns to it", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-soc-xlsx-input").setInputFiles(workbook("sydney.xlsx", { department: "Sydney SOC" }));
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  await page.getByRole("button", { name: "Combine with other SOC-CMM assessments" }).click();
  await expect(heading(page)).toBeFocused();
  await expect(page.getByLabel("Name in the report")).toHaveValue("Sydney SOC");
  await expect(page.getByText("Add at least one more to compare it with.")).toBeVisible();
  // Removing it asks once there's writing to lose.
  await page.getByLabel(/^Context/).fill("Runs around the clock.");
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Remove Sydney SOC" }).click();
  await expect(page.getByLabel(/^Context/)).toHaveValue("Runs around the clock.");
  await page.getByRole("button", { name: "← Back" }).click();
  await expect(page.getByRole("heading", { name: "Download your executive SOC report" })).toBeVisible();
  // The unsaved report is still protected from here.
  const prevented = await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  expect(prevented).toBe(true);
});
