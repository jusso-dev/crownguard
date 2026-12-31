import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { sampleSocCmmXlsx } from "../src/imports/socCmmSample";
import { answerSoc, fillAiRegister, pdfText } from "./journey";

/**
 * Refreshes the README screenshots in docs/screenshots. Not part of the normal suite:
 *   SCREENSHOTS=1 pnpm exec playwright test e2e/screenshots.spec.ts
 * Needs pdftoppm (poppler) for the PDF pages.
 */
test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to refresh the README screenshots");
test.setTimeout(300_000);

const OUT = join(process.cwd(), "docs", "screenshots");
const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();
const shot = (page: Page, name: string, fullPage = false) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage, animations: "disabled" });

test.use({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });

/**
 * The report stamps itself with the generation time and the time answers last changed. Freezing the clock keeps
 * regenerating the screenshots from churning those lines on every run.
 */
const FREEZE_AT = "2026-12-31T10:00:00.000Z";

test.beforeEach(async ({ page }) => {
  await page.addInitScript((at) => {
    const fixed = new Date(at as string).getTime();
    const Real = Date;
    const Frozen = function (this: unknown, ...args: unknown[]) {
      const d = args.length ? new (Real as unknown as new (...a: unknown[]) => Date)(...args) : new Real(fixed);
      return new.target ? d : d.toString();
    };
    Object.assign(Frozen, { now: () => fixed, parse: Real.parse, UTC: Real.UTC, prototype: Real.prototype });
    (window as unknown as { Date: unknown }).Date = Frozen;
  }, FREEZE_AT);
});

/** Page numbers in a report's text, by a phrase on the page. */
function pageFinder(pages: string[]) {
  // The contents page names every section, so it would match first for all of them.
  const found = (match: (text: string) => boolean, what: string) => {
    const page = pages.findIndex((p) => !p.includes("Jump to a section") && match(p)) + 1;
    if (page < 1) throw new Error(`no page in the report for "${what}"`);
    return page;
  };
  return {
    /** The page a phrase first appears on. */
    withText: (text: string) => found((p) => p.includes(text), text),
    /** The page a section starts on. The running header and footer are read first, then the heading. */
    ofSection: (heading: string) => found((p) => p.replace(/^.*?Page \d+ of \d+ /, "").startsWith(heading), heading),
  };
}

/** Render the wanted pages of a PDF as images. Two the same would mean a page was picked wrongly. */
function renderPages(pdfPath: string, wanted: [string, number][]) {
  const numbers = wanted.map(([, page]) => page);
  expect(new Set(numbers).size, `pages picked: ${JSON.stringify(wanted)}`).toBe(numbers.length);
  for (const [name, p] of wanted) {
    execFileSync("pdftoppm", ["-png", "-r", "110", "-f", String(p), "-l", String(p), "-singlefile", pdfPath, join(OUT, name)]);
  }
}

