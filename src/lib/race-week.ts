import "server-only";

import type { AppSupabaseClient } from "@/lib/supabase/types";
import type { LeagueSeason } from "@/lib/seasons";
import type { SeasonParticipation } from "@/lib/season-participation";
import { isRegisteredForSeason } from "@/lib/season-participation";
import { getPreviousRaceResultsGate } from "@/lib/pickem-results-gate";
import { nextPickWindow, pickWindowOpensAt, pickWindowReleaseState } from "@/lib/pick-windows";
import { INDY_QUALIFYING_LABEL, INDY_QUALIFYING_MESSAGE, scheduledPickMessage } from "@/lib/pick-release-copy";
import {
  hasCompleteIndyQualifyingField,
  pickLockAtForRace,
  type RacePickFormat
} from "@/lib/race-format";

export type RaceWeekRace = {
  field_frozen_at: string | null;
  id: number;
  pick_format: RacePickFormat;
  pick_window_key: string;
  qualifying_start_at: string;
  race_date: string;
  race_name: string;
  results_status: "draft" | "published";
  round_number: number;
  season_id: number;
};

export type RaceWeekPick = {
  id: number;
  race_id: number;
  updated_at: string;
};

export type RaceWeekStatus =
  | "form_open"
  | "form_pending"
  | "locked"
  | "no_race"
  | "no_season"
  | "picks_saved"
  | "registration_required"
  | "season_complete"
  | "season_results_pending"
  | "waiting_qualifying"
  | "waiting_results";

export type RaceWeekAction = {
  body: string;
  href: string;
  label: string;
  statusLabel: string;
  status: RaceWeekStatus;
  title: string;
};

export type RaceWeekAdminReadiness = {
  fieldDriverCount: number;
  frozenRaceCount: number;
  pickCount: number;
  registeredTeamCount: number;
};

export type RaceWeekState = {
  action: RaceWeekAction;
  adminReadiness: RaceWeekAdminReadiness | null;
  currentRace: RaceWeekRace | null;
  isDoubleheader: boolean;
  pickByRaceId: Map<number, RaceWeekPick>;
  pickLockAt: string | null;
  pickOpenAt: string | null;
  previousResultsBlocked: boolean;
  races: RaceWeekRace[];
  savedRaceCount: number;
  windowComplete: boolean;
};

type LoadRaceWeekStateInput = {
  activeSeason: LeagueSeason | null;
  isAdmin: boolean;
  participation: SeasonParticipation | null;
  supabase: AppSupabaseClient;
  userId: string;
  now?: Date;
};

const RACE_FIELDS =
  "id,race_name,pick_format,pick_window_key,qualifying_start_at,race_date,results_status,season_id,round_number,field_frozen_at";

const PICK_FIELDS = "id,race_id,updated_at";

