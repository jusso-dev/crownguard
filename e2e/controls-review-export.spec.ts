import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loadCatalogueFromDisk } from "../src/content/disk";
import { encrypt } from "../src/format/crypto";

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();
const axeTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.use({ reducedMotion: "reduce" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
});

async function startMicrosoft(page: Page) {
  await page.goto("./");
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  // Focus moves to the step heading a frame after the step opens; acting before then can lose the click or the focus.
  await expect(page.locator("#step-heading")).toBeFocused();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByRole("checkbox", { name: /Privacy Act/ }).check({ force: true });
  await next(page);
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await next(page);
}

test("Controls filters keep the actively edited N/A card mounted mid-keystroke and update cleanly on blur", async ({ page }) => {
  await startMicrosoft(page);
  const addFirst = page.getByRole("button", { name: /^Add crown jewel:/ }).first();
  await addFirst.click();
  await page.keyboard.press("Escape");
  await expect(addFirst).toBeFocused();
  await addFirst.click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await expect(addFirst).toBeFocused();
  await next(page);

  const cards = page.locator("article[data-question]");
  await expect(cards.first()).toBeVisible();
  const total = await cards.count();
  expect(total).toBeGreaterThanOrEqual(4);

  const yesId = (await cards.nth(0).getAttribute("data-question"))!;
  const noId = (await cards.nth(1).getAttribute("data-question"))!;
  const naId = (await cards.nth(2).getAttribute("data-question"))!;

  await cards.nth(0).getByRole("radio", { name: "Yes", exact: true }).click();
  await cards.nth(1).getByRole("radio", { name: "No", exact: true }).click();
  await cards.nth(2).getByRole("radio", { name: "N/A", exact: true }).click();

  const filters = page.getByTestId("controls-filter");
  await expect(filters.getByRole("button", { name: new RegExp(`^All \\(${total}\\)$`) })).toHaveAttribute("aria-pressed", "true");
  await expect(filters.getByRole("button", { name: new RegExp(`^Unanswered \\(${total - 2}\\)$`) })).toBeVisible();
  await expect(filters.getByRole("button", { name: new RegExp(`^Open gaps \\(${total - 1}\\)$`) })).toBeVisible();
  const needsReasonBtn = filters.getByRole("button", { name: /^Needs N\/A reason \(1\)$/ });
  await expect(needsReasonBtn).toBeVisible();

  // Filter to "Needs N/A reason" and type the reason character by character: the card must stay mounted and focused,
  // and the filter must not jump back to "All" mid-keystroke.
  await needsReasonBtn.click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("data-question", naId);

  const reason = cards.first().getByLabel(/Why doesn't this apply/);
  await reason.focus();
  await reason.pressSequentially("Cloud-only tenant; no on-premises directory.");
  await expect(reason).toBeFocused();
  await expect(reason).toHaveValue("Cloud-only tenant; no on-premises directory.");
  await expect(reason).toHaveAttribute("aria-invalid", "false");
  await expect(cards).toHaveCount(1);
  await expect(filters.getByRole("button", { name: /^Needs N\/A reason \(0\)$/ })).toHaveAttribute("aria-pressed", "true");

  // Once focus leaves the card, the empty filtered state appears and "Show all questions" restores the full section.
  await page.getByRole("heading", { level: 2 }).focus();
  await expect(cards).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /match the .*Needs N\/A reason.* filter/ })).toBeVisible();
  await page.getByRole("button", { name: "Show all questions" }).click();
  await expect(cards).toHaveCount(total);
  await expect(page.getByRole("heading", { level: 2 })).toBeFocused();
  await expect(filters.getByRole("button", { name: /^Needs N\/A reason/ })).toHaveCount(0);

  // Under the "Unanswered" filter, marking a question N/A and typing its reason keeps the card mounted until blur.
  await filters.getByRole("button", { name: /^Unanswered/ }).click();
  const secondNaId = (await cards.first().getAttribute("data-question"))!;
  await cards.first().getByRole("radio", { name: "N/A", exact: true }).click();
  const secondReason = page.locator(`article[data-question="${secondNaId}"]`).getByLabel(/Why doesn't this apply/);
  await secondReason.focus();
  await secondReason.pressSequentially("Managed outside this environment.");
  await expect(secondReason).toBeFocused();
  await expect(secondReason).toHaveValue("Managed outside this environment.");
  await expect(page.locator(`article[data-question="${secondNaId}"]`)).toHaveCount(1);

  // Accessibility check with an active Controls filter.
  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  await page.getByRole("heading", { level: 2 }).focus();
  await expect(page.locator(`article[data-question="${secondNaId}"]`)).toHaveCount(0);

  // "Open gaps" excludes Yes and justified N/A answers, and includes No.
  await filters.getByRole("button", { name: /^Open gaps/ }).click();
  await expect(page.locator(`article[data-question="${yesId}"]`)).toHaveCount(0);
  await expect(page.locator(`article[data-question="${naId}"]`)).toHaveCount(0);
  await expect(page.locator(`article[data-question="${secondNaId}"]`)).toHaveCount(0);
  await expect(page.locator(`article[data-question="${noId}"]`)).toHaveCount(1);
});

