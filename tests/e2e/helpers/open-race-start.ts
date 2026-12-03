import { test } from "@playwright/test";
import { pickWindowOpensAt } from "../../../src/lib/pick-windows";

/** Keep live-clock fixtures inside the current Indianapolis race week on Sunday night. */
export function openRaceStart(now: Date, minutesAhead: number): Date {
  const candidate = new Date(now.getTime() + minutesAhead * 60_000);
  const monday = Date.parse(pickWindowOpensAt([{ race_date: candidate.toISOString() }])!);
  if (monday <= now.getTime()) return candidate;
  test.skip(monday - now.getTime() < 12 * 60_000, "The race week ends before this flow can complete.");
  return new Date(monday - 60_000);
}