test("README screenshots", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await page.goto("./");

  // 1. Organisation
  await page.getByRole("button", { name: "Full crown-jewel assessment" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByLabel(/^ABN/).fill("51824753556");
  await page.getByLabel("Sector").selectOption("Health");
  await page.getByRole("checkbox", { name: /Privacy Act/ }).check({ force: true });
  await page.getByTestId("org-logo-input").setInputFiles("e2e/fixtures/logo.svg");
  // The logo is read in the background, and the page scrolls by a varying amount as fields are filled.
  await page.getByAltText("Current logo").evaluate((img: HTMLImageElement) => img.decode());
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, document.body.scrollHeight);
  });
  await shot(page, "01-organisation");
  await next(page);

  // 2. Environment
  await page.getByRole("checkbox", { name: /Microsoft 365/ }).check();
  await shot(page, "02-environment");
  await page.getByLabel("Licence tier").selectOption({ label: "Microsoft 365 Business Basic" });
  await next(page);

  // 3. Crown jewels: add four (two with an IDCF level), open the form on the last one for the screenshot.
  const add = page.getByRole("button", { name: /^Add crown jewel:/ });
  await expect(add.first()).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await add.nth(i).click();
    const form = page.locator("form").first();
    await form.getByRole("radio", { name: /confidentiality 5/ }).click();
    await form.locator("label", { hasText: /./ }).filter({ has: page.locator("input[type=checkbox]") }).first().click();
    if (i === 0 || i === 3) await form.getByLabel("IDCF Data Security Level").selectOption({ label: "DSL-3" });
    if (i < 3) await form.getByRole("button", { name: "Save crown jewel" }).click();
  }
  await shot(page, "03-crown-jewels");
  await page.locator("form").first().getByRole("button", { name: "Save crown jewel" }).click();
  await next(page);

  // 4. Controls: a realistic spread of answers, mostly in place.
  const pattern = ["Yes", "Yes", "Partial", "Yes", "No", "Yes", "Unknown", "Yes", "Partial", "Yes", "No", "Yes"];
  const chips = page.getByRole("button", { name: /\d+\/\d+$/ });
  let n = 0;
  for (let c = 0; c < (await chips.count()); c++) {
    await chips.nth(c).click();
    const cards = page.locator("article[data-question]");
    for (let i = 0; i < (await cards.count()); i++) await cards.nth(i).getByRole("radio", { name: pattern[n++ % pattern.length], exact: true }).click();
  }
  await chips.first().click();
  // Search first, as it would push the question itself out of the picture.
  const find = page.getByTestId("find-question");
  await find.getByRole("searchbox").fill("phishing");
  await expect(find.getByRole("listitem").first()).toBeVisible();
  await find.screenshot({ path: join(OUT, "37-find-question.png"), animations: "disabled" });
  await find.getByRole("searchbox").fill("");
  // The first question, with its explanation, fix and references open.
  const question = page.locator("article[data-question]").first();
  await question.getByText("Why this matters and what good looks like").click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await question.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, "04-controls");
  await page.evaluate(() => window.scrollTo(0, 0));
  await next(page);

  // 5. SOC maturity (optional)
  await answerSoc(page);
  await page.getByRole("navigation", { name: "SOC maturity domains" }).getByRole("button").first().click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "05-soc-maturity");
  await next(page);

  // 6. AI register (optional): the example entries plus one real use case, shown on the example agent.
  await fillAiRegister(page);
  await page.getByRole("navigation", { name: "AI use cases" }).getByRole("button", { name: /Grant application triage agent/ }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "06-ai-register");
  // Element shots scroll the page, so keep the sticky header from covering them. The CSP allows no injected
  // stylesheets, so the properties are set through the CSSOM instead of a <style> tag.
  const stick = (value: string) =>
    page.evaluate((v) => {
      for (const el of [document.querySelector("header"), document.querySelector('nav[aria-label="Steps"]')]) {
        if (!(el instanceof HTMLElement)) continue;
        if (v) el.style.setProperty("position", v, "important");
        else el.style.removeProperty("position");
      }
    }, value);
  await stick("static");
  const card = (name: string) => page.locator("[data-ai-entry] > div").filter({ has: page.getByRole("heading", { name }) });
  await card("What it can do and reach").screenshot({ path: join(OUT, "07-ai-reach.png"), animations: "disabled" });
  await page.getByTestId("ai-gaps").screenshot({ path: join(OUT, "08-ai-readiness.png"), animations: "disabled" });
  await stick("");
  await next(page);

  // 7. Review, and its SOC and AI register cards
  await expect(page.getByRole("heading", { name: "Risk heatmap" })).toBeVisible();
  await shot(page, "09-review");
  // Plan the first few actions, so the card, the PDF roadmap and its findings show owners and due dates.
  const plan = page.getByTestId("plan-roadmap");
  await plan.locator("summary").click();
  await plan.getByRole("button", { name: /^Set \d+ missing due date/ }).first().click();
  const owners = ["Alex Chen", "Priya Nair", "Identity team", "Alex Chen", "Priya Nair", "Service desk"];
  for (const [i, owner] of owners.entries()) await plan.getByLabel(/^Owner for/).nth(i).fill(owner);
  // The panel is longer than the window, so photograph its first rows rather than the whole card.
  await stick("static");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await plan.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24));
  const fixFirst = (await page.getByTestId("fix-first").boundingBox())!;
  const top = (await plan.boundingBox())!.y;
  await page.screenshot({ path: join(OUT, "36-plan.png"), animations: "disabled", clip: { x: fixFirst.x, y: top, width: fixFirst.width, height: 860 - top } });
  await plan.locator("summary").click();
  await page.getByTestId("fix-first").screenshot({ path: join(OUT, "35-fix-first.png"), animations: "disabled" });
  await stick("");
  await page.getByTestId("soc-card").screenshot({ path: join(OUT, "10-review-soc.png"), animations: "disabled" });
  await page.getByTestId("ai-card").screenshot({ path: join(OUT, "11-review-ai.png"), animations: "disabled" });
  await next(page);

  // 8. Branding
  await page.getByLabel("Prepared by").fill("Alex Chen, IT Manager");
  // Filling the last field scrolls the page by an amount that varies between runs, so start from the top.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  await shot(page, "12-branding");
  await next(page);

  // 9. Report: download the PDF and render its key pages.
  // The downloads are below the summary and options, and are what the picture is for.
  await page.getByRole("button", { name: "Download accessible report (web page)" }).evaluate((b) => b.scrollIntoView({ block: "center" }));
  await shot(page, "13-report");
  await page.evaluate(() => window.scrollTo(0, 0));
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generate PDF report" }).click();
  const pdfPath = join(OUT, "report.pdf");
  await (await download).saveAs(pdfPath);
  const pages = await pdfText(new Uint8Array(readFileSync(pdfPath)));
  const report = pageFinder(pages);
  const aiPage = report.withText("The organisation's AI use cases and agents");
  const wanted: [string, number][] = [
    ["14-pdf-cover", 1],
    ["15-pdf-about", report.withText("Standards and guidance assessed against")],
    ["16-pdf-summary", report.ofSection("Executive summary")],
    ["17-pdf-risk-register", report.ofSection("Risk register")],
    ["18-pdf-roadmap", report.ofSection("Remediation roadmap")],
    ["19-pdf-frameworks", report.ofSection("Framework alignment")],
    // The page with the per-jewel Rule 2 checks, after the DSL tables.
    ["20-pdf-idcf", report.withText("Under IDCF Rule 2")],
    ["21-pdf-soc", report.ofSection("SOC maturity (indicative)")],
    ["22-pdf-soc-priorities", report.withText("Priorities to reach target")],
    ["23-pdf-ai-register", aiPage],
    // The example agent's readiness card, on the page after the register table.
    ["24-pdf-ai-use-case", aiPage + pages.slice(aiPage).findIndex((p) => p.includes("Fix:")) + 1],
    ["25-pdf-ai-dates", report.withText("Where the sources are unclear")],
  ];
  renderPages(pdfPath, wanted);
  rmSync(pdfPath);

  // 10. Phone
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Controls/ }).click();
  await shot(page, "26-mobile");
});

