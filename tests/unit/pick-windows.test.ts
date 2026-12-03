import { describe, expect, it } from "vitest";
import { pickWindowOpensAt, pickWindowReleaseState } from "@/lib/pick-windows";

describe("race-week Monday in Indianapolis", () => {
  it.each([
    ["2027-03-07T17:00:00Z", "2027-03-01T05:00:00.000Z"],
    ["2027-03-14T17:00:00Z", "2027-03-08T05:00:00.000Z"],
    ["2027-03-21T17:00:00Z", "2027-03-15T04:00:00.000Z"],
    ["2027-11-07T17:00:00Z", "2027-11-01T04:00:00.000Z"],
    ["2027-01-03T17:00:00Z", "2026-12-28T05:00:00.000Z"],
    ["2027-06-07T03:59:59Z", "2027-05-31T04:00:00.000Z"],
    ["2027-06-07T04:00:00Z", "2027-06-07T04:00:00.000Z"]
  ])("opens the window for %s at %s", (race_date, monday) => {
    expect(pickWindowOpensAt([{ race_date }])).toBe(monday);
  });

  it("uses the first start of the doubleheader even when the second race is next week", () => {
    expect(pickWindowOpensAt([
      { race_date: "2027-06-07T19:00:00Z" },
      { race_date: "2027-06-06T19:00:00Z" }
    ])).toBe("2027-05-31T04:00:00.000Z");
  });

  it("requires a valid date for every scheduled race", () => {
    expect(pickWindowOpensAt([])).toBeNull();
    expect(() => pickWindowOpensAt([{ race_date: "" }])).toThrow();
  });

  it("waits for Monday, then all previous results, then Indy qualifying", () => {
    const opensAt = "2027-05-24T04:00:00Z";
    const now = Date.parse(opensAt);
    const pending = { opensAt, now, previousResultsPublished: false, awaitingIndyQualifying: true };
    expect(pickWindowReleaseState({ ...pending, now: now - 1 })).toBe("scheduled");
    expect(pickWindowReleaseState(pending)).toBe("waiting_results");
    expect(pickWindowReleaseState({ ...pending, previousResultsPublished: true })).toBe("waiting_qualifying");
    expect(pickWindowReleaseState({ ...pending, previousResultsPublished: true, awaitingIndyQualifying: false })).toBe("open");
  });
});
