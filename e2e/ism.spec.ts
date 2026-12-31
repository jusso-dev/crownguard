import { expect, test } from "@playwright/test";
import { releaseMonth } from "../scripts/ism/build";
import { headerTag } from "../scripts/lib/pins";
import { readRepoFile } from "../scripts/lib/repo";
import { ISM } from "../scripts/lib/upstreams";
import { expectReport, runJourney } from "./journey";

test("ISMs map into findings and the PDF, and a chosen baseline annotates without touching scores", async ({ page }) => {
  const pages = await runJourney(page, "Microsoft 365", { ismBaseline: "PROTECTED" });
  expectReport(pages);
  const all = pages.join("\n");
  // ISM refs sit alongside the other frameworks in the findings detail, labelled with the release.
  const release = releaseMonth(headerTag(readRepoFile(ISM.idsFile)));
  expect(all).toContain(`ISM (${release.short}) ISM-`);
  expect(all).toContain(`Australian Government Information Security Manual (${release.long} release)`);
  expect(all).toContain(`ISM (${release.short}) controls`);
  expect(all).toContain("not an IRAP assessment or a statement of applicability");
  // The chosen baseline annotates the findings that touch it and adds a count to the summary.
  expect(all).toContain("Touches the ISM PROTECTED baseline");
  expect(all).toMatch(/The PROTECTED baseline covers \d+ of the \d+ findings in this report/);
  await expect(page.getByText(/PROTECTED: \d+ of \d+ findings annotated/)).toBeVisible();
});