test("Crown jewels live impact preview, Review scoring breakdown, interactive heatmap and Controls jump link work end to end", async ({ page }) => {
  await startMicrosoft(page);

  // First crown jewel: verify live calculated impact preview reacts to C/I/A, obligations and classification.
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  const form = page.locator("form").first();
  const preview = form.getByTestId("jewel-impact-preview");
  await expect(preview).toContainText("Calculated impact: 5 / 5 (Severe)");
  await expect(preview).toContainText("plus 1 for obligations");

  await form.getByRole("radio", { name: /^confidentiality 2/ }).click();
  await form.getByRole("radio", { name: /^integrity 2/ }).click();
  await form.getByRole("radio", { name: /^availability 2/ }).click();
  await form.getByRole("checkbox", { name: /Privacy Act/ }).uncheck({ force: true });
  await expect(preview).toContainText("Calculated impact: 2 / 5 (Minor)");
  await expect(preview).toContainText("highest of confidentiality, integrity and availability");

  await form.getByLabel("Classification").selectOption("highly-confidential");
  await expect(preview).toContainText("Calculated impact: 3 / 5 (Moderate)");
  await expect(preview).toContainText("plus 1 for highly confidential classification");

  await form.getByLabel("Name").fill("Primary Identity Tenant");
  await form.getByRole("button", { name: "Save crown jewel" }).click();

  // Second crown jewel with matching impact (3) and likelihood (5) so both share one heatmap cell.
  await page.getByRole("button", { name: /^Add crown jewel:/ }).nth(1).click();
  const form2 = page.locator("form").first();
  await form2.getByRole("radio", { name: /^confidentiality 2/ }).click();
  await form2.getByRole("radio", { name: /^integrity 2/ }).click();
  await form2.getByRole("radio", { name: /^availability 2/ }).click();
  await form2.getByRole("checkbox", { name: /Privacy Act/ }).uncheck({ force: true });
  await form2.getByLabel("Classification").selectOption("highly-confidential");
  await form2.getByLabel("Name").fill("Privileged Admin Roles");
  await form2.getByRole("button", { name: "Save crown jewel" }).click();

  // Jump to Review.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review your risk" })).toBeVisible();

  // Expandable scoring-method guide.
  const method = page.getByTestId("scoring-method");
  await method.locator("summary").click();
  await expect(method).toContainText("Severity weights:");
  await expect(method).toContainText("Likelihood (1 to 5)");

  // Initial breakdown shows the first jewel; clicking the shared heatmap cell cycles to the second and announces it.
  const breakdown = page.getByTestId("jewel-breakdown");
  await expect(breakdown).toContainText("Score breakdown and gaps for “Primary Identity Tenant”");
  await expect(breakdown).toContainText("highly confidential classification");

  const heatmap = page.getByRole("group", { name: /Risk heatmap/ });
  const sharedCell = heatmap.getByRole("button", { name: /2 crown jewels/ });
  await expect(sharedCell).toHaveText("2");
  await expect(sharedCell).toHaveAttribute("aria-pressed", "true");
  await sharedCell.click();

  await expect(breakdown).toContainText("Score breakdown and gaps for “Privileged Admin Roles”");
  await expect(page.locator('p.sr-only[role="status"]')).toContainText("Showing score breakdown for Privileged Admin Roles");

  // Selecting from the table switches back.
  const tableRegion = page.getByRole("region", { name: "Crown jewels by risk" });
  const firstRowBtn = tableRegion.getByRole("button", { name: "Primary Identity Tenant" });
  await firstRowBtn.click();
  await expect(firstRowBtn).toHaveAttribute("aria-pressed", "true");
  await expect(breakdown).toContainText("Score breakdown and gaps for “Primary Identity Tenant”");

  // Accessibility check on Review with scoring method open and breakdown visible.
  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  // Jumping from an open gap lands directly in Controls.
  await breakdown.getByRole("button", { name: "Edit in Controls" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "How well are they protected?" })).toBeVisible();
});

