import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { buildXlsx } from "../src/lib/xlsx";

const next = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /^Next:/ }).click();

test.use({ reducedMotion: "reduce" });

function sparseRow(cells: Record<number, string>): string[] {
  const max = Math.max(-1, ...Object.keys(cells).map(Number));
  const out = Array<string>(max + 1).fill("");
  for (const [col, val] of Object.entries(cells)) out[Number(col)] = val;
  return out;
}

function makeSocCmmXlsx(): Buffer {
  return Buffer.from(
    buildXlsx([
      { name: "Introduction - INT", rows: [sparseRow({ 1: "Version", 6: "2.4.2, advanced version" })] },
      {
        name: "General - PRO",
        rows: [
          sparseRow({ 1: "Department(s)", 6: "Riverbend Cyber Operations" }),
          sparseRow({ 1: "Sector", 6: "Energy & Utilities" }),
          sparseRow({ 1: "Name(s)", 6: "Alex Chen" }),
          sparseRow({ 1: "SOC organisational model", 6: "Hybrid SOC" }),
        ],
      },
      {
        name: "Results - OVR",
        rows: [
          sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
          sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "3.42" }),
          sparseRow({ 2: "overall", 3: "Business", 7: "3.42", 9: "3.0" }),
          sparseRow({ 1: "Technology", 3: "1. Log monitoring", 7: "2.95", 11: "2.15", 15: "Yes" }),
          sparseRow({ 3: "2. Network Monitoring", 7: "0", 11: "0", 15: "No" }),
          sparseRow({ 2: "overall", 3: "Technology", 7: "2.95", 9: "3.0", 11: "2.15", 13: "2.0" }),
        ],
      },
      {
        name: "Results - CSF2",
        rows: [
          sparseRow({ 6: "NIST CSF 2.0" }),
          sparseRow({ 1: "Function", 3: "Category", 9: "Maturity Score", 11: "Capability score" }),
          sparseRow({ 1: "Detect", 3: "Continuous Monitoring (DE.CM)", 9: "3.15", 11: "2.35" }),
          sparseRow({ 2: "overall", 3: "Detect", 9: "3.15", 11: "2.35" }),
        ],
      },
      {
        name: "Business - BSD",
        rows: [
          sparseRow({ 2: "Completeness (%)", 11: "92%" }),
          sparseRow({ 1: "Comments and/or Remarks" }),
          sparseRow({ 11: "1.1", 13: "Executive charter reviewed annually." }),
        ],
      },
    ]),
  );
}

test("SOC maturity answers work like radio buttons from the keyboard, and each step keeps its own place", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await next(page);
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  // Controls: open a later section, then move on.
  const sections = page.getByRole("button", { name: /\d+\/\d+$/ });
  await sections.nth(1).click();
  const controlsSection = (await sections.nth(1).textContent())!.replace(/\d+\/\d+$/, "").trim();
  await next(page);

  await page.getByRole("button", { name: "Include SOC maturity in this report" }).click();
  // Focus lands on the first question of the step.
  await expect(page.getByRole("radiogroup", { name: "Who runs your security operations?" }).getByRole("radio").first()).toBeFocused();

  const group = page.locator("article[data-soc-question]").first().getByRole("radiogroup");
  await group.getByRole("radio", { name: /^1 / }).click();
  await page.keyboard.press("ArrowDown");
  await expect(group.getByRole("radio", { name: /^2 / })).toBeFocused();
  await expect(group.getByRole("radio", { name: /^2 / })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("End");
  await expect(group.getByRole("radio", { name: "Unknown" })).toHaveAttribute("aria-checked", "true");
  // Only the checked option is a tab stop.
  await expect(group.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);

  // Pick another SOC domain, go back to Controls: it reopens the section left there.
  await page.getByRole("navigation", { name: "SOC maturity domains" }).getByRole("button", { name: /^People/ }).click();
  await page.getByRole("button", { name: /Back$/ }).click();
  await expect(page.getByRole("button", { name: new RegExp(`^${controlsSection}`) })).toHaveAttribute("aria-current", "true");
  await next(page);
  await expect(page.getByRole("heading", { level: 2, name: "People" })).toBeVisible();

  // Filter to unanswered SOC questions: answering keeps the active card mounted until focus leaves it.
  const socFilter = page.getByTestId("soc-filter");
  await socFilter.getByRole("button", { name: /^Unanswered/ }).click();
  const firstPeopleCard = page.locator("article[data-soc-question]").first();
  const firstId = await firstPeopleCard.getAttribute("data-soc-question");
  const initialCount = await page.locator("article[data-soc-question]").count();
  await firstPeopleCard.getByRole("radio", { name: /^2 / }).click();
  await expect(page.locator(`article[data-soc-question="${firstId}"]`)).toBeVisible();
  await socFilter.getByRole("button", { name: /^Unanswered/ }).focus();
  await expect(page.locator(`article[data-soc-question="${firstId}"]`)).toHaveCount(0);
  await expect(page.locator("article[data-soc-question]")).toHaveCount(initialCount - 1);
});

