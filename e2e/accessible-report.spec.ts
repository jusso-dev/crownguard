import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { sampleSocCmmXlsx } from "../src/imports/socCmmSample";
import { downloadReport, runJourney } from "./journey";

/** Open a downloaded page on its own and check it: nothing else loaded, keyboard, axe, narrow screens and paper. */
async function expectAccessible(context: BrowserContext, file: string, title: RegExp, section: string) {
  const report = await context.newPage();
  const loaded: string[] = [];
  report.on("request", (r) => loaded.push(r.url()));
  await report.goto(pathToFileURL(file).href);
  expect(loaded).toHaveLength(1);
  await expect(report.getByRole("heading", { level: 1 })).toHaveText(title);

  // The first stop goes to the report, and the contents move through it.
  await report.keyboard.press("Tab");
  await expect(report.getByRole("link", { name: "Skip to the report" })).toBeFocused();
  await report.keyboard.press("Enter");
  await expect(report.getByRole("main")).toBeFocused();
  await report.getByRole("navigation").getByRole("link", { name: section, exact: true }).click();
  await expect(report.getByRole("heading", { level: 2, name: section, exact: true })).toBeInViewport();

  for (const width of [1280, 320]) {
    await report.setViewportSize({ width, height: 800 });
    const { violations } = await new AxeBuilder({ page: report }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].target.join(" ")}`), `${width}px`).toEqual([]);
    // Only the tables scroll sideways, never the page.
    expect(await report.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}px`).toBeLessThanOrEqual(0);
  }

  // Printed on A4, no table may run off the page: there is nothing to scroll on paper.
  await report.emulateMedia({ media: "print" });
  await report.setViewportSize({ width: 718, height: 1000 });
  const cutOff = await report.evaluate(() =>
    [...document.querySelectorAll("table")].filter((t) => t.offsetWidth > t.parentElement!.clientWidth).map((t) => t.caption!.textContent),
  );
  expect(cutOff).toEqual([]);
}

test("the full report downloads as a web page that passes the accessibility checks on its own", async ({ page, context }, testInfo) => {
  test.slow();
  const file = testInfo.outputPath("report.html");
  await runJourney(page, "Microsoft 365", {
    jewelCount: 2,
    soc: true,
    ai: true,
    essentials: "enterprise-it",
    generatePdf: async () => {
      // The label wraps inside the button on a narrow screen instead of being clipped.
      const { width, height } = page.viewportSize()!;
      await page.setViewportSize({ width: 320, height });
      const button = page.getByRole("button", { name: "Download accessible report (web page)" });
      expect(await button.evaluate((b) => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
      await page.setViewportSize({ width, height });
      const download = page.waitForEvent("download");
      await button.click();
      const saved = await download;
      expect(saved.suggestedFilename()).toMatch(/-crown-jewel-risk-\d{4}-\d{2}-\d{2}-\d{4}\.html$/);
      await saved.saveAs(file);
      await expect(page.getByText("Accessible report downloaded. Check your downloads folder.")).toBeVisible();
      // The journey goes on to read the PDF.
      return downloadReport(page);
    },
  });

  await expectAccessible(context, file, /^Crown-jewel risk assessment: /, "Risk register");
});

test("the standalone AI register downloads as a web page that passes the same checks", async ({ page, context }, testInfo) => {
  const file = testInfo.outputPath("register.html");
  await page.goto("./#/ai-register");
  await page.getByLabel("Organisation name").fill("Riverbend Health");
  const next = () => page.getByRole("button", { name: /^Next:/ }).click();
  await next();
  await page.getByRole("button", { name: "Load example entries" }).click();
  await next();
  await next();
  await next();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download accessible report (web page)" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/^riverbend-health-ai-use-case-register-\d{4}-\d{2}-\d{2}-\d{4}\.html$/);
  await saved.saveAs(file);
  await expectAccessible(context, file, /^AI use-case register: Riverbend Health$/, "Use cases");
});

test("a SOC maturity report, and several combined, download as web pages that pass the same checks", async ({ page, context }, testInfo) => {
  test.slow();
  const workbook = (name: string, department: string, people: string) => ({
    name,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: sampleSocCmmXlsx({ department, people }),
  });
  const save = async (name: RegExp, to: string) => {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download accessible report (web page)" }).click();
    const saved = await download;
    expect(saved.suggestedFilename()).toMatch(name);
    await saved.saveAs(to);
  };
  const one = testInfo.outputPath("soc.html");
  await page.goto("./");
  await page.getByTestId("start-soc-xlsx-input").setInputFiles(workbook("sydney.xlsx", "Sydney SOC", "3.60"));
  await page.getByRole("navigation", { name: "Steps" }).getByRole("button", { name: /Report/ }).click();
  await save(/^sydney-soc-soc-maturity-\d{4}-\d{2}-\d{2}-\d{4}\.html$/, one);

  const several = testInfo.outputPath("soc-several.html");
  await page.getByRole("button", { name: "Combine with other SOC-CMM assessments" }).click();
  await page.getByTestId("soc-group-input").setInputFiles(workbook("perth.xlsx", "Perth SOC", "1.20"));
  await page.getByLabel("Organisation").fill("Riverbend Health");
  await save(/^riverbend-health-soc-comparison-report-\d{4}-\d{2}-\d{2}\.html$/, several);

  await expectAccessible(context, one, /^SOC maturity assessment: Sydney SOC$/, "Results");
  await expectAccessible(context, several, /^SOC maturity across assessments: Riverbend Health$/, "Domains side by side");
});

test("reading an old assessment and rebranding its report doesn't change the date of its answers", async ({ page }) => {
  await page.goto("./");
  // Last changed at 2:20 pm on 5 November 2026 in Sydney.
  await page.getByTestId("import-input").setInputFiles("e2e/fixtures/schema5.crownguard.json");
  await expect(page.getByText(/^Opened Schema Five Co/)).toBeVisible();
  const steps = page.getByRole("navigation", { name: "Steps" });
  await steps.getByRole("button", { name: /Controls/ }).click();
  await steps.getByRole("button", { name: /Branding/ }).click();
  await page.getByLabel("Prepared for").fill("The new board");
  // The header says when that was kept. After a reload it doesn't know, and doesn't offer the answers' date instead.
  const header = page.getByRole("banner");
  await expect(header).toContainText(/Saved in this browser · just now/);
  await page.reload();
  await page.getByRole("button", { name: "Continue where you left off" }).click();
  await expect(header).toContainText("Saved in this browser");
  await expect(header).not.toContainText("Nov 2026");
  await steps.getByRole("button", { name: /Report/ }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download accessible report (web page)" }).click();
  const report = await readFile((await (await download).path())!, "utf8");
  expect(report).toContain("The new board");
  expect(report).toMatch(/It reflects answers recorded as at 5 November 2026/);
});