test("What to fix first ranks open gaps and its projection matches the scores once the fixes are recorded", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.locator("form").first().getByLabel("Name").fill("Primary Identity Tenant");
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);

  // Answer everything Yes except the first two questions, so only those two stay on the roadmap.
  const chips = page.getByRole("button", { name: /\d+\/\d+$/ });
  const open: string[] = [];
  for (let c = 0; c < (await chips.count()); c++) {
    await chips.nth(c).click();
    const cards = page.locator("article[data-question]");
    for (let i = 0; i < (await cards.count()); i++) {
      const isOpen = open.length < 2;
      if (isOpen) open.push((await cards.nth(i).getAttribute("data-question"))!);
      await cards.nth(i).getByRole("radio", { name: isOpen ? "No" : "Yes", exact: true }).click();
    }
  }

  const review = page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ });
  await review.click();
  const card = page.getByTestId("fix-first");
  await expect(card.getByRole("listitem")).toHaveCount(2);
  for (const id of open) await expect(card).toContainText(id);

  // Two open actions: "Every open action" would repeat the top of the list, so there is only one choice.
  const scope = card.getByLabel("Projected risk if you complete");
  await expect(scope.locator("option")).toHaveText(["The actions listed above (2 actions)"]);
  const projection = card.getByTestId("fix-projection");
  await expect(projection).toContainText("to 100%.");
  const row = card.getByRole("row", { name: /Primary Identity Tenant/ });
  const projected = (await row.getByRole("cell").last().innerText()).replace(/\s+/g, " ").trim();

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  // Record both fixes from the card's own links; the real score then equals the projection.
  for (const id of open) {
    await card.getByRole("button", { name: `Edit in Controls: ${id}` }).click();
    // The link lands on the control itself, with focus on its question.
    await expect(page.locator(`article[data-question="${id}"]`).getByRole("heading")).toBeFocused();
    await expect(page.locator(`article[data-question="${id}"]`)).toBeInViewport();
    await page.locator(`article[data-question="${id}"]`).getByRole("radio", { name: "Yes", exact: true }).click();
    await review.click();
  }
  await expect(card).toHaveCount(0);
  const scored = page.getByRole("region", { name: "Crown jewels by risk" }).getByRole("row", { name: /Primary Identity Tenant/ });
  expect((await scored.getByRole("cell").nth(3).innerText()).replace(/\s+/g, " ").trim()).toBe(projected);
});

test("an owner and due date set on a control follow it to Review, the workbook and a saved file, and clear cleanly", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);

  const cards = page.locator("article[data-question]");
  const [first, second] = [cards.nth(0), cards.nth(1)];
  const id = (await first.getAttribute("data-question"))!;

  // Only an answered, open control asks who will fix it.
  await expect(page.getByTestId("action-plan")).toHaveCount(0);
  await first.getByRole("radio", { name: "Yes", exact: true }).click();
  await expect(first.getByTestId("action-plan")).toHaveCount(0);
  await first.getByRole("radio", { name: "No", exact: true }).click();
  const plan = first.getByTestId("action-plan");
  await expect(plan).toContainText("Add an owner and due date (optional)");
  await plan.locator("summary").click();
  await plan.getByLabel("Who will fix this").fill("Alex Chen");
  await plan.getByLabel(/^Due date/).fill("2020-01-15");
  await expect(plan.locator("summary")).toContainText("Owner: Alex Chen · due 15 January 2020 (overdue)");

  // Switching to N/A without a reason still counts as a gap, so the plan stays editable; a reason closes the gap.
  await first.getByRole("radio", { name: "N/A", exact: true }).click();
  await expect(plan).toBeVisible();
  await first.getByLabel(/Why doesn't this apply/).fill("Not used here.");
  await expect(first.getByTestId("action-plan")).toHaveCount(0);
  await first.getByRole("radio", { name: "No", exact: true }).click();

  // A name already used is suggested on the next control.
  await second.getByRole("radio", { name: "Partial", exact: true }).click();
  await expect(second.locator("datalist option")).toHaveAttribute("value", "Alex Chen");

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  const saveDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const saved = JSON.parse(await readFile(await (await saveDl).path(), "utf8")) as { actions?: unknown };
  expect(saved.actions).toEqual({ [id]: { owner: "Alex Chen", due: "2020-01-15" } });

  const steps = page.getByRole("navigation", { name: "Steps" });
  await steps.getByRole("button", { name: /Review/ }).click();
  await expect(page.getByTestId("fix-first")).toContainText(/1 of \d+ open actions has an owner and a due date\. 1 action is overdue: /);
  await expect(page.getByTestId("fix-first")).toContainText(`overdue: ${id}.`);

  await steps.getByRole("button", { name: /Report/ }).click();
  const xlsxDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download workbook (XLSX)" }).click();
  const workbook = (await readFile(await (await xlsxDl).path())).toString("utf8");
  expect(workbook).toContain("Alex Chen");
  expect(workbook).toContain("2020-01-15");

  // Clearing both fields leaves nothing behind.
  await steps.getByRole("button", { name: /Controls/ }).click();
  await plan.locator("summary").click();
  await plan.getByLabel("Who will fix this").fill("");
  await plan.getByLabel(/^Due date/).fill("");
  await expect(plan.locator("summary")).toContainText("Add an owner and due date (optional)");
});