test("importing an official SOC-CMM workbook keeps custom sector, exact scores and exports an offline Word (.docx) report", async ({ page, baseURL }) => {
  const external: string[] = [];
  const origin = new URL(baseURL!).origin;
  page.on("request", (req) => {
    const url = req.url();
    if (!url.startsWith("data:") && !url.startsWith("blob:") && new URL(url).origin !== origin) external.push(url);
  });

  await page.goto("./#/soc");
  await page.getByLabel("Organisation name").fill("Riverbend Energy");
  await next(page);

  await page.getByTestId("soc-xlsx-input").setInputFiles({
    name: "riverbend-soc-cmm-2.4.2.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: makeSocCmmXlsx(),
  });

  const summary = page.getByTestId("soc-workbook-summary");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("riverbend-soc-cmm-2.4.2.xlsx");
  await expect(summary).toContainText("3.42 / 5");
  await expect(summary).toContainText("2.95 / 5");
  await expect(summary).toContainText("NIST CSF 2.0 alignment included");
  await expect(summary).toContainText("1 assessor comment");

  const details = summary.getByTestId("soc-workbook-details");
  await details.locator("summary").click();
  await expect(details).toContainText("Business Drivers");
  await expect(details).toContainText("Out of scope");
  await expect(details).toContainText("Executive charter reviewed annually.");

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations).toEqual([]);

  // Custom sector imported from General - PRO stays visibly selected on the Organisation step.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Organisation/ }).click();
  await expect(page.getByLabel("Sector")).toHaveValue("Energy & Utilities");

  // Navigate to Report and export the editable executive Word (.docx) report.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SOC maturity report (Word)" }).click();
  const download = await dl;
  await expect(page.getByRole("status").filter({ hasText: /SOC maturity report downloaded/ })).toBeVisible();
  expect(download.suggestedFilename()).toBe("riverbend-energy-soc-maturity-executive-report.docx");
  const bytes = await readFile((await download.path())!);
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  const xml = bytes.toString("utf8");
  expect(xml).toContain("word/document.xml");
  expect(xml).toContain("riverbend-soc-cmm-2.4.2.xlsx");
  expect(xml).toContain("3.42");
  expect(xml).toContain("Executive charter reviewed annually.");

  const csvDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SOC scores (CSV)" }).click();
  const csvDownload = await csvDl;
  await expect(page.getByRole("status").filter({ hasText: /SOC maturity CSV downloaded/ })).toBeVisible();
  expect(csvDownload.suggestedFilename()).toMatch(/^riverbend-energy-soc-maturity-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvText = await readFile((await csvDownload.path())!, "utf8");
  expect(csvText.startsWith("\uFEFFDomain,Aspect,Scope,")).toBe(true);
  expect(csvText).toContain("Business Drivers");
  expect(csvText).toContain("Executive charter reviewed annually.");

  const xlsxDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SOC workbook (XLSX)" }).click();
  const xlsxDownload = await xlsxDl;
  await expect(page.getByRole("status").filter({ hasText: /SOC maturity XLSX downloaded/ })).toBeVisible();
  expect(xlsxDownload.suggestedFilename()).toMatch(/^riverbend-energy-soc-maturity-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsxBytes = await readFile((await xlsxDownload.path())!);
  expect(xlsxBytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  const xlsxText = xlsxBytes.toString("utf8");
  expect(xlsxText).toContain("Aspect profile");
  expect(xlsxText).toContain("NIST CSF alignment");

  const reportAxe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(reportAxe.violations).toEqual([]);
  expect(external).toEqual([]);
});

test("an imported SOC-CMM workbook inside a full crown-jewel assessment shows exact workbook metadata on Review and Report", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await next(page);
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  await next(page);

  await page.getByTestId("soc-xlsx-input").setInputFiles({
    name: "riverbend-full-soc.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: makeSocCmmXlsx(),
  });
  await expect(page.getByTestId("soc-workbook-summary")).toContainText("riverbend-full-soc.xlsx");

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  const socCard = page.getByTestId("soc-card");
  await expect(socCard).toContainText("SOC maturity assessment");
  await expect(socCard).toContainText("Imported from riverbend-full-soc.xlsx (SOC-CMM v2.4.2, advanced version)");
  await expect(socCard).toContainText("3.42 of 5");
  await expect(socCard).toContainText("2.95 of 5");
  await expect(socCard).not.toContainText("0 of 37 answered");

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  await expect(page.getByText("3.19 / 5 (imported workbook)")).toBeVisible();
});

test("importing a SOC-CMM workbook asks before replacing answers entered by hand", async ({ page }) => {
  const asked: string[] = [];
  let accept = false;
  page.on("dialog", (d) => {
    asked.push(d.message());
    void (accept ? d.accept() : d.dismiss());
  });
  const importWorkbook = () =>
    page.getByTestId("soc-xlsx-input").setInputFiles({
      name: "riverbend.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: makeSocCmmXlsx(),
    });
  await page.goto("./#/soc");
  await page.getByLabel("Organisation name").fill("Riverbend Energy");
  await next(page);
  const answer = page.locator("article[data-soc-question]").first().getByRole("radio", { name: /^1 / });
  await answer.click();

  await importWorkbook();
  await expect.poll(() => asked).toEqual([
    "Import riverbend.xlsx? It will replace the 1 answer you entered for SOC maturity. Choose Cancel to keep them.",
  ]);
  await expect(answer).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("soc-workbook-summary")).toHaveCount(0);

  accept = true;
  await importWorkbook();
  await expect(page.getByTestId("soc-workbook-summary")).toContainText("riverbend.xlsx");
  // Another workbook replaces the imported one, which is still in its own file.
  await importWorkbook();
  await expect(page.getByText(/^Imported \d+ in-scope aspects from riverbend\.xlsx/)).toBeVisible();
  expect(asked).toHaveLength(2);
});
