import { expect, it, vi } from "vitest";
import { emptyAssessment } from "../format/empty";
import { parseSocGroupFile, type SocGroupInput } from "../format/socGroup";
import { importLimits } from "./limits";
import { socSetFile } from "./socEntry";

vi.mock("./limits", async (original) => {
  const actual = await original<typeof import("./limits")>();
  Object.assign(actual.importLimits, { maxAssessmentBytes: 4096 });
  return actual;
});

it("won't save a report set that would be too big to open again", () => {
  const set = (about: string): SocGroupInput => ({ org: "Riverbend Health", branding: emptyAssessment().branding, view: "teams", about, entries: [] });
  const small = socSetFile(set("Why"));
  expect(parseSocGroupFile(JSON.parse(small)).about).toBe("Why");
  // Counted in bytes, as it is when opened, not in characters.
  const text = "é".repeat(2000);
  expect(socSetFile(set("e".repeat(2000))).length).toBeLessThan(importLimits.maxAssessmentBytes);
  expect(() => socSetFile(set(text))).toThrow(/Split it into smaller sets/);
});