test("the whole roadmap can be planned from Review, and a phase's missing due dates filled in one go", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  const cards = page.locator("article[data-question]");
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    ids.push((await cards.nth(i).getAttribute("data-question"))!);
    await cards.nth(i).getByRole("radio", { name: "No", exact: true }).click();
  }
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();

  const panel = page.getByTestId("plan-roadmap");
  await panel.locator("summary").click();
  await expect(panel.getByRole("listitem")).toHaveCount(4);
  await expect(panel).toContainText(/\d+ unanswered controls aren't listed: answer them first/);

  // On a phone the longest control, the fill button, stays inside the card.
  await page.setViewportSize({ width: 375, height: 800 });
  const card = (await page.getByTestId("fix-first").boundingBox())!;
  for (const button of await panel.getByRole("button", { name: /^Set \d+ missing due date/ }).all()) {
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // One owner and one date by hand; filling the rest of that phase leaves the date set by hand alone.
  await panel.getByLabel(`Owner for ${ids[0]}`).fill("Alex Chen");
  await panel.getByLabel(`Due date for ${ids[0]}`).fill("2020-01-15");
  await expect(panel.getByText("Overdue", { exact: true })).toBeVisible();
  while (await panel.getByRole("button", { name: /^Set \d+ missing due date/ }).count()) {
    const phase = panel.getByRole("region").filter({ has: page.getByRole("button", { name: /^Set \d+ missing due date/ }) }).first();
    const name = (await phase.getAttribute("aria-label"))!;
    await phase.getByRole("button", { name: /^Set \d+ missing due date/ }).click();
    await expect(panel.getByRole("region", { name }).getByRole("heading")).toBeFocused();
  }
  await expect(panel.getByRole("region").first()).toContainText(/needs? an owner/);

  await expect(panel.getByLabel(`Due date for ${ids[0]}`)).toHaveValue("2020-01-15");
  for (const id of ids.slice(1)) await expect(panel.getByLabel(`Due date for ${id}`)).toHaveValue(/^20\d\d-\d\d-\d\d$/);

  // Undo restores every filled phase, and never touches the date set by hand.
  while (await panel.getByRole("button", { name: /^Undo filled due dates/ }).count()) {
    await panel.getByRole("button", { name: /^Undo filled due dates/ }).first().click();
    await expect(panel.getByRole("status")).toContainText(/^Undid \d+ filled due dates?\.$/);
  }
  await expect(panel.getByLabel(`Due date for ${ids[0]}`)).toHaveValue("2020-01-15");
  for (const id of ids.slice(1)) await expect(panel.getByLabel(`Due date for ${id}`)).toHaveValue("");

  // Enter moves down the owner column, and Shift+Enter back up.
  const ownerFields = panel.getByLabel(/^Owner for/);
  await ownerFields.nth(0).press("Enter");
  await expect(ownerFields.nth(1)).toBeFocused();
  await ownerFields.nth(1).press("Shift+Enter");
  await expect(ownerFields.nth(0)).toBeFocused();

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  // The same plan is on the control's own card.
  await panel.getByRole("button", { name: `Edit in Controls: ${ids[0]}` }).click();
  await expect(page.locator(`article[data-question="${ids[0]}"]`).getByTestId("action-plan")).toContainText("Owner: Alex Chen · due 15 January 2020 (overdue)");
});

/** Review with six controls answered No and the planning panel open. Returns the panel and the control ids in it. */
async function openPlanner(page: Page) {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);
  const cards = page.locator("article[data-question]");
  for (let i = 0; i < 6; i++) await cards.nth(i).getByRole("radio", { name: "No", exact: true }).click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  const panel = page.getByTestId("plan-roadmap");
  await panel.locator("summary").click();
  await expect(panel.getByRole("listitem")).toHaveCount(6);
  return panel;
}

