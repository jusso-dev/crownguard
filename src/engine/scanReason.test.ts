import { describe, expect, it } from "vitest";
import type { ImportMapping } from "../content/schema";
import type { ScanStatus } from "../format/vocab";
import { scanReason } from "./scanReason";

type Mapping = ImportMapping["mappings"][number];
const RATIONALE = "Backups exist; who can delete them isn't checked.";

function reason(statuses: Record<string, ScanStatus>, suggested: "yes" | "partial" | "no" | undefined, over: Partial<Mapping> = {}) {
  const mapping = { id: "x", name: "Scanner", platform: "aws", url: "https://example.com", mappings: [{ question: "Q1", checks: ["A", "B"], rationale: RATIONALE, ...over }] } as ImportMapping;
  return scanReason([mapping], "Q1", {
    source: "Scanner",
    tool: "Scanner",
    tenant: "t",
    scannedAt: "2026-12-01",
    suggested,
    checks: Object.entries(statuses).map(([id, status]) => ({ id, status, setting: "", current: "", expected: "" })),
  });
}
const about = `About these checks: ${RATIONALE}`;

describe("why a scan suggested an answer", () => {
  it("explains a Partial from checks that all passed", () => {
    const r = reason({ A: "pass", B: "pass" }, "partial", { cap: "partial" });
    expect(r.partOnly).toBe(true);
    expect(r.lines).toEqual(["The checks passed, but they cover only part of this question, so a scan can't show Yes.", about]);
  });

  it("explains a Partial from mixed or unsettled checks", () => {
    expect(reason({ A: "pass", B: "fail" }, "partial").lines[0]).toBe("Some checks passed and others didn't.");
    expect(reason({ A: "pass", B: "review" }, "partial").lines[0]).toBe("Some checks passed, but the scan couldn't settle the others.");
    expect(reason({ A: "warning", B: "warning" }, "partial").lines[0]).toBe("The checks found this only partly in place.");
    expect(reason({ A: "pass", B: "fail" }, "partial", { failIsInconclusive: true }).lines[0]).toMatch(/^Some checks passed\. The ones that failed can fail when nothing is wrong/);
  });

  it("explains why it couldn't decide", () => {
    expect(reason({ A: "review", B: "info" }, undefined).lines[0]).toBe("None of these checks gave a clear pass or fail.");
    expect(reason({ A: "fail", B: "fail" }, undefined, { failIsInconclusive: true }).lines[0]).toBe("These checks can fail when nothing is wrong, so a fail isn't read as No.");
  });

  it("adds no reason to a plain Yes or No, but says which checks the scan left out", () => {
    expect(reason({ A: "fail", B: "fail" }, "no").lines).toEqual([about]);
    const r = reason({ A: "pass" }, "yes");
    expect(r.lines).toEqual([about, "1 of the 2 checks for this question wasn't in the scan: B. A scan can leave out checks for services it didn't find or wasn't set to look at, so check that the answer covers every service in use."]);
    expect(reason({ A: "pass" }, "yes", { checks: ["A", ..."BCDEFG"] }).lines[1]).toContain("6 of the 7 checks for this question weren't in the scan: B, C, D, E and 2 more.");
  });

  it("doesn't claim every check passed when the saved list may have been cut", () => {
    const r = reason(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`A${i}`, "pass" as const])), "partial", { cap: "partial" });
    expect(r.partOnly).toBe(false);
    expect(r.lines).toEqual(["Only the first 50 results are kept here. The scan may have had more, and the suggestion took all of them into account.", about]);
  });

  it("doesn't contradict evidence saved under an older mapping", () => {
    expect(reason({ A: "fail", B: "review" }, undefined).lines[0]).toBe("The checks gave a result, but crownguard didn't suggest an answer from it when this scan was imported.");
    const r = reason({ A: "pass", B: "pass" }, "partial");
    expect(r.partOnly).toBe(false);
    expect(r.lines[0]).toBe("The checks passed, but crownguard suggested only Partial when this scan was imported.");
  });

  it("matches a ScubaGoggles policy whatever its version", () => {
    expect(reason({ "GWS.GMAIL.7.3v0.6": "pass" }, "yes", { checks: ["GWS.GMAIL.7.3v1"] }).lines).toEqual([about]);
  });

  it("says nothing about a scanner or question it has no mapping for", () => {
    const evidence = { source: "Other", tool: "Other", tenant: "t", scannedAt: "2026-12-01", suggested: "yes" as const, checks: [] };
    expect(scanReason([], "Q1", evidence)).toEqual({ partOnly: false, lines: [] });
  });
});
