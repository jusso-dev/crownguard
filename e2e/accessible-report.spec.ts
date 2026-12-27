import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { downloadReport, runJourney } from "./journey";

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

  const report = await context.newPage();
  const loaded: string[] = [];
  report.on("request", (r) => loaded.push(r.url()));
  await report.goto(pathToFileURL(file).href);
  expect(loaded).toHaveLength(1);
  await expect(report.getByRole("heading", { level: 1 })).toHaveText(/^Crown-jewel risk assessment: /);

  // The first stop goes to the report, and the contents move through it.
  await report.keyboard.press("Tab");
  await expect(report.getByRole("link", { name: "Skip to the report" })).toBeFocused();
  await report.keyboard.press("Enter");
  await expect(report.getByRole("main")).toBeFocused();
  await report.getByRole("navigation").getByRole("link", { name: "Risk register", exact: true }).click();
  await expect(report.getByRole("heading", { level: 2, name: "Risk register", exact: true })).toBeInViewport();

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
});