test("the plan can show only what's overdue, or one person's actions", async ({ page }) => {
  const panel = await openPlanner(page);
  const rows = panel.getByRole("listitem");
  const ids = await panel.getByLabel(/^Owner for/).evaluateAll((els) => els.map((e) => e.getAttribute("aria-describedby")!.replace(/-action$/, "")));
  const [late, soon, hers] = ids;
  await panel.getByLabel(`Due date for ${late}`).fill("2020-01-15");
  await panel.getByLabel(`Owner for ${late}`).fill("Sam Lee");
  await panel.getByLabel(`Due date for ${soon}`).fill("2020-02-01");
  await panel.getByLabel(`Owner for ${hers}`).fill("Priya Nair");
  await panel.locator("summary").click();

  // The sentence that says something is overdue leads to it.
  await page.getByRole("button", { name: "Show overdue actions" }).click();
  await expect(panel.locator("summary")).toBeFocused();
  await expect(rows).toHaveCount(2);
  await expect(panel).toContainText(late);

  // Giving one a new date doesn't whisk it away mid-edit. Choosing a view again does, even the same one.
  await panel.getByLabel(`Due date for ${late}`).fill("2099-02-01");
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Show overdue actions" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(soon);
  await panel.getByLabel(`Due date for ${soon}`).fill("2099-01-15");
  await expect(rows).toHaveCount(1);
  const show = panel.getByLabel("Show", { exact: true });
  await show.selectOption({ label: "Priya Nair (1)" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(hers);
  await show.selectOption("planned");
  await expect(rows).toHaveCount(3);
  await show.selectOption("overdue");
  await expect(panel).toContainText("Nothing is overdue.");
  await expect(page.getByRole("button", { name: "Show overdue actions" })).toHaveCount(0);

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
});

test("undoing filled dates keeps later changes made by hand and survives filling again", async ({ page }) => {
  const panel = await openPlanner(page);
  const phase = panel.getByRole("region").first();
  const dates = phase.getByLabel(/^Due date for/);
  const count = await dates.count();
  expect(count).toBeGreaterThanOrEqual(3);
  const fill = phase.getByRole("button", { name: /^Set \d+ missing due date/ });
  const undo = phase.getByRole("button", { name: /^Undo filled due dates/ });
  await fill.click();
  const filled = await dates.nth(0).inputValue();

  // Changed by hand and then set back to the very same date: it is the user's own now.
  await dates.nth(0).fill("2027-06-30");
  await dates.nth(0).fill(filled);
  // Cleared by hand: Undo stays available for the rest, and filling the gap again adds to it.
  await dates.nth(1).fill("");
  await expect(undo).toBeVisible();
  await expect(fill).toHaveText(/^Set 1 missing due date to/);
  await fill.click();
  await undo.click();
  await expect(dates.nth(0)).toHaveValue(filled);
  for (let i = 1; i < count; i++) await expect(dates.nth(i)).toHaveValue("");
  await expect(undo).toHaveCount(0);
});

test("a filled date can't be undone in another assessment, and unanswered controls keep their plan but aren't filled", async ({ page }) => {
  page.on("dialog", (d) => void d.accept());
  const panel = await openPlanner(page);
  const fills = panel.getByRole("button", { name: /^Set \d+ missing due date/ });
  while (await fills.count()) await fills.first().click();
  await expect(panel.getByRole("button", { name: /^Undo filled due dates/ }).first()).toBeVisible();

  // Another assessment that happens to hold the same dates, plus an owner on a control nobody has answered.
  const saveDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const other = JSON.parse(await readFile(await (await saveDl).path(), "utf8")) as { org: { name: string }; answers: Record<string, string>; actions: Record<string, { owner?: string; due?: string }> };
  const [unanswered] = Object.keys(other.answers);
  delete other.answers[unanswered];
  other.actions[unanswered] = { owner: "Priya Nair" };
  other.org.name = "Wattle Creek Council";
  await page.locator('input[type="file"][accept*="json"]').first().setInputFiles({ name: "other.crownguard.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(other)) });
  await expect(page).toHaveTitle(/Wattle Creek Council/);
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  if (!(await panel.getByRole("listitem").count())) await panel.locator("summary").click();

  await expect(panel.getByRole("button", { name: /^Undo filled due dates/ })).toHaveCount(0);
  const kept = Object.entries(other.actions).filter(([, a]) => a.due);
  expect(kept.length).toBe(5);
  for (const [id, a] of kept) await expect(panel.getByLabel(`Due date for ${id}`)).toHaveValue(a.due!);

  // Its plan stays editable and is marked, but no bulk fill is offered for it.
  const row = panel.getByRole("listitem").filter({ hasText: unanswered });
  await expect(row).toContainText("Unanswered");
  await expect(panel.getByLabel(`Owner for ${unanswered}`)).toHaveValue("Priya Nair");
  await expect(fills).toHaveCount(0);
});

test("due dates download as a private calendar file that says little in its titles", async ({ page }) => {
  const panel = await openPlanner(page);
  const button = panel.getByRole("button", { name: /for your calendar \(\.ics\)$/ });
  await expect(button).toHaveCount(0);

  const id = (await panel.getByLabel(/^Owner for/).first().getAttribute("aria-describedby"))!.replace(/-action$/, "");
  await panel.getByLabel(`Owner for ${id}`).fill("Alex Chen");
  await panel.getByLabel(`Due date for ${id}`).fill("2027-02-28");
  await expect(button).toHaveText("Download 1 due date for your calendar (.ics)");
  const dl = page.waitForEvent("download");
  await button.click();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^riverbend-health-remediation-due-dates-\d{4}-\d{2}-\d{2}\.ics$/);
  const ics = (await readFile(await file.path(), "utf8")).replace(/\r\n /g, "");
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  expect(ics).toContain("DTSTART;VALUE=DATE:20270228\r\n");
  expect(ics).toContain(`SUMMARY:Security action due: ${id}\r\n`);
  expect(ics).toContain("CLASS:PRIVATE\r\n");
  expect(ics).toContain("Owner: Alex Chen");
  await expect(panel.getByText(/^Saved 1 due date as .*\.ics\. Import the file into your calendar\.$/)).toBeVisible();

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);
});

test("due dates offered by the planner move on when the day changes", async ({ page }) => {
  await page.clock.install({ time: new Date(2027, 0, 15, 23, 58) });
  const panel = await openPlanner(page);
  const fill = panel.getByRole("button", { name: /^Set \d+ missing due date/ }).first();
  await expect(fill).toContainText("14 February 2027");
  await page.clock.fastForward("05:00");
  await expect(fill).toContainText("15 February 2027");
  await fill.click();
  await expect(panel.getByRole("status")).toContainText("to 15 February 2027.");
});

test("What to fix first widens its projection by roadmap phase", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();

  // A question nobody has answered counts as a gap, but isn't something to go and fix.
  const card = page.getByTestId("fix-first");
  await expect(card.getByRole("listitem")).toHaveCount(0);
  await expect(card).toContainText(/\d+ unanswered questions count as gaps, but aren't listed here until you answer them\./);
  await expect(card).not.toContainText("further actions");

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Controls/ }).click();
  const answers = page.locator("article[data-question]").getByRole("radio", { name: "No", exact: true });
  await expect(answers.first()).toBeVisible();
  const answered = await answers.count();
  for (let i = 0; i < answered; i++) await answers.nth(i).click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  await expect(card.getByRole("listitem")).toHaveCount(5);
  await expect(card.getByText("(Unanswered)")).toHaveCount(0);
  // Critical gaps lead the list, whatever else ranks highly.
  const severities = await card.getByRole("listitem").evaluateAll((items) => items.map((li) => /critical|high|medium|low/i.exec(li.textContent!)![0].toLowerCase()));
  const critical = severities.filter((s) => s === "critical").length;
  expect(critical).toBeGreaterThan(0);
  expect(severities.slice(0, critical)).toEqual(Array(critical).fill("critical"));
  await expect(card).toContainText(/\+ \d+ further actions in the report's roadmap/);
  const scope = card.getByLabel("Projected risk if you complete");
  await expect(scope.locator("option")).toHaveCount(4);

  const projectedPosture = async () => Number(/to (\d+)%/.exec(await card.getByTestId("fix-projection").innerText())![1]);
  const seen: number[] = [];
  for (const id of ["top", "30", "60", "all"]) {
    await scope.selectOption(id);
    seen.push(await projectedPosture());
  }
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(seen[0]).toBeLessThan(100);
  expect(seen[3]).toBe(100);
  await expect(card.getByRole("region", { name: "Projected crown jewel risk" })).toBeVisible();
});

test("Report step downloads CSV risk register and conditional XLSX workbook (Not applicable sheet only when justified)", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.locator("form").first().getByLabel("Name").fill("Primary Identity Tenant");
  await page.getByRole("button", { name: "Save crown jewel" }).click();

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Download your report" })).toBeVisible();

  const csvDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download risk register (CSV)" }).click();
  const csv = await csvDl;
  expect(csv.suggestedFilename()).toMatch(/^riverbend-health-risk-register-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvText = await readFile(await csv.path(), "utf8");
  expect(csvText.startsWith("\uFEFFCrown jewel,")).toBe(true);
  expect(csvText).toContain("Primary Identity Tenant");
  await expect(page.getByRole("status").filter({ hasText: /Risk register CSV downloaded/ })).toBeVisible();

  // Without justified N/A controls, the XLSX workbook omits the Not applicable sheet.
  const xlsxNoNaDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download workbook (XLSX)" }).click();
  const xlsxNoNa = await xlsxNoNaDl;
  expect(xlsxNoNa.suggestedFilename()).toMatch(/^riverbend-health-risk-register-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const noNaBytes = await readFile(await xlsxNoNa.path());
  expect(noNaBytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  const noNaText = noNaBytes.toString("utf8");
  expect(noNaText).toContain('name="Risk register"');
  expect(noNaText).toContain('name="Remediation roadmap"');
  expect(noNaText).toContain('name="Summary"');
  expect(noNaText).not.toContain('name="Not applicable"');
  await expect(page.getByRole("status").filter({ hasText: /Risk register XLSX downloaded/ })).toBeVisible();

  // Add a justified N/A control and re-export XLSX: the Not applicable sheet now appears with the reason.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Controls/ }).click();
  const firstCard = page.locator("article[data-question]").first();
  await firstCard.getByRole("radio", { name: "N/A", exact: true }).click();
  await firstCard.getByLabel(/Why doesn't this apply/).fill("Cloud-only environment; no AD servers.");

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  const xlsxWithNaDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download workbook (XLSX)" }).click();
  const withNaBytes = await readFile(await (await xlsxWithNaDl).path());
  const withNaText = withNaBytes.toString("utf8");
  expect(withNaText).toContain('name="Not applicable"');
  expect(withNaText).toContain("Cloud-only environment; no AD servers.");
});

test("Review and Report guide the user cleanly when no crown jewels exist on the selected platform", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();

  // Switch platform from Microsoft 365 to Google Workspace so no jewel matches the selected platform.
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Environment/ }).click();
  await page.getByRole("checkbox", { name: /Google Workspace/ }).check();
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).uncheck();

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  await expect(page.getByTestId("no-in-scope-jewels")).toContainText("No crown jewels are recorded for your selected platform");
  await expect(page.getByTestId("jewel-breakdown")).toHaveCount(0);

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  await expect(page.getByRole("button", { name: "Download risk register (CSV)" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Download workbook (XLSX)" })).toBeDisabled();
  await expect(page.getByText(/Add at least one crown jewel on your selected platform to export the risk register/)).toBeVisible();

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  await page.getByTestId("no-in-scope-jewels").getByRole("button", { name: "Go to Crown jewels" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Identify your crown jewels" })).toBeVisible();
});

test("Review step compares against an earlier saved baseline locally with accessible delta reporting", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);

  const cards = page.locator("article[data-question]");
  await cards.nth(0).getByRole("radio", { name: "No", exact: true }).click();
  await cards.nth(1).getByRole("radio", { name: "Yes", exact: true }).click();

  // Save baseline snapshot.
  const saveDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const baselineBytes = await readFile((await (await saveDl).path())!);

  // Close one gap (No -> Yes) and introduce one regression (Yes -> No).
  await cards.nth(0).getByRole("radio", { name: "Yes", exact: true }).click();
  await cards.nth(1).getByRole("radio", { name: "No", exact: true }).click();

  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  const compare = page.getByTestId("compare-baseline");
  await compare.locator("summary").click();
  await compare.getByTestId("compare-baseline-input").setInputFiles({
    name: "q1-baseline.crownguard.json",
    mimeType: "application/json",
    buffer: baselineBytes,
  });

  const results = page.getByTestId("compare-results");
  await expect(results).toBeVisible();
  await expect(results).toContainText("q1-baseline.crownguard.json");
  await expect(results).toContainText("Regressed controls (1)");
  await expect(results).toContainText("Closed gaps (1)");

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations).toEqual([]);

  const summaryDl = page.waitForEvent("download");
  await results.getByRole("button", { name: "Download summary (.txt)" }).click();
  const summaryFile = await summaryDl;
  expect(summaryFile.suggestedFilename()).toMatch(/^riverbend-health-comparison-\d{4}-\d{2}-\d{2}\.txt$/);
  const summaryText = await readFile((await summaryFile.path())!, "utf8");
  expect(summaryText).toContain("Riverbend Health comparison");
  expect(summaryText).toContain("Regressed controls:");

  await results.getByRole("button", { name: /^Edit in Controls/ }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "How well are they protected?" })).toBeVisible();

  // Fix it, and the comparison is still there to go on with, showing the change.
  await cards.nth(1).getByRole("radio", { name: "Partial", exact: true }).click();
  const steps = page.getByRole("navigation", { name: "Steps" });
  await steps.getByRole("button", { name: /Review/ }).click();
  await expect(results).toContainText("q1-baseline.crownguard.json");
  await expect(results.getByRole("listitem").filter({ hasText: "(Yes → Partial)" })).toBeVisible();

  // It's held in memory only: neither the saved progress nor a different assessment has it.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("comparedWith");
  await page.reload();
  await page.getByRole("button", { name: /Resume|Continue/ }).first().click();
  await steps.getByRole("button", { name: /Review/ }).click();
  await expect(page.getByTestId("compare-baseline")).toBeVisible();
  await expect(results).toHaveCount(0);
});

