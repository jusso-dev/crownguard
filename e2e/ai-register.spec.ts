import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { expectReport, runJourney } from "./journey";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

async function toAiStep(page: Page) {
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
  await next(page);
  await expect(page.getByRole("heading", { name: "Which AI tools and agents do you use?" })).toBeVisible();
}

test("Microsoft 365 journey with an AI register adds a labelled register section to the PDF", async ({ page }) => {
  const pages = await runJourney(page, "Microsoft 365", { ai: true });
  expectReport(pages);
  const all = pages.join("\n");
  for (const phrase of [
    "AI use-case register",
    "Optional AI use-case register: 4 use cases",
    "3 of these entries are example data",
    "Microsoft 365 Copilot",
    "Priya Natarajan",
    "Example: Grant application triage agent",
    "Key dates",
    "Where the sources are unclear",
    "Digital Transformation Agency",
  ])
    expect(all, phrase).toContain(phrase);
});

test("the agent questions follow the oversight model, and suggested exposures change the crown jewel", async ({ page }) => {
  await toAiStep(page);
  await page.getByRole("button", { name: "Start an AI use-case register" }).click();
  await expect(page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" })).toBeFocused();
  await page.getByRole("button", { name: "Add AI use case: Third-party AI connector or OAuth app" }).click();
  const entry = page.locator("[data-ai-entry]");
  await expect(entry.getByRole("heading", { level: 2 })).toBeFocused();
  const questions = entry.locator("article[data-ai-question]");

  await entry.getByRole("radiogroup", { name: "Oversight model" }).getByRole("radio", { name: "Gives output only" }).click();
  await expect(entry.locator('[data-ai-question="AIR-OFF-001"]')).toHaveCount(0);
  const assistantCount = await questions.count();
  await entry.getByRole("radiogroup", { name: "Oversight model" }).getByRole("radio", { name: /^Acts under supervision/ }).click();
  await expect(entry.locator('[data-ai-question="AIR-OFF-001"]')).toHaveCount(1);
  expect(await questions.count()).toBeGreaterThan(assistantCount);

  await entry.getByRole("checkbox", { name: /^None of these/ }).check({ force: true });
  await expect(page.getByTestId("ai-scope")).toContainText("Not in scope");

  // Link the crown jewel, then tick the exposure the register suggests.
  const jewel = entry.getByRole("group", { name: /Crown jewels it can reach/ }).getByRole("checkbox").first();
  await jewel.check({ force: true });
  const tick = page.getByTestId("ai-exposures").getByRole("button").first();
  await expect(tick).toBeVisible();
  const before = await page.getByTestId("ai-exposures").getByRole("button").count();
  await tick.click();
  await expect(page.getByTestId("ai-exposures").getByRole("button")).toHaveCount(before - 1);

  // N/A needs a reason, like the Controls step.
  const first = questions.first();
  await first.getByRole("radio", { name: "N/A", exact: true }).click();
  await expect(first.getByText("reason needed")).toBeVisible();
  await first.getByLabel(/Why doesn't this apply/).fill("Covered by the vendor's own owner.");
  await expect(first.getByText("✓ answered")).toBeVisible();
});

test("example entries are labelled, export to CSV and XLSX, and come out in one step", async ({ page }) => {
  await toAiStep(page);
  await page.getByRole("button", { name: "Load example entries" }).click();
  await expect(page.getByRole("note")).toContainText("Example data.");
  await expect(page.getByTestId("ai-summary")).toContainText("3");
  await expect(page.locator("[data-ai-entry]").getByText("Example", { exact: true })).toBeVisible();

  const csvDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = await csvDownload;
  expect(csv.suggestedFilename()).toMatch(/^riverbend-health-ai-use-case-register-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = (await readFile(await csv.path())).toString("utf8");
  expect(text.startsWith("\uFEFFUse case name,Agency identifier (reference number),Description,AI technology type,Lifecycle stage")).toBe(true);
  expect(text.split("\r\n").filter(Boolean)).toHaveLength(4);
  expect(text).toContain("Yes: example data, not a real use case");
  await expect(page.getByRole("status").filter({ hasText: /AI register CSV downloaded/ })).toBeVisible();

  const xlsxDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download XLSX" }).click();
  const xlsx = await xlsxDownload;
  expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
  const bytes = await readFile(await xlsx.path());
  expect(bytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  expect(bytes.includes(Buffer.from("xl/worksheets/sheet2.xml"))).toBe(true);
  await expect(page.getByRole("status").filter({ hasText: /AI register XLSX downloaded/ })).toBeVisible();

  await page.getByRole("button", { name: "Remove example entries" }).click();
  await expect(page.getByRole("note")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeDisabled();
});

test("the register's dates and DTA share clock survive entry edits and a save and reopen", async ({ page }) => {
  // Use the download fallback rather than the browser's native save dialog, which can't be driven from a test.
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  await toAiStep(page);
  await page.getByRole("button", { name: "Start an AI use-case register" }).click();
  const share = page.getByTestId("ai-share");
  const dates = page.getByTestId("ai-register-dates");

  // Starting the register records today's date, so the clock starts without anyone having to type it in.
  const today = new Date().toISOString().slice(0, 10);
  await expect(dates.getByLabel("Register created")).toHaveValue(today);
  await expect(share).toContainText("Next share with the DTA due");
  await expect(share).toContainText("counted from the register's creation");

  await dates.getByLabel("Register created").fill("2025-12-01");
  await expect(share).toContainText("Next share with the DTA due 1 June 2026");
  await expect(share).toContainText("counted from the register's creation");
  await expect(share).toContainText("overdue");

  // Pick the 1st of the current UTC month so "6 months later" stays in the future regardless of when CI runs.
  const now = new Date();
  const sharedIso = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
  const dueText = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 6, 1)).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  await dates.getByLabel("Last shared with the DTA").fill(sharedIso);
  await expect(share).toContainText(`Next share with the DTA due ${dueText}`);
  await expect(share).toContainText("counted from the last share");
  await expect(share).not.toContainText("overdue");

  await dates.getByLabel("Worked-out dates confirmed by").fill("the accountable official");
  await dates.getByLabel("and confirmed on").fill("2026-09-15");

  await page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" }).click();
  const entry = page.locator("[data-ai-entry]");
  await entry.getByLabel("Use case name").fill("Agency Copilot");
  const question = entry.locator("article[data-ai-question]").first();
  await question.getByRole("radio", { name: "N/A", exact: true }).click();
  await question.getByLabel(/Why doesn't this apply/).fill("Covered by the service owner.");
  await expect(dates.getByLabel("Register created")).toHaveValue("2025-12-01");
  await expect(share).toContainText(`Next share with the DTA due ${dueText}`);

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const file = await (await dl).path();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Remove from this browser" }).click();
  await page.getByTestId("import-input").setInputFiles(file);
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /AI register/ }).click();

  const reopened = page.getByTestId("ai-register-dates");
  await expect(reopened.getByLabel("Register created")).toHaveValue("2025-12-01");
  await expect(reopened.getByLabel("Last shared with the DTA")).toHaveValue(sharedIso);
  await expect(reopened.getByLabel("Worked-out dates confirmed by")).toHaveValue("the accountable official");
  await expect(reopened.getByLabel("and confirmed on")).toHaveValue("2026-09-15");
  await expect(page.locator("[data-ai-entry]").getByLabel("Use case name")).toHaveValue("Agency Copilot");
  await expect(page.locator("article[data-ai-question]").first().getByLabel(/Why doesn't this apply/)).toHaveValue("Covered by the service owner.");
});

test("warns when one product is registered both whole and in parts", async ({ page }) => {
  await toAiStep(page);
  await page.getByRole("button", { name: "Start an AI use-case register" }).click();
  const entry = page.locator("[data-ai-entry]");
  await page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" }).click();
  await page.getByRole("button", { name: "+ Add a use case" }).click();
  await page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" }).click();
  await entry.getByLabel("Use case name").fill("Copilot in Word");
  await expect(page.getByText(/registered both on its own/)).toHaveCount(0);
  await entry.getByLabel("Grouped under").fill("Microsoft 365 Copilot");
  await expect(page.getByRole("status").filter({ hasText: /registered both on its own .* and as parts of one/ })).toBeVisible();
});

test("validates accountable owner email and high-risk review date order while preserving hints", async ({ page }) => {
  await toAiStep(page);
  await page.getByRole("button", { name: "Start an AI use-case register" }).click();
  await page.getByRole("button", { name: "Add AI use case: Microsoft 365 Copilot" }).click();
  const entry = page.locator("[data-ai-entry]");

  const email = entry.getByLabel("Accountable use case owner (email address)");
  await email.fill("not-an-email");
  await email.blur();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  const emailErrId = (await email.getAttribute("aria-describedby"))!;
  expect(emailErrId).toMatch(/-owner-email-err$/);
  await expect(page.locator(`[id="${emailErrId}"]`)).toContainText("Enter an email address such as name@agency.gov.au.");

  await email.fill("owner@agency.gov.au");
  await expect(email).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.locator(`[id="${emailErrId}"]`)).toHaveCount(0);

  await entry.getByRole("radiogroup", { name: "Inherent risk rating" }).getByRole("radio", { name: "High" }).click();
  await entry.getByLabel("Last date of review").fill("2026-09-15");
  const nextReview = entry.getByLabel("Date for next review");
  await nextReview.fill("2026-08-01");
  await expect(nextReview).toHaveAttribute("aria-invalid", "true");
  const described = (await nextReview.getAttribute("aria-describedby"))!;
  const [hintId, reviewErrId] = described.split(/\s+/);
  expect(hintId).toMatch(/-next-review-hint$/);
  expect(reviewErrId).toMatch(/-next-review-err$/);
  await expect(page.locator(`[id="${reviewErrId}"]`)).toContainText("The next review date is earlier than the last review date.");
  await expect(page.getByTestId("ai-gaps")).toContainText("The next review date is earlier than the last review date.");

  await nextReview.fill("2027-09-15");
  await expect(nextReview).not.toHaveAttribute("aria-invalid", "true");
  await expect(nextReview).toHaveAttribute("aria-describedby", hintId);
  await expect(page.locator(`[id="${reviewErrId}"]`)).toHaveCount(0);
});
