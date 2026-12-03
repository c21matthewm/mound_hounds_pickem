import { SeasonRegistrationForm } from "@/components/season-registration-form";
import { createElement, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { RaceWeekSummary } from "@/components/race-week-summary";
import { RaceScheduleRefresh } from "@/components/race-schedule-refresh";
import { HallOfFameYearSelect } from "@/components/hall-of-fame-year-select";
import { PicksRaceSelect } from "@/components/picks-race-select";
import { AuthenticatedPageShell } from "@/components/authenticated-page-shell";
import { MobileActionDock } from "@/components/mobile-action-dock";
import { PwaProvider } from "@/components/pwa-provider";
import { InstallAppControls } from "@/components/install-app-controls";
import { SubmitButton } from "@/components/submit-button";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { AnalyticsRaceHistory } from "@/components/analytics-race-history";
import { FeedbackForm } from "@/components/feedback-form";
import { PickemForm } from "@/components/pickem-form";
import { PickSubmissionSnapshot } from "@/components/pick-submission-snapshot";
import { StandingsTable } from "@/components/standings-table";
import { PicksByRaceTable } from "@/components/picks-by-race-table";
import "@/app/globals.css";

const root = createRoot(document.getElementById("root"));
let sceneVersion = 0;
const fixtureArtwork = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
window.showPickScene = (name, preview) => {
  const count = name.startsWith("indy") ? 8 : 6;
  const presentation = name.endsWith("-presentation");
  const firstSubmission = name === "first" || name === "indy-first" || Boolean(preview);
  const groups = Array.from({ length: count }, (_, index) => ({
    groupNumber: index + 1, isTopGroup: index < 5,
    drivers: [1, 2].map(offset => ({ id: index * 2 + offset, driverName: `Fixture G${index + 1} Driver ${offset}`, imageUrl: null, championshipPoints: 0 }))
  }));
  if (preview) {
    const names = [
      ["Alex Morgan", "Jordan Reyes", "Sofia Bennett", "Connor Lee"],
      ["Maya Chen", "Elliot Hayes", "Camila Torres", "Liam Brooks"],
      ["Noah Walker", "Avery James", "Riley Foster", "Daniel Ortiz"],
      ["Logan Mills", "Sienna Cole", "Robin Grant", "Casey Reed"],
      ["Eva Moreno", "Nico Shaw", "Isaac Pike", "Drew Young"],
      ["Finley Cruz", "Blake Evans", "Emery Davis", "Jules Ross"]
    ];
    groups.forEach((group, index) => {
      group.drivers = names[index].map((driverName, driver) => ({
        id: index * 4 + driver + 1,
        driverName,
        imageUrl: null,
        championshipPoints: 154 - index * 19 - driver * 3
      }));
    });
  } else if (presentation) {
    groups[0].drivers[0].driverName = "Alexandra Montgomery-Worthington the Third";
    groups[0].drivers[1].driverName = "Morgan Reyes";
    groups[0].drivers[1].imageUrl = "data:image/gif;base64,broken";
    groups[1].drivers[0].imageUrl = fixtureArtwork;
  }
  const savedSelection = Object.fromEntries(groups.map(group => [group.groupNumber, firstSubmission ? null : group.drivers[0].id]));
  const props = {
    action: async form => {
      window.fixtureCalls.push(Object.fromEntries(form));
      if (name === "stalled") await new Promise(() => {});
    },
    canSubmit: name !== "locked", draftOwnerId: "fixture-user",
    existingAverageSpeed: firstSubmission ? "" : "135.500",
    existingSavedAt: firstSubmission ? null : "2027-05-01T12:00:00Z",
    groups, picksLocked: name === "locked", raceId: 1, savedSelection
  };
  root.render(createElement(PwaProvider, { key: ++sceneVersion },
    createElement(
      AuthenticatedPageShell,
      { title: "Pick'em Form", description: preview ? "Team Pacific Apex Racing" : undefined },
      presentation ? createElement(RaceWeekSummary, {
        banner: preview?.raceImage ?? "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAYAAAD5PA/NAAAACklEQVR4nGNgQAMAABEAAZHC/fQAAAAASUVORK5CYII=",
        context: "2027 · R7",
        status: "Open",
        timing: { label: "Pick deadline", dateTime: "2027-05-01T14:00:00Z" },
        title: "Long Beach Weekend Grand Prix",
        tone: "info"
      }, preview ? createElement("details", { className: "mt-2" },
          createElement("summary", { className: "min-h-11 w-fit cursor-pointer py-2.5 text-sm font-semibold text-blue-800" }, "Race details"),
          createElement("p", { className: "py-2 text-sm text-slate-700" }, "May 2, 2027 at 3:00 PM · League time")
        ) : null) : null,
      preview ? createElement(PickSubmissionSnapshot, { latestSavedAt: null, savedAverageSpeed: null, savedPicks: [] }) : null,
      createElement(PickemForm, props)
    )
  ));
};

window.showStandingsScene = (hasTeam) => {
  const rows = Array.from({ length: 55 }, (_, index) => ({
    change: 0,
    currentStanding: index === 30 ? 30 : index + 1,
    displayName: index === 29 ? "Zulu Racing" : `Fixture Team ${index + 1}`,
    racePointsByRaceId: { 1: 100 - index },
    totalPoints: 100 - index,
    userId: `team-${index}`
  }));
  root.render(createElement(
    AuthenticatedPageShell,
    { eyebrow: "League Data", title: "Leaderboard" },
    createElement(StandingsTable, {
      currentUserId: hasTeam ? "team-29" : "unranked-team",
      raceColumns: [{ raceId: 1, raceName: "Fixture race", roundNumber: 1 }],
      rows,
      seasonYear: 2027
    })
  ));
};

window.showRacePicksScene = (resultsPosted) => {
  const rows = [true, false].map((submittedPick, index) => ({
    averageSpeed: submittedPick ? 180 : null,
    displayName: submittedPick ? "Submitted Racing" : "Missing Racing",
    drivers: Array.from({ length: 8 }, (_, group) => ({
      driverName: submittedPick ? `Driver ${group + 1}` : null,
      points: resultsPosted ? (submittedPick ? 5 : 2) : null
    })),
    rank: resultsPosted ? index + 1 : null,
    submittedPick,
    teamName: submittedPick ? "Submitted Racing" : "Missing Racing",
    totalPoints: resultsPosted ? (submittedPick ? 40 : 16) : null,
    userId: `team-${index}`
  }));
  root.render(createElement(
    AuthenticatedPageShell,
    { eyebrow: "League Data", title: "Leaderboard" },
    createElement(PicksByRaceTable, { officialWinningAverageSpeed: 180, resultsPosted, rows })
  ));
};

function LeaderboardSelectors() {
  const [selection, setSelection] = useState({ raceId: 7, year: 2026 });

  useEffect(() => {
    window.fixtureNavigate = (href, options) => new Promise((resolve) => {
      window.fixtureCalls.push({ href, options });
      const params = new URLSearchParams(href.split("?")[1]);
      window.finishFixtureNavigation = () => {
        setSelection((previous) => ({
          raceId: Number(params.get("race_id")) || previous.raceId,
          year: Number(params.get("year")) || previous.year
        }));
        resolve();
      };
    });
    return () => { delete window.fixtureNavigate; };
  }, []);

  return createElement("div", null,
    createElement(HallOfFameYearSelect, { selectedYear: selection.year, years: [2026, 2025] }),
    createElement(PicksRaceSelect, {
      selectedRaceId: selection.raceId,
      races: [
        { raceId: 7, raceName: "Fictional race", roundNumber: 1 },
        { raceId: 8, raceName: "Another race", roundNumber: 2 }
      ]
    })
  );
}

window.showPwaScene = () => {
  root.render(createElement(PwaProvider, { key: ++sceneVersion },
    createElement("main", null,
      createElement(InstallAppControls),
      createElement("form", { onSubmit: event => { event.preventDefault(); window.fixtureCalls.push({ action: "generic" }); } },
        createElement(SubmitButton, null, "Save changes"),
        createElement(ConfirmSubmitButton, { confirmMessage: "Apply?" }, "Confirm changes"),
        createElement("button", { type: "submit" }, "Plain submit")
      ),
      createElement(LeaderboardSelectors)
    )
  ));
};

window.showFrameScene = (maxWidth) => {
  root.render(createElement(PwaProvider, { key: ++sceneVersion },
    createElement(AuthenticatedPageShell, { eyebrow: "Race picks", title: "Pick'em Form", maxWidth },
      createElement("p", null, "Fictional league content"),
      createElement(MobileActionDock, null, createElement("button", { type: "button", className: "min-h-11" }, "Save draft"))
    )
  ));
};

window.showRefreshScene = ({ lockAfter = 1_800_000, pickOpenAt, pollWhileBlocked = false } = {}) => {
  const pickLockAt = new Date(Date.now() + lockAfter).toISOString();
  const raceStartAt = new Date(Date.now() + lockAfter + 1_800_000).toISOString();
  const version = ++sceneVersion;
  const renderRefreshScene = (blocked) => {
    root.render(createElement(PwaProvider, { key: version }, createElement("main", null,
      createElement("p", null, "Schedule refresh fixture"),
      createElement("p", null, blocked ? "Waiting for results" : "Picks open"),
      createElement(RaceScheduleRefresh, { pickLockAt, raceStartAt, pickOpenAt, pollWhileBlocked: blocked })
    )));
  };
  window.publishFixtureResults = () => renderRefreshScene(false);
  renderRefreshScene(pollWhileBlocked);
};

window.showReceiptScene = (saved, lockedDraftKey) => {
  root.render(createElement(PwaProvider, { key: ++sceneVersion },
    createElement(AuthenticatedPageShell, { eyebrow: "Race picks", title: "Pick'em Form" },
      createElement(RaceScheduleRefresh, {
        lockedDraftKey, pickLockAt: "2027-05-01T14:00:00Z", raceStartAt: "2027-05-01T14:00:00Z", raceId: 1
      }),
      createElement(PickSubmissionSnapshot, {
        lockedRaceId: 1,
        latestSavedAt: saved ? "2027-05-01T12:00:00Z" : null,
        savedAverageSpeed: saved ? "138.001" : null,
        savedPicks: saved ? Array.from({ length: 8 }, (_, index) => ({
          driverName: "Fixture driver with a long name " + (index + 1),
          groupNumber: index + 1
        })) : []
      })
    )
  ));
};

window.showRaceStartScene = () => {
  const raceStartAt = new Date(Date.now() + 20_000).toISOString();
  root.render(createElement(PwaProvider, { key: ++sceneVersion }, createElement("main", null,
    createElement("p", null, "Race start fixture"),
    createElement(RaceScheduleRefresh, { pickLockAt: raceStartAt, raceStartAt, raceId: 1 })
  )));
};

window.showAnalyticsScene = () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({
    averageSpeedGuess: index === 4 ? null : 171.5,
    cumulativePoints: 50,
    fieldSize: 15,
    officialRaceAverageSpeed: 172,
    pointsVsRaceAverage: -2,
    raceDate: "2027-05-01T12:00:00Z",
    raceId: index + 1,
    raceName: index === 4 ? "The long name of the fifth and most recent fixture race" : "Fixture race " + (index + 1),
    submittedPick: index !== 4,
    tiebreakDelta: index === 4 ? null : 0.5,
    weeklyFinish: index === 4 ? null : 6,
    weeklyPoints: index === 4 ? 0 : 12
  }));
  root.render(createElement(AuthenticatedPageShell, { eyebrow: "League Data", title: "Leaderboard" },
    createElement(AnalyticsRaceHistory, { rows })
  ));
};

window.showFeedbackScene = () => {
  root.render(createElement(PwaProvider, { key: ++sceneVersion },
    createElement(AuthenticatedPageShell, { eyebrow: "Feedback", title: "Feedback" },
      createElement(FeedbackForm)
    )
  ));
};

window.showRegistrationScene = () => {
  root.render(createElement(PwaProvider, { key: ++sceneVersion },
    createElement(AuthenticatedPageShell, { eyebrow: "2027 League", title: "Season registration" },
      createElement(SeasonRegistrationForm, {
        adminEmail: "admin@example.test", canJoin: true, canSkip: true, next: "/picks?race_id=7", seasonYear: 2027
      })
    )
  ));
};

window.showDashboardArtworkScene = mascot => {
  root.render(createElement(AuthenticatedPageShell, { title: "Dashboard" },
    createElement(RaceWeekSummary, {
      action: createElement("a", { href: "/picks" }, "Make picks"),
      context: "2027 · R7",
      mascot,
      status: "Open",
      timing: { label: "Pick deadline", dateTime: "2027-05-01T14:00:00Z" },
      title: "Long Beach Weekend Grand Prix",
      tone: "info"
    })
  ));
};