test("comparing with an earlier assessment shows what became of the actions planned in it", async ({ page }) => {
  const panel = await openPlanner(page);
  const ids = await panel.getByLabel(/^Owner for/).evaluateAll((els) => els.map((e) => e.getAttribute("aria-describedby")!.replace(/-action$/, "")));
  const [done, late] = ids;
  await panel.getByLabel(`Owner for ${done}`).fill("Alex Chen");
  await panel.getByLabel(`Owner for ${late}`).fill("Priya Nair");
  await panel.getByLabel(`Due date for ${late}`).fill("2020-01-15");
  const saveDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const earlier = await readFile(await (await saveDl).path());

  await panel.getByRole("button", { name: `Edit in Controls: ${done}` }).click();
  await page.locator(`article[data-question="${done}"]`).getByRole("radio", { name: "Yes", exact: true }).click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();

  const compare = page.getByTestId("compare-baseline");
  await compare.locator("summary").first().click();
  await compare.getByTestId("compare-baseline-input").setInputFiles({ name: "q1.crownguard.json", mimeType: "application/json", buffer: earlier });
  const plan = page.getByTestId("compare-plan");
  await expect(plan).toContainText("Of 2 actions planned in the earlier assessment, 1 is closed and 1 is still open (1 overdue).");
  await expect(plan.getByRole("listitem")).toHaveCount(1);
  await expect(plan.getByRole("listitem")).toContainText("Owner: Priya Nair · due 15 January 2020 (overdue)");

  // A long list says so, and opens.
  const everyId = loadCatalogueFromDisk().catalogue.platforms.get("microsoft")!.questions.map((q) => q.id);
  await compare.getByTestId("compare-baseline-input").setInputFiles({
    name: "all-yes.crownguard.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...JSON.parse(earlier.toString()), answers: Object.fromEntries(everyId.map((id) => [id, "yes"])), actions: undefined })),
  });
  const regressed = page.getByTestId("compare-regressed");
  const total = Number((await regressed.getByRole("heading").textContent())!.match(/\d+/)![0]);
  expect(total).toBeGreaterThan(8);
  await expect(regressed.getByRole("listitem")).toHaveCount(8);
  await regressed.getByRole("button", { name: `Show all ${total}` }).click();
  await expect(regressed.getByRole("listitem")).toHaveCount(total);
  await compare.getByTestId("compare-baseline-input").setInputFiles({ name: "q1.crownguard.json", mimeType: "application/json", buffer: earlier });

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations, axe.violations.map((v) => v.id).join(", ")).toEqual([]);

  await plan.getByRole("button", { name: `Edit in Controls: ${late}` }).click();
  await expect(page.locator(`article[data-question="${late}"]`).getByRole("heading")).toBeFocused();
});

