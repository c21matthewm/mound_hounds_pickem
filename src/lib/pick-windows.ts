import { formatLeagueDateTimeLocalInput, parseLeagueDateTimeLocalInput } from "@/lib/timezone";

export type PickWindowRace = {
  id: number;
  pick_window_key: string;
  race_date: string;
  round_number: number;
};

const byRound = <T extends PickWindowRace>(left: T, right: T): number =>
  left.round_number - right.round_number || left.id - right.id;

export const racesInPickWindow = <T extends PickWindowRace>(
  races: readonly T[],
  anchor: T
): T[] =>
  races
    .filter((race) => race.pick_window_key === anchor.pick_window_key)
    .sort(byRound);

export const nextPickWindow = <T extends PickWindowRace>(
  races: readonly T[],
  now: Date
): T[] => {
  const nextRace =
    [...races]
      .sort(byRound)
      .find((race) => Date.parse(race.race_date) > now.getTime()) ?? null;

  return nextRace ? racesInPickWindow(races, nextRace) : [];
};

export const pickWindowRoundLabel = (races: readonly PickWindowRace[]): string => {
  const rounds = races.map((race) => race.round_number).sort((left, right) => left - right);
  if (rounds.length === 0) {
    return "";
  }
  if (rounds.length === 1) {
    return `R${rounds[0]}`;
  }
  return `R${rounds[0]}-R${rounds[rounds.length - 1]}`;
};

export const pickWindowDisplayName = (
  races: readonly PickWindowRace[],
  fallbackRaceName: string
): string => (races.length > 1 ? "Doubleheader weekend" : fallbackRaceName);

/** The earliest race in a shared window sets its race week in Indianapolis. */
export const pickWindowOpensAt = (
  windowRaces: readonly Pick<PickWindowRace, "race_date">[]
): string | null => {
  if (windowRaces.length === 0) return null;

  const earliestStart = Math.min(...windowRaces.map(race => Date.parse(race.race_date)));
  if (!Number.isFinite(earliestStart)) throw new Error("Invalid pick window race date.");

  // Do weekday arithmetic on the local calendar, then resolve the offset at Monday midnight.
  const raceDay = formatLeagueDateTimeLocalInput(new Date(earliestStart).toISOString()).slice(0, 10);
  const monday = new Date(raceDay + "T00:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const opensAt = parseLeagueDateTimeLocalInput(monday.toISOString().slice(0, 10) + "T00:00");
  if (!opensAt) throw new Error("Invalid race-week Monday.");
  return opensAt;
};

export const pickWindowReleaseState = ({
  opensAt, now, previousResultsPublished, awaitingIndyQualifying
}: {
  opensAt: string;
  now: number;
  previousResultsPublished: boolean;
  awaitingIndyQualifying: boolean;
}) => {
  if (now < Date.parse(opensAt)) return "scheduled";
  if (!previousResultsPublished) return "waiting_results";
  if (awaitingIndyQualifying) return "waiting_qualifying";
  return "open";
};