test("standalone AI register screenshots", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  await page.goto("./");

  // 1. The start screen's choice, then the standalone register.
  await shot(page, "27-ai-standalone-start");
  await page.getByRole("button", { name: "AI use-case register only" }).click();
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  await page.getByLabel(/^ABN/).fill("51824753556");
  await page.getByTestId("org-logo-input").setInputFiles("e2e/fixtures/logo.svg");
  await next(page);

  // 2. The register: example entries plus one real use case.
  await fillAiRegister(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "28-ai-standalone-register");
  await next(page);

  // 3. The standalone review, and the report step with its upgrade button.
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, "29-ai-standalone-review");
  await next(page);
  await next(page);
  await shot(page, "30-ai-standalone-report");

  // 4. The register PDF's cover, register table and key dates.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generate PDF report" }).click();
  const pdfPath = join(OUT, "ai-register.pdf");
  await (await download).saveAs(pdfPath);
  const pages = await pdfText(new Uint8Array(readFileSync(pdfPath)));
  const report = pageFinder(pages);
  const wanted: [string, number][] = [
    ["31-pdf-ai-register-cover", 1],
    ["32-pdf-ai-register-about", report.ofSection("About this register")],
    ["33-pdf-ai-register-table", report.withText("The organisation's AI use cases and agents")],
    ["34-pdf-ai-register-dates", report.withText("Where the sources are unclear")],
  ];
  renderPages(pdfPath, wanted);
  rmSync(pdfPath);
});

test("combined SOC-CMM report screenshots", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const workbook = (name: string, department: string, people: string) => ({
    name,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: sampleSocCmmXlsx({ department, people }),
  });
  await page.goto("./#/soc-report");
  await page.getByTestId("soc-group-input").setInputFiles([workbook("sydney.xlsx", "Sydney SOC", "3.60"), workbook("perth.xlsx", "Perth SOC", "1.20")]);
  await page.getByLabel(/^Context/).nth(0).fill("Our largest team. It covers hospitals and head office around the clock.");
  await page.getByLabel(/^Context/).nth(1).fill("Covers the west coast in business hours, and hands over to Sydney overnight.");
  await page.getByLabel(/^Introduction for the reader/).fill("We assessed both security operations teams to decide where next year's uplift funding goes.");
  await page.getByLabel("Organisation").fill("Riverbend Health");
  await page.getByLabel("Prepared for").fill("Executive Leadership Team");
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  await shot(page, "38-soc-combine");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  const pdfPath = join(OUT, "soc-combined.pdf");
  await (await download).saveAs(pdfPath);
  const report = pageFinder(await pdfText(new Uint8Array(readFileSync(pdfPath))));
  renderPages(pdfPath, [
    ["39-pdf-soc-combined-summary", report.ofSection("Executive summary")],
    ["40-pdf-soc-combined-domains", report.ofSection("Domains side by side")],
  ]);
  rmSync(pdfPath);
});