test("Review step decrypts a passphrase-protected baseline in memory without changing the active assessment", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  await page.getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);

  const cards = page.locator("article[data-question]");
  await cards.nth(0).getByRole("radio", { name: "No", exact: true }).click();

  // Save baseline snapshot and wrap it in a standard passphrase-encrypted envelope.
  const saveDl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save file" }).click();
  const baselineText = await readFile((await (await saveDl).path())!, "utf8");
  const encryptedEnvelope = JSON.stringify(await encrypt(baselineText, "baseline-secret-pass"));
  expect(encryptedEnvelope).toContain("crownguardEncrypted");

  // Close the gap in the active assessment, then compare against the encrypted baseline.
  await cards.nth(0).getByRole("radio", { name: "Yes", exact: true }).click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review your risk" })).toBeFocused();

  const compare = page.getByTestId("compare-baseline");
  await compare.locator("summary").click();
  await compare.getByTestId("compare-baseline-input").setInputFiles({
    name: "encrypted-q1.crownguard.json",
    mimeType: "application/json",
    buffer: Buffer.from(encryptedEnvelope, "utf8"),
  });

  const unlockForm = compare.getByTestId("compare-baseline-unlock");
  await expect(unlockForm).toBeVisible();
  const passField = unlockForm.getByLabel("Baseline passphrase");
  await expect(passField).toBeFocused();

  // Wrong passphrase shows an accessible error and keeps focus on the field.
  await passField.fill("wrong-passphrase");
  await unlockForm.getByRole("button", { name: "Unlock and compare" }).click();
  await expect(unlockForm.getByRole("alert")).toContainText(/Wrong passphrase/);
  await expect(passField).toHaveAttribute("aria-invalid", "true");
  await expect(passField).toBeFocused();

  // Correct passphrase decrypts in memory and shows closed gap.
  await passField.fill("baseline-secret-pass");
  await expect(passField).toHaveAttribute("aria-invalid", "false");
  await unlockForm.getByRole("button", { name: "Unlock and compare" }).click();

  const results = page.getByTestId("compare-results");
  await expect(results).toBeVisible();
  await expect(results).toContainText("encrypted-q1.crownguard.json");
  await expect(results).toContainText("Closed gaps (1)");

  const axe = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(axe.violations).toEqual([]);

  // Clear comparison returns focus to the baseline picker trigger.
  await compare.getByRole("button", { name: "Clear comparison" }).click();
  await expect(results).toHaveCount(0);
  await expect(compare.getByRole("button", { name: "Choose baseline file" })).toBeFocused();
});

test("the breakdown names the exposures behind a rating and leads to the crown jewel to change them", async ({ page }) => {
  await startMicrosoft(page);
  await page.getByRole("button", { name: /^Add crown jewel:/ }).first().click();
  const form = page.locator("form").first();
  await form.getByLabel("Name").fill("Identity plane");
  const exposure = form.getByRole("group", { name: "Exposure" }).getByRole("checkbox").first();
  const name = (await exposure.evaluate((el) => el.closest("label")!.textContent!)).replace("✓", "").trim();
  await exposure.check({ force: true });
  await form.getByRole("button", { name: "Save crown jewel" }).click();
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Review/ }).click();

  const breakdown = page.getByTestId("jewel-breakdown");
  await expect(breakdown).toContainText(`from 1 exposure (${name})`);
  await breakdown.getByRole("button", { name: "Change its impact ratings or exposures" }).click();
  await expect(page).toHaveTitle(/Crown jewels/);
  await expect(page.getByRole("button", { name: "Edit Identity plane" })).toBeFocused();
});