const actionForState = ({
  activeSeason,
  currentRace,
  isAdmin,
  isDoubleheader,
  release,
  pickOpenAt,
  picksLocked,
  previousResults,
  registered,
  seasonRaces,
  savedRaceCount,
  savedRaceId,
  windowComplete,
  windowLength
}: {
  activeSeason: LeagueSeason | null;
  currentRace: RaceWeekRace | null;
  isAdmin: boolean;
  isDoubleheader: boolean;
  release: ReturnType<typeof pickWindowReleaseState> | null;
  pickOpenAt: string | null;
  picksLocked: boolean;
  previousResults: { message: string; raceId: number } | null;
  registered: boolean;
  seasonRaces: readonly RaceWeekRace[];
  savedRaceCount: number;
  savedRaceId: number | undefined;
  windowComplete: boolean;
  windowLength: number;
}): RaceWeekAction => {
  if (!activeSeason) {
    return {
      body: "The season has closed. Explore past champions and final standings while the next season is being prepared.",
      href: "/leaderboard?tab=hall",
      label: "View league history",
      status: "no_season",
      statusLabel: "Off-season",
      title: "Between seasons"
    };
  }

  if (!currentRace && seasonRaces.length > 0) {
    const pendingResultRace = seasonRaces.find((race) => race.results_status !== "published");
    if (pendingResultRace) {
      return {
        body: `The ${activeSeason.seasonYear} standings will be final once all race results are posted. You can view the current standings in the meantime.`,
        href: isAdmin
          ? `/admin?tab=results&result_race_id=${pendingResultRace.id}`
          : "/leaderboard?tab=picks&race_id=" + pendingResultRace.id,
        label: isAdmin ? "Post race results" : "View race picks",
        status: "season_results_pending",
        statusLabel: "Results Pending",
        title: "Awaiting final results"
      };
    }

    return {
      body: `All results for the ${activeSeason.seasonYear} season have been posted. View the final standings to see where every team finished.`,
      href: "/leaderboard",
      label: "View Leaderboard",
      status: "season_complete",
      statusLabel: "Season Complete",
      title: "Final standings are ready"
    };
  }

  if (!registered) {
    return {
      body: `Confirm your team for the ${activeSeason.seasonYear} season before making picks.`,
      href: "/season-registration",
      label: "Register for season",
      status: "registration_required",
      statusLabel: "Registration Needed",
      title: "Join this season"
    };
  }

  if (!currentRace) {
    return {
      body: `Registration is open. The league administrator will post the first ${activeSeason.seasonYear} race when the schedule is ready.`,
      href: "/leaderboard?tab=hall",
      label: "View league history",
      status: "no_race",
      statusLabel: "Schedule Pending",
      title: "First race coming soon"
    };
  }

  if (picksLocked) {
    return {
      body: windowComplete
        ? (isDoubleheader ? "Both race submissions are saved." : "Your submission is saved.")
        : "The pick deadline has passed. Results will appear after publication.",
      href: savedRaceId !== undefined
        ? "/picks?race_id=" + savedRaceId
        : "/leaderboard?tab=picks&race_id=" + currentRace.id,
      label: savedRaceId !== undefined ? "Review my picks" : "View race picks",
      status: "locked",
      statusLabel: "Locked",
      title: windowComplete ? "Picks saved and locked" : "Picks are locked"
    };
  }

  if (release === "scheduled" && pickOpenAt) {
    return {
      body: scheduledPickMessage(pickOpenAt),
      href: `/picks?race_id=${currentRace.id}`,
      label: "View race",
      status: "form_pending",
      statusLabel: "Scheduled",
      title: "Picks open Monday"
    };
  }

  if (release === "waiting_qualifying") {
    return {
      body: INDY_QUALIFYING_MESSAGE,
      href: isAdmin
        ? `/admin?tab=race-week&phase=preparation&result_race_id=${currentRace.id}`
        : `/picks?race_id=${currentRace.id}`,
      label: isAdmin ? "Import qualifying order" : "View race",
      status: "waiting_qualifying",
      statusLabel: INDY_QUALIFYING_LABEL,
      title: INDY_QUALIFYING_LABEL
    };
  }

  if (release === "waiting_results" && previousResults) {
    return {
      body: previousResults.message,
      href: isAdmin
        ? "/admin?tab=results&result_race_id=" + previousResults.raceId
        : "/leaderboard?tab=picks&race_id=" + previousResults.raceId,
      label: isAdmin ? "Publish results" : "View race picks",
      status: "waiting_results",
      statusLabel: "Waiting for results",
      title: "Waiting on results"
    };
  }

  if (windowComplete) {
    return {
      body: `No action needed. ${isDoubleheader ? "Both race picks are" : "Your picks are"} already in.`,
      href: `/picks?race_id=${currentRace.id}`,
      label: "Review picks",
      status: "picks_saved",
      statusLabel: "Picks Saved",
      title: "Picks are in"
    };
  }

  return {
    body: isDoubleheader
      ? `${savedRaceCount}/${windowLength} races saved. Complete both before the shared deadline.`
      : `${currentRace.race_name} is open. Submit one driver from every group before lock.`,
    href: `/picks?race_id=${currentRace.id}`,
    label: "Make picks",
    status: "form_open",
    statusLabel: isDoubleheader ? `${savedRaceCount}/${windowLength} Saved` : "Form Open",
    title: isDoubleheader && savedRaceCount > 0 ? "Complete your picks" : "Make your picks"
  };
};

