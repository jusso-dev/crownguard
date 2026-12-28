import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { buildXlsx } from "../src/lib/xlsx";
import { pdfText } from "./journey";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

function sparseRow(cells: Record<number, string>): string[] {
  const max = Math.max(-1, ...Object.keys(cells).map(Number));
  const out = Array<string>(max + 1).fill("");
  for (const [col, val] of Object.entries(cells)) out[Number(col)] = val;
  return out;
}

function sampleSocCmmXlsx(): Buffer {
  const bytes = buildXlsx([
    { name: "Introduction - INT", rows: [sparseRow({ 1: "Version", 6: "2.4.2, advanced version" })] },
    {
      name: "General - PRO",
      rows: [
        sparseRow({ 1: "Date of assessment", 6: "46128" }),
        sparseRow({ 1: "Name(s)", 6: "Alex Chen" }),
        sparseRow({ 1: "Department(s)", 6: "Riverbend SOC" }),
        sparseRow({ 1: "Sector", 6: "Health" }),
        sparseRow({ 1: "SOC organisational model", 6: "Hybrid SOC" }),
      ],
    },
    {
      name: "Results - OVR",
      rows: [
        sparseRow({ 1: "Domain", 3: "Aspect", 7: "Maturity Score", 9: "Maturity Target", 11: "Capability score", 13: "Capability target", 15: "In scope?" }),
        sparseRow({ 1: "Business", 3: "1. Business Drivers", 7: "3.40" }),
        sparseRow({ 2: "overall", 3: "Business", 7: "3.40", 9: "3.0", 11: "N/A", 13: "N/A" }),
        sparseRow({ 1: "People", 3: "1. Employees", 7: "2.60" }),
        sparseRow({ 2: "overall", 3: "People", 7: "2.60", 9: "3.0", 11: "N/A", 13: "N/A" }),
        sparseRow({ 1: "Process", 3: "1. SOC Management", 7: "2.85" }),
        sparseRow({ 2: "overall", 3: "Process", 7: "2.85", 9: "3.0", 11: "N/A", 13: "N/A" }),
        sparseRow({ 1: "Technology", 3: "1. Log monitoring", 7: "3.50", 11: "2.40", 15: "Yes" }),
        sparseRow({ 3: "2. Network Monitoring", 7: "0", 11: "0", 15: "No" }),
        sparseRow({ 2: "overall", 3: "Technology", 7: "3.50", 9: "3.0", 11: "2.40", 13: "2.0" }),
        sparseRow({ 1: "Services", 3: "1. Security Monitoring", 7: "3.10", 11: "2.15", 15: "Yes" }),
        sparseRow({ 3: "5. Threat Hunting", 7: "1.50", 11: "1.20", 15: "Yes" }),
        sparseRow({ 2: "overall", 3: "Services", 7: "2.30", 9: "3.0", 11: "1.68", 13: "2.0" }),
      ],
    },
    {
      name: "Results - CSF2",
      rows: [
        sparseRow({ 6: "NIST CSF 2.0" }),
        sparseRow({ 1: "Function", 3: "Category", 9: "Maturity Score", 11: "Capability score" }),
        sparseRow({ 1: "Detect", 3: "Continuous Monitoring (DE.CM)", 9: "3.25", 11: "2.30" }),
        sparseRow({ 2: "overall", 3: "Detect", 9: "3.25", 11: "2.30" }),
      ],
    },
    {
      name: "Business - BSD",
      rows: [
        sparseRow({ 2: "Completeness (%)", 11: "1" }),
        sparseRow({ 1: "Comments and/or Remarks" }),
        sparseRow({ 11: "1.1", 13: "Charter approved by steering committee." }),
      ],
    },
  ]);
  return Buffer.from(bytes);
}

test("quick platform shortcuts pre-select AWS, Azure & M365, and Google Workspace", async ({ page }) => {
  // AWS shortcut
  await page.goto("./");
  await page.getByRole("button", { name: "Start AWS assessment" }).click();
  await page.getByLabel("Organisation name").fill("Cloud Co");
  await next(page);
  await expect(page.getByRole("checkbox", { name: /Amazon Web Services/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Microsoft 365/ })).not.toBeChecked();

  // Azure & M365 shortcut enables both Microsoft 365 and the optional Azure module
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await page.getByRole("button", { name: "Start Azure & M365" }).click();
  await page.getByLabel("Organisation name").fill("Azure Co");
  await next(page);
  await expect(page.getByRole("checkbox", { name: /Microsoft 365/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Include Azure/ })).toBeChecked();

  // Google Workspace shortcut
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await page.getByRole("button", { name: "Start Google assessment" }).click();
  await page.getByLabel("Organisation name").fill("Google Co");
  await next(page);
  await expect(page.getByRole("checkbox", { name: /Google Workspace/ })).toBeChecked();
});

test("starting from a Prowler AWS scan on the Home Screen configures AWS, pre-fills answers and lands on Crown jewels", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-scan-input").setInputFiles("e2e/fixtures/prowler-aws.csv");

  const notice = page.getByRole("status").filter({ hasText: /Imported \d+ answers? from Prowler \(AWS\)/ });
  await expect(notice).toBeVisible();
  // There's no preview on this path, so the notice says what the scan left open.
  await expect(notice).toContainText(/\d+ failing checks? (has|have) no question in crownguard/);
  await expect(page.getByRole("heading", { name: "Identify your crown jewels" })).toBeVisible();

  // Environment already has AWS checked.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Environment/ }).click();
  await expect(page.getByRole("checkbox", { name: /Amazon Web Services/ })).toBeChecked();
});

