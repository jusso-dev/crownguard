import { describe, expect, it } from "vitest";
import { catalogue } from "../content/catalogue";
import { assessmentRoadmap } from "../engine/roadmap";
import { fixtureAssessment } from "./fixture";
import { planCalendar } from "./planCalendar";

const AT = new Date("2026-12-27T10:30:00Z");

/** Undo line folding, then split into events of property name to value. */
function events(ics: string) {
  const lines = ics.replace(/\r\n /g, "").split("\r\n");
  return lines.join("\n").split("BEGIN:VEVENT\n").slice(1).map((block) =>
    Object.fromEntries(block.split("\nEND:VEVENT")[0].split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)])),
  );
}

function plannedAssessment() {
  const a = fixtureAssessment(catalogue, ["microsoft"]);
  a.createdAt = "2026-12-01T00:00:00.000Z";
  const [first, second, third] = assessmentRoadmap(catalogue, a).map((r) => r.question.id);
  a.actions = { [first]: { owner: "Chen, Alex; IT", due: "2027-02-28" }, [second]: { due: "2026-12-31" }, [third]: { owner: "Priya Nair" } };
  return { a, first, second, third };
}

describe("remediation plan calendar", () => {
  it("writes one all-day event for each open action with a due date", () => {
    const { a, first, second } = plannedAssessment();
    const { ics, events: count } = planCalendar(catalogue, a, AT);
    const [one, two, ...rest] = events(ics);
    expect(count).toBe(2);
    expect(rest).toEqual([]);
    expect(one).toMatchObject({
      UID: `${first}-20261201T000000000Z@crownguard`,
      DTSTAMP: "20261227T103000Z",
      "DTSTART;VALUE=DATE": "20270228",
      "DTEND;VALUE=DATE": "20270301",
      CLASS: "PRIVATE",
      TRANSP: "TRANSPARENT",
    });
    expect(two).toMatchObject({ SUMMARY: `Security action due: ${second}`, "DTSTART;VALUE=DATE": "20261231", "DTEND;VALUE=DATE": "20270101" });
    expect(two.DESCRIPTION).toContain("Owner: not set");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("keeps the gap, the owner and the crown jewels out of the title", () => {
    const { a, first } = plannedAssessment();
    const [one] = events(planCalendar(catalogue, a, AT).ics);
    expect(one.SUMMARY).toBe(`Security action due: ${first}`);
  });

  it("escapes text so an owner or note can't add lines or properties of its own", () => {
    const { a, first } = plannedAssessment();
    a.actions![first] = { owner: "Alex\r\nATTACH:https://example.invalid\\;x,y", due: "2027-02-28" };
    const { ics } = planCalendar(catalogue, a, AT);
    expect(ics).not.toMatch(/^ATTACH/m);
    expect(events(ics)[0].DESCRIPTION).toContain("Owner: Alex\\nATTACH:https://example.invalid\\\\\\;x\\,y\\n");
  });

  it("folds long lines at 75 bytes without splitting a character", () => {
    const { a, first } = plannedAssessment();
    a.actions![first] = { owner: "身份团队🔐".repeat(20), due: "2027-02-28" };
    const { ics } = planCalendar(catalogue, a, AT);
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).byteLength).toBeLessThanOrEqual(75);
    expect(events(ics)[0].DESCRIPTION).toContain("身份团队🔐".repeat(20));
  });

  it("leaves out closed controls and gives a valid, empty calendar when nothing is dated", () => {
    const { a, first, second } = plannedAssessment();
    a.answers[first] = "yes";
    expect(events(planCalendar(catalogue, a, AT).ics).map((e) => e.SUMMARY)).toEqual([`Security action due: ${second}`]);
    a.actions = undefined;
    const empty = planCalendar(catalogue, a, AT);
    expect(empty.events).toBe(0);
    expect(empty.ics).not.toContain("VEVENT");
  });
});