export async function loadRaceWeekState({
  activeSeason,
  isAdmin,
  participation,
  supabase,
  userId,
  now = new Date()
}: LoadRaceWeekStateInput): Promise<RaceWeekState> {
  if (!activeSeason) {
    return {
      action: actionForState({
        activeSeason,
        currentRace: null,
        isAdmin,
        isDoubleheader: false,
        release: null,
        pickOpenAt: null,
        picksLocked: false,
        previousResults: null,
        registered: false,
        seasonRaces: [],
        savedRaceCount: 0,
        savedRaceId: undefined,
        windowComplete: false,
        windowLength: 0
      }),
      adminReadiness: null,
      currentRace: null,
      isDoubleheader: false,
      pickByRaceId: new Map(),
      pickLockAt: null,
      pickOpenAt: null,
      previousResultsBlocked: false,
      races: [],
      savedRaceCount: 0,
      windowComplete: false
    };
  }

  const { data: raceRows, error: racesError } = await supabase
    .from("races")
    .select(RACE_FIELDS)
    .eq("season_id", activeSeason.id)
    .eq("is_archived", false)
    .order("round_number", { ascending: true })
    .returns<RaceWeekRace[]>();

  if (racesError) {
    throw new Error(`Failed loading race-week schedule: ${racesError.message}`);
  }

  const seasonRaces = raceRows ?? [];
  const races = nextPickWindow(seasonRaces, now);
  const pickOpenAt = pickWindowOpensAt(races);
  const { data: pickRows, error: picksError } = races.length > 0
    ? await supabase
        .from("picks")
        .select(PICK_FIELDS)
        .eq("user_id", userId)
        .in("race_id", races.map((race) => race.id))
        .returns<RaceWeekPick[]>()
    : { data: [], error: null };

  if (picksError) {
    throw new Error(`Failed loading race-week submissions: ${picksError.message}`);
  }

  const pickByRaceId = new Map((pickRows ?? []).map((pick) => [pick.race_id, pick]));
  const missingRace = races.find((race) => !pickByRaceId.has(race.id)) ?? null;
  const currentRace = missingRace ?? races[0] ?? null;
  const savedRaceCount = races.filter((race) => pickByRaceId.has(race.id)).length;
  const windowComplete = races.length > 0 && savedRaceCount === races.length;
  const isDoubleheader = races.length > 1;
  const pickLockAt = currentRace ? pickLockAtForRace(currentRace) : null;
  const picksLocked = pickLockAt ? Date.parse(pickLockAt) <= now.getTime() : false;
  const previousResultsGate = currentRace
    ? await getPreviousRaceResultsGate(supabase, currentRace, {
        includeDiagnostics: isAdmin,
        seasonRaces
      })
    : null;
  const previousResults = previousResultsGate?.status === "blocked"
    ? {
        message: previousResultsGate.shortMessage,
        raceId: previousResultsGate.previousRaces.find(({ id }) =>
          seasonRaces.some((race) => race.id === id && race.results_status !== "published")
        )?.id ?? previousResultsGate.previousRace.id
      }
    : null;
  const registered = isRegisteredForSeason(participation);
  let awaitingIndyQualifying = false;
  if (registered && !picksLocked && !previousResults && currentRace?.pick_format === "indy_500" &&
      pickOpenAt && now.getTime() >= Date.parse(pickOpenAt)) {
    const { data, error } = await supabase.from("race_driver_groups")
      .select("group_number,qualifying_position")
      .eq("race_id", currentRace.id);
    if (error) throw new Error(`Failed checking Indy 500 qualifying: ${error.message}`);
    awaitingIndyQualifying = !hasCompleteIndyQualifyingField(data ?? []);
  }
  const release = pickOpenAt ? pickWindowReleaseState({
    opensAt: pickOpenAt,
    now: now.getTime(),
    previousResultsPublished: !previousResults,
    awaitingIndyQualifying
  }) : null;

  let adminReadiness: RaceWeekAdminReadiness | null = null;
  if (isAdmin && currentRace) {
    const [registrationCount, pickCount, fieldCount] = await Promise.all([
      supabase
        .from("season_participants")
        .select("profile_id", { count: "exact", head: true })
        .eq("season_id", activeSeason.id)
        .eq("status", "registered"),
      supabase
        .from("picks")
        .select("id", { count: "exact", head: true })
        .in("race_id", races.map((race) => race.id)),
      supabase
        .from("race_driver_groups")
        .select("driver_id", { count: "exact", head: true })
        .in("race_id", races.map((race) => race.id))
    ]);
    const readinessError =
      registrationCount.error?.message ?? pickCount.error?.message ?? fieldCount.error?.message;
    if (readinessError) {
      throw new Error(`Failed loading race-week readiness: ${readinessError}`);
    }

    adminReadiness = {
      fieldDriverCount: fieldCount.count ?? 0,
      frozenRaceCount: races.filter((race) => race.field_frozen_at).length,
      pickCount: pickCount.count ?? 0,
      registeredTeamCount: registrationCount.count ?? 0
    };
  }

  return {
    action: actionForState({
      activeSeason,
      currentRace,
      isAdmin,
      isDoubleheader,
      release,
      pickOpenAt,
      picksLocked,
      previousResults,
      registered,
      seasonRaces,
      savedRaceCount,
      savedRaceId: races.find((race) => pickByRaceId.has(race.id))?.id,
      windowComplete,
      windowLength: races.length
    }),
    adminReadiness,
    currentRace,
    isDoubleheader,
    pickByRaceId,
    pickLockAt,
    pickOpenAt,
    previousResultsBlocked: previousResults !== null,
    races,
    savedRaceCount,
    windowComplete
  };
}