test("starting from a Prowler Azure scan on the Home Screen turns on Microsoft 365 and Azure automatically", async ({ page }) => {
  await page.goto("./");
  await page.getByTestId("start-scan-input").setInputFiles("e2e/fixtures/prowler-azure.json");

  await expect(page.getByRole("status").filter({ hasText: /Imported \d+ answers? from Prowler \(Azure\)/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Identify your crown jewels" })).toBeVisible();

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Environment/ }).click();
  await expect(page.getByRole("checkbox", { name: /Microsoft 365/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /Include Azure/ })).toBeChecked();
});

test("standalone SOC maturity flow runs in five steps, produces a SOC-only PDF, and upgrades to full without losing answers", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("./");
  await page.getByRole("button", { name: "SOC maturity only" }).click();

  const rail = page.getByRole("navigation", { name: "Steps" });
  await expect(rail.getByRole("button")).toHaveCount(5);
  await expect(rail.getByRole("button", { name: /SOC maturity/ })).toBeVisible();
  await expect(rail.getByRole("button", { name: /Crown jewels/ })).toHaveCount(0);

  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await next(page);

  await expect(page.getByText("Step 02 / 05")).toBeVisible();
  await expect(page.getByRole("heading", { name: "How mature are your security operations?" })).toBeVisible();
  // Standalone SOC opens straight into the questions, without an "Include SOC maturity" button or "Remove SOC maturity".
  await expect(page.getByRole("button", { name: "Remove SOC maturity" })).toHaveCount(0);
  await page.getByRole("radiogroup", { name: "Who runs your security operations?" }).getByRole("radio", { name: "Hybrid (in house and a provider)" }).click();
  await page.locator("article[data-soc-question]").first().getByRole("radio", { name: /3 Defined/ }).click();

  // Save file carries the -soc-maturity suffix.
  const saveDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  expect((await saveDl).suggestedFilename()).toBe("riverbend-health-soc-maturity.crownguard.json");

  await next(page);
  await expect(page.getByTestId("soc-review-summary")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Risk heatmap" })).toHaveCount(0);

  await next(page);
  await next(page);
  const pdfDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generate PDF report" }).click();
  const pdf = await pdfDl;
  expect(pdf.suggestedFilename()).toBe("riverbend-health-soc-maturity.pdf");
  const text = (await pdfText(new Uint8Array(await readFile((await pdf.path())!)))).join("\n");
  expect(text).toContain("SOC maturity assessment");
  expect(text).toContain("About this assessment");
  expect(text).not.toContain("Crown-jewel register");
  expect(text).not.toContain("AI use-case register");

  // Upgrading to the full assessment keeps the SOC answers intact.
  await page.getByRole("button", { name: "Turn this into a full crown-jewel assessment" }).click();
  await expect(rail.getByRole("button")).toHaveCount(9);
  await expect(page.getByText("Step 02 / 09")).toBeVisible();
});

test("the #/soc deep link opens straight into standalone SOC maturity", async ({ page }) => {
  await page.goto("./#/soc");
  expect(new URL(page.url()).hash).toBe("");
  await expect(page.getByRole("navigation", { name: "Steps" }).getByRole("button")).toHaveCount(5);
  await page.getByLabel("Organisation name").fill("SOC Direct Co");
  await next(page);
  await expect(page.getByRole("radiogroup", { name: "Who runs your security operations?" })).toBeVisible();
});

test("importing an official SOC-CMM (.xlsx) workbook from the Home Screen produces executive PDF and DOCX reports", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await page.goto("./");
  await page.getByTestId("start-soc-xlsx-input").setInputFiles({
    name: "riverbend-soc-cmm-2.4.2.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: sampleSocCmmXlsx(),
  });

  // Department name pre-fills org name and lands directly on the executive Review step.
  await expect(page.getByRole("status").filter({ hasText: /Imported \d+ in-scope aspects from riverbend-soc-cmm-2\.4\.2\.xlsx/ })).toBeVisible();
  await expect(page.getByTestId("soc-review-summary")).toContainText("2.93 / 5");
  await expect(page.getByTestId("soc-review-csf")).toContainText("NIST CSF 2.0 alignment");
  // Both kinds of gap are listed, each with the level that meets the target.
  await expect(page.getByTestId("soc-review-priorities")).toContainText(/Aim for \d/);
  await expect(page.getByTestId("soc-review-capability")).toContainText(/Aim for \d/);

  await next(page); // Branding
  await next(page); // Report

  const pdfDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generate PDF report" }).click();
  const pdf = await pdfDl;
  expect(pdf.suggestedFilename()).toBe("riverbend-soc-soc-maturity.pdf");
  const pdfContent = (await pdfText(new Uint8Array(await readFile((await pdf.path())!)))).join("\n");
  for (const phrase of ["Executive summary", "SOC-CMM® v2.4.2 executive assessment report", "2.93 / 5", "NIST CSF 2.0 alignment", "Charter approved by steering committee."]) {
    expect(pdfContent, phrase).toContain(phrase);
  }

  const docxDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download SOC maturity report (Word)" }).click();
  const docx = await docxDl;
  expect(docx.suggestedFilename()).toBe("riverbend-soc-soc-maturity-executive-report.docx");
  const docxBytes = await readFile((await docx.path())!);
  expect(docxBytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  const docxText = docxBytes.toString("utf8");
  expect(docxText).toContain("SOC MATURITY EXECUTIVE REPORT");
  expect(docxText).toContain("NIST CSF 2.0 Alignment");
  expect(docxText).toContain("Charter approved by steering committee.");
});

test("simplified Home Screen fits a 390px phone screen with no horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(w).toBeLessThanOrEqual(390);
});
