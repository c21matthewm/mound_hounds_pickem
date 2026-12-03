# Mound Hounds Pick'em Project Context

Last reviewed: 2026-10-07

This is the working-memory companion to `README.md`. Keep the README focused on setup and user-facing operation; keep this file updated whenever routes, schema, scoring, admin workflows, auth behavior, or testing strategy changes.

## What This App Is

Mound Hounds Pick'em is a private INDYCAR fantasy league app. Participants submit drivers from race-specific groups for the next race, plus an average-speed tiebreaker. Standard races use six championship-standing groups; the Indianapolis 500 uses eight qualifying-order groups. Admins manage drivers, races, qualifying order, official race results, feedback, and fantasy race winners. The app produces season standings, locked picks by race, and participant analytics.

## Local workspace handoff

The project currently resides at `/Users/c21matthewm/Personal Projects/python/mound_hounds_pickem`.
The old `Coding_Projects/python/mound_hounds_pickem` location in the task's saved cwd is stale.
Run commands against the actual project path; do not recreate the old folder or assume a terminal
opened at the old path points to this checkout. Use `nvm use` with `.nvmrc` (Node 24 LTS). Local/mobile
development uses port 3007 with hostname `0.0.0.0`; a phone needs the computer's current LAN IP.

## Stack And Runtime

- Next.js App Router with React, TypeScript strict mode, and Server Actions.
- Tailwind CSS plus global theme overrides in `src/app/globals.css`.
- Supabase Auth, Postgres, RLS, Storage, and service-role server utilities.
- Supabase `pg_cron` and `pg_net` are intended for frequent production cron calls.
- Vercel production deploys from `main`; normal work happens on `dev`.
- Node 24 LTS is pinned by `.nvmrc`; npm 11.20.0 is pinned by `packageManager`. `devEngines` rejects mismatches. Local/CI run `scripts/install-toolchain.mjs` before `npm ci`; Vercel install/build use `scripts/vercel-npm.mjs` to invoke the pinned npm through npx without changing its global installation; GUI/automation can use `scripts/with-node.sh` to select the installed NVM version. Vercel manages the Node 24 patch through `engines.node`.
- Verification scripts live in `package.json`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run verify`, `npm run verify:release`, `npm run e2e:smoke`, and `npm run e2e`.

## Important Routes

- `/` redirects authenticated complete profiles to `/dashboard`, incomplete profiles to `/onboarding`, and guests to `/login`.
- `/login`, `/signup`, `/forgot-password`, `/reset-password`, and `/auth/callback` implement Supabase email/password, signup confirmation, and password recovery.
- `/onboarding` requires only full name and team name.
- `/season-registration` lets a returning account join or skip the current season without admin approval.
- Season invite-code forms link directly to `LEAGUE_ADMIN_EMAIL` when a participant needs the code.
- `/race-center` redirects to `/dashboard` for old bookmarks.
- `/dashboard` is the single race-week home for the next action, race context, compact quick links, and admin readiness. Profile details and sign-out live on `/profile`; the dashboard intentionally does not duplicate latest-race results.
- After the final scheduled race starts, the dashboard shows "Awaiting final results" until every non-archived race in the active season has published results. Participants can view current standings; admins can open the first unpublished race. Only a fully published season shows "Season Complete" and "View final standings". An empty schedule remains "Schedule Pending".
- Authenticated pages share Dashboard, Pick'em Form, and Standings navigation: a compact header nav on desktop/tablet and a bottom dock on mobile.
- `/more` keeps secondary mobile navigation for rules, feedback, contact, and admin out of the primary race-week view.
- `/picks` shows the active race, pick lock state, saved submission snapshot, driver groups, average-speed input, local draft recovery, and an unsaved-change guard. Standard races show six groups; Indy 500 races show eight groups after qualifying order import.
- `/leaderboard` has tabs for current season standings, picks by race, personal analytics, and finalized Hall of Fame seasons. With no active season it defaults to Hall of Fame; Dashboard shows Between seasons, and Picks renders an off-season state without a registration loop.
- `/leaderboard?tab=hall` opens the champions overview. Cards link to each complete season archive with `&year=YYYY`; detail pages retain the year selector and an All champions link. Champion averages and winning margins are derived from archived standings, with a comparison table once multiple seasons exist. Each season displays its recorded single champion. A winner with the same total as the runner-up is labeled "Won on tiebreak"; missing comparisons are omitted, and participant views do not display archive timestamps. Final standings wrap long team names in a fixed-width table so mobile scores stay visible.
- `/feedback` records participant bug/improvement submissions.
- `/rules` serves a validated active-season rules URL/PDF, with the bundled 2026 PDF as the 2026 fallback. Seasons & League can publish a PDF or set its URL through one atomic rules/audit RPC; invalid legacy URLs are not embedded.
- `/admin` defaults to Race Week and exposes Seasons & League, Participants, Drivers & Groups, Race Calendar, System Health, Recovery and Feedback. Legacy `tab=results` opens Race Week’s Results stage. See `docs/ADMIN_EXPANSION_PROGRESS.md` for implemented features, required optional migrations and remaining plan items.
- `/api/admin/season-backups` is an app-admin-authenticated JSON backup, preview, import, restore,
  protection and reviewed-retention endpoint. State-changing requests validate the request token
  and origin. Recovery and browser error reporting share `src/lib/request-origin.ts`: production
  uses the configured canonical origin; development uses the actual Host because Next can put
  its bind address in Request.url. Forwarded host/protocol headers are not trusted.
- `/api/cron/fantasy-winner` finalizes due race winners.
- `/api/cron/pick-reminders` sends due pick reminders.

## Auth And Access Control

- The 2026 app season was experimental; the actual league ran in Google Sheets. The one-time
  prelaunch reset is documented in `supabase/operations/prelaunch-2027/README.md`, separate from
  migrations and normal rollover. It preserves the real 2025 archive, the designated permanent
  admin, and drivers; removes test accounts/race data/recovery copies; and closes old registration
  and scheduled jobs until 2027 is prepared. The user confirmed the real 2026 archive import on 2026-09-13. The retained admin
  has a fresh declined 2026 decision to keep archive access available and will join 2027 separately.

- `middleware.ts` protects `/dashboard`, `/onboarding`, `/season-registration`, `/picks`, `/leaderboard`, `/admin`, and `/feedback`.
- Authenticated users visiting `/login` or `/signup` are redirected to `/dashboard`, whose
  centralized account loader sends only incomplete profiles to onboarding and only undecided
  profiles to active-season registration.
- `src/lib/profile.ts` defines a complete profile as having full name and team name.
- `src/lib/authenticated-user.ts` centralizes auth, profile completion, active season, and yearly registration routing.
- Profiles persist across years. `season_participants` stores each profile's `registered` or `declined` decision for a season. A newly activated season therefore prompts returning users at their next login.
- `src/lib/admin.ts` provides `requireAdmin()`, which redirects non-admins to the dashboard with an admin-required message.
- Supabase Auth owns confirmation and password-recovery token delivery. Branded hosted template
  sources live in `supabase/templates/`; deployment instructions explain how to save them in
  Supabase without replacing the existing callback flows.
- Supabase RLS is enabled in `supabase/schema.sql`. Participants can update their own profile details but a database trigger prevents role changes. Draft results are admin-only; participants can read published results. Admins can write drivers, races, results, and feedback.

## Data Model

The consolidated database definition is `supabase/schema.sql`; migrations for existing projects are in `supabase/migrations/`.
Indy 500 features require `supabase/migrations/20260528_add_indy_500_pick_format.sql`. Role protection and atomic draft/published results require `supabase/migrations/20260709_harden_roles_and_result_publication.sql`. Explicit seasons require `supabase/migrations/20260718_add_league_seasons_and_active_participants.sql`; yearly enrollment and resilient reminder delivery require `supabase/migrations/20260718_add_season_enrollment_and_delivery_hardening.sql`; invite-code, race-field, audit, and job-heartbeat hardening requires `supabase/migrations/20260725_harden_race_and_season_operations.sql`; shared doubleheader pick deadlines require `supabase/migrations/20260726_add_shared_pick_windows.sql`; bounded reminder queues and degraded job health require `supabase/migrations/20260729_scale_weekly_operations.sql`; atomic pick versions and guided season recovery require `supabase/migrations/20260730_atomic_picks_and_season_recovery.sql`; bounded recovery storage, sparse job history, and registration-attempt protection require `supabase/migrations/20260818_bound_recovery_jobs_and_registration.sql`; bounded first-party incident reporting requires `supabase/migrations/20260821_add_application_error_inbox.sql`; early registration requires `supabase/migrations/20260831_harden_season_rollover_registration.sql`; the registration and job-heartbeat timestamp repair requires `supabase/migrations/20260831_repair_timestamp_variable_collisions.sql`; email-only participant data requires `supabase/migrations/20260831_retire_sms_participant_data.sql`.

`src/lib/supabase/database.types.ts` is generated from the deployed PostgREST contract with
`npm run db:types`. All browser, server, middleware, and service-role clients use that contract.
Run `npm run verify:release` before deployment to detect schema/type drift.

Portable recovery files require
`supabase/migrations/20260904_fix_portable_season_backups.sql`. The expected schema contract is
`20260904_portable_season_backups_v2`. The admin-only `export_season_restore_point` RPC returns a
version-2 envelope containing exact `snapshotText`; JavaScript must preserve this string rather
than parsing/re-serializing its numbers. `import_season_restore_point_v2` verifies the transported
bytes and delegates to the existing transactional import with a canonical internal checksum.
Stored points remain version 1. Legacy files retain strict checksum validation; mismatches require
a fresh export from the original stored point rather than silently bypassing validation.

- `profiles`: permanent Supabase auth identities with full name, unique team name, role, and account eligibility.
- `league_seasons`: explicit upcoming/active/completed seasons. Only one can be active.
- `season_participants`: per-season self-registration decisions, independent from permanent profiles.
- `season_registration_secrets`: one-way hashes for per-season private invite codes; authenticated clients cannot read this table.
- `drivers`: active/inactive INDYCAR drivers with image URL, championship points, current standing, and current group number.
- `races`: race metadata, `results_status` (`draft` or `published`), publication time, `pick_format` (`standard` or `indy_500`), `pick_window_key`, qualifying/race start, payout, official speed, winner fields, and archive status. Two consecutive standard races may share a pick-window key and qualifying deadline while remaining independently scored.
- `picks`: one authoritative current row per user/race with average speed, six required standard
  driver IDs, and two nullable Indy-only driver IDs. Actual resubmission changes atomically replace
  this scoring row; identical normalized data preserves its timestamp.
- `pick_submission_versions`: append-only audit history for first saves and genuine pick/speed
  changes; identical submissions append no version. These rows are not used directly for scoring.
- `app_error_events`: admin-only, sanitized application incidents. Repeated errors are grouped; resolved incidents expire after 30 days and total retained incidents are capped at 500.
- Shared error handling recognizes Supabase/PostgREST objects' string `message` fields as well as ordinary errors and strings. Participant messages still use an explicit allowlist, technical summaries are redacted, and database `details`/`hint` fields are not included.
- `results`: official driver points per race.
- `race_driver_groups`: race-specific group snapshot used to keep scoring stable after standings/groups refresh; for Indy 500 it stores qualifying position and groups 1-8.
- `feedback_items`: participant feedback submissions with new/in-review/resolved workflow state.
- `pick_reminders`: delivery queue/dedupe log with attempts, failure details, lease expiry, and provider ID.
- `app_metadata`: small deployment contract table; the admin health page checks its schema version.
- `admin_audit_events` and `job_runs`: admin mutation history and scheduled-job heartbeat/failure records.
- `hall_of_fame_seasons` and `hall_of_fame_entries`: immutable final standings snapshots independent of live profiles, races, and picks.
- Legacy spreadsheet seasons can use standalone Hall of Fame headers and final rank/team/points entries with an empty `race_breakdown`; historical accounts and race records are not required. Saving final standings leaves the season active for review/correction. A separate, confirmed **Complete [year] season** action verifies the archive and current source data, saves a backup and audit, and leaves no active season. Activation requires the outgoing season to be completed first; it never completes a predecessor implicitly.
- `season_restore_points`: immutable, checksummed active-season snapshots used by guided backup and recovery.

Key database triggers:

- `enforce_pick_deadline()` requires active-season registration, requires Indianapolis midnight on Monday of race week and published results for every race in the preceding pick window, and blocks submissions for archived races and after the race-specific deadline. A doubleheader uses the earlier race start to determine race week. The season opener requires only the Monday boundary for standard races. The Indy 500 additionally requires the complete 33-driver qualifying order. Apply `supabase/migrations/20261201_race_week_pick_release.sql` before deploying this behavior.
- `src/lib/pickem-results-gate.ts` applies that publication rule using the complete season schedule already loaded by dashboard, picks, and admin Race Week. Shared doubleheader windows are evaluated together. Reminder jobs use the active season schedule to check the same release conditions before preparing deliveries. Saved-row diagnostics are requested only by admins for blocked windows; participant messages describe publication status.
- `protect_profile_role()` prevents a participant from assigning or changing profile roles.
- `validate_pick_groups()` freezes and validates against the race-specific driver field so later driver changes cannot invalidate saved picks.
- `handle_new_user()` auto-creates a profile when a Supabase auth user is created.
- `ensure_race_driver_groups_snapshot_from_results()` snapshots active standard driver groups before result rows are inserted or moved to a race. Indy 500 results require qualifying order to already exist.

## Optional Admin capabilities added for 2027

The full implementation and exact manual migration sequence are recorded in
`docs/ADMIN_EXPANSION_PROGRESS.md`. The first six optional migrations add role delegation,
create-only historical imports, explicit field freeze, driver/participant batches, and rules
PDFs. The administrator applied those six, and read-only type generation verified their RPCs.
A seventh, `20260921_season_completion.sql`, adds explicit closeout, guarded activation,
off-season profile edits and nine capability checks in System Health. This seventh migration
was confirmed installed by the administrator; it changes no season status on installation.
Its four new RPC declarations were regenerated from the installed schema and verified with
`db:types:check` on 2026-09-22. Read-only checks on 2026-10-07 confirmed 2026 is completed;
there is no active season and 2027 has not been created. It will be prepared when official season
information is available. All 14 affected function/trigger
definitions match `supabase/schema.sql`. The expected base version remains
`20260904_portable_season_backups_v2`; optional capabilities have separate diagnostics.

September 30 storage/pick improvements require, in order,
`20260930_idempotent_pick_saves.sql`, `20260930_recovery_retention.sql`, and
`20260930_storage_and_pick_capabilities.sql`. All three are confirmed installed as of 2026-10-07.
Signed-in System Health shows eleven installed capabilities, including **Routine backup retention**
and **Unchanged pick saves**. `npm run db:types` regenerated the deployed contract, its diff was
reviewed and `npm run db:types:check` passed. The regeneration also includes two owner-only
maintenance functions; their presence in service-role introspection does not grant execution to
participants or administrators. See `docs/RELEASE_REVIEW_20261007.md` for the verification record.
Installation deletes no recovery points and changes no season status. Fresh backup/checkpoint creation and
reviewed cleanup retain the newest three manual points per season; a manual point with a non-null
`retention_key` is excluded. Imported/safety/milestone points and existing automatic/correction
policies are unchanged. Protection and cleanup are admin operations; stale cleanup reviews fail.

Race Calendar hides the Add Race form when only completed seasons exist, and links to Seasons &
League to prepare the next year. Existing active/upcoming season scheduling remains available.

The real 2025/2026 spreadsheet archives are already present. The experimental-season reset is
complete and must not be repeated. Future archives come from normal app finalization; historical
import is create-only and never needs accounts or per-race records from the old Google Sheets.

## Core League Rules And Scoring

- Standard races: each participant picks one driver from each of six groups before qualifying begins.
- Standard race groups are based on current active driver championship standings: places 1-4 are group 1, 5-8 group 2, 9-12 group 3, 13-16 group 4, 17-20 group 5, and the rest group 6.
- Indianapolis 500 races are marked with `races.pick_format = 'indy_500'`. Participants pick after qualifying order is uploaded, choose 8 drivers from 8 qualifying-order groups, and picks lock at race start instead of qualifying start.
- Indy 500 qualifying groups come from `race_driver_groups`: groups 1-7 have four drivers each and group 8 has five drivers, based on qualifying positions 1-33.
- Race scoring uses the `race_driver_groups` snapshot for that race, falling back to picked group/current group only when snapshot data is missing.
- A participant's race score is the sum of the official points for their picked drivers: six for standard races, eight for the Indy 500.
- Participants without picks for a completed race receive the lowest possible score for that race, calculated as the lowest scoring driver from each race-specific group.
- Highest and lowest possible race benchmarks are shown for the latest completed race.
- Weekly ordering is handled by `src/lib/weekly-ranking.ts`: highest points first; average-speed tiebreak applies only among first-place weekly ties; other ties fall back to team name and competition ranks where appropriate.
- Season standings are cumulative across non-archived races with published results. Equal totals are ranked by points in the latest completed race, then the second-to-last completed race. The tiebreak stops there; average speed and earlier races do not decide season ranks. Exact remaining ties share a rank during the season, and names only stabilize their display order. Finalization requires exactly one first-place team and pauses for league resolution if these rules leave the championship tied. The same ranks drive movement, analytics, and season finalization. Draft rows never affect participant scoring or driver groups.
- `src/lib/scoring-engine.ts` owns shared pure score/pick/group calculations used by leaderboard scoring, winner calculation, and admin audits.
- `src/lib/season-scoring-model.ts` computes standings and every participant's analytics in one pass; `src/lib/scoring.ts` loads and caches that shared model for leaderboard consumers.
- Current scoring, analytics, fantasy winners, and reminders load only registered profiles and active-season race data.
- Registration time does not create a scoring cutoff. A participant who registers late receives the normal no-pick fallback for every already-published race.

## Admin Workflow

- Drivers can be manually created/updated/deleted, marked inactive, given image uploads, or seeded from pasted INDYCAR championship standings.
- Importing standings uses `src/lib/championship-standings.ts`, updates/creates drivers by normalized name, then refreshes standings/groups.
- Races can be created/updated/deleted/archived with standard or Indy 500 pick rules, qualifying start, race start, payout, and optional title image upload. Consecutive standard races can be linked to one shared deadline from the race editor.
- Race Week’s Preparation stage has an Indianapolis 500 qualifying-order importer that expects positions 1-33, maps drivers by normalized name, and writes `race_driver_groups.qualifying_position` plus derived groups.
- Manual entries save draft rows and temporarily remove a corrected race from published scoring. Draft publication requires every snapshotted driver plus official winning average speed.
- Bulk import uses `publish_race_results()` to publish a unique, contiguous official finishing order atomically. Standard-race drivers in the pickable snapshot but absent from that order are stored as zero-point nonstarters; Indianapolis still requires all 33 drivers. The server validates field membership even if client preview is bypassed.
- Imported winning average speed must come from exactly one first-place row and be greater than 0 and no more than 300 MPH. Missing, malformed, or ambiguous winning speeds block preview and publication; another driver's speed is never substituted.
- Publication refreshes championship points from published races only, updates groups, revalidates app paths, and recalculates the fantasy winner immediately. A pending timestamp and hourly cron provide fallback recovery after a temporary calculation failure.
- Race winner can be manually overridden or auto-calculated with `src/lib/fantasy-winner.ts`.
- Auto-calculation ranks the full participant/admin field using the same weekly scoring model shown on the leaderboard, including lowest-possible-score fallback rows for teams without submitted picks.
- Admin feedback is status-filtered and paginated; test cleanup remains under advanced maintenance.
- Participant selection supports active/upcoming season enrollment and atomic batches of up to 100 accounts. Eligibility is account-wide; register/decline applies to the selected season. Stale state or forbidden removal with submitted picks rolls the entire batch back. Individual profile edits carry the expected active-season ID (explicit null between seasons). Off-season edits preserve registrations; stale forms cannot affect a newly activated season. Routine registration stays self-service.
- Drivers supports atomic activation/deactivation batches of up to 100 selected records, recalculating current groups while retaining points, opening seeds and saved race fields. Filtering missing photos preserves unsaved row forms and reports hidden selected records.
- Admin data loading is tab-scoped. The Results workspace defaults to the next unpublished race and loads picks, result rows, race-driver groups, imports, and scoring audit data for only that selected race.
- Race management loads one selected season at a time. Recovery lists backups by selected season,
  including completed seasons after closeout. Download/comparison, protection and reviewed cleanup
  remain available between seasons; creating a fresh backup and restoring remain active-season
  operations. Storage totals include all points for the selected year even when the selector is
  capped. Snapshot byte totals describe payload sizes. Existing checksums, safety snapshots and
  transactional restore safeguards are retained.
- Pick form comparison uses numeric speed equality, shows **Already saved** for unchanged existing
  submissions, and keeps edits and first saves available. The atomic RPC's conditional upsert
  still runs insertion validation and locks; unchanged retries do not update timestamps/history.
  Draft recovery uses the same comparison and eight-group mobile navigation remains bounded.
- Race Week owns selected-race preparation, snapshot/current-group preview, explicit guarded field freezing, submission monitoring, reminders, results and winner controls. Countdown rendering is local and does not poll. Navigation attention counts use bounded head queries and preserve unknown state on failures.
- System Health owns schema/cron/errors and on-demand due-winner checks. Audit history uses 25-event cursor pagination, literal summary search, exact action/entity filters, and separate bounded/redacted before/after detail loading; it does not fetch every audit payload for each page.
- Seasons owns lifecycle, historical imports, fragment-based registration links and rules PDFs. Both typed URL edits and uploads use expected previous URL checks and one rules/audit transaction. Participants owns role delegation and bounded admin-only email lookup.
- Recovery route handlers expire scoring data with `revalidateTag` and immediate expiration;
  Server Actions retain `updateTag`. A cache-refresh failure after a committed restore returns
  success with a separate warning and the safety-point identifier, preventing an accidental retry.
- Admin mutations are separated by domain under `src/app/admin/*-actions.ts`; tab-specific server workspaces live under `src/components/admin-*-workspace.tsx`. `src/app/admin/page.tsx` owns authorization, tab-scoped loading, and orchestration rather than every form implementation.

## Cron And Notifications

- Cron auth is checked in `src/lib/cron-auth.ts`. In production, `CRON_SECRET` is required and accepted via `Authorization: Bearer <secret>` or `x-cron-secret`.
- Fantasy winner cron calls `finalizeDueRaceWinners()` and selects only active-season, published, non-archived races whose `winner_auto_eligible_at` has passed and are not manual overrides. Completion clears queued eligibility for its races. This does not cancel a calculation already in progress. System Health does not require race-job heartbeats between seasons, but still reports recorded failures.
- Pick reminder cron calls `sendDuePickReminders()` in `src/lib/pick-reminders.ts`.
- Automated reminder windows are 2 days and 4 hours before the race-specific pick deadline; the league administrator sends the earlier form-open announcement manually. The deadline is qualifying start for standard races and race start for the Indy 500. A shared doubleheader sends one deduplicated weekend email listing only missing race forms. Only registered profiles without all required picks receive it. Delivery rows are prepared persistently and processed in batches of 25 with five concurrent sends; failed attempts retry with a lease and deterministic Resend idempotency key.
- Reminder delivery is email-only and depends on `PICK_EMAILS_ENABLED=true`, plus Resend env vars `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, and optional `RESEND_REPLY_TO`.

## Storage And Assets

- Branding image path is `public/images/branding/mound-hound.webp`, referenced through `src/lib/branding.ts`.
- Driver images upload to a public Supabase Storage bucket named `driver-headshots`.
- Race title images upload to a public Supabase Storage bucket named `race-title-images`.
- Server Action upload size is raised to `12mb` in `next.config.ts`; helper limits are 5MB for driver images and 8MB for race title images.
- Rules PDFs use the public `season-rules` bucket, a 5MB PDF limit and unique `seasons/<id>/<UUID>.pdf` paths. Admin authorization and current season/document checks precede file reads and privileged Storage access. Header/EOF checks are bounded format validation, not a general PDF scanner. Previous PDFs are retained; uncertain saves do not delete newly uploaded files.
- Driver and race image changes use unique upload identities with overwrite disabled. Replacements/deletions retain earlier images for recovery; only a new request-owned object can be cleaned up after a confirmed failed save. Uncertain writes retain media and request a refresh.
- Storage media maintenance only audits current/recovery references and reports missing or unreferenced objects. It does not purge. The legacy cleanup CLI ignores recovery references and cannot safely replace a coordinated deletion workflow.

## Time Handling

- League timezone is `America/Indiana/Indianapolis` in `src/lib/timezone.ts`.
- Admin datetime-local inputs are interpreted in league time and stored as ISO timestamps.
- Season filtering uses the league-local calendar year.
- Pick page race selection uses the next active-season pick window. Shared doubleheaders show one
  race form at a time and default to the first missing submission.

## Testing

- Vitest unit tests cover scoring, ranking, reminder queues/boundaries, race lifecycle and imports, plus the expanded Admin action validation, tab/workspace composition, selected-season batches, rules upload failures, field snapshots/countdowns, attention badges and audit pagination/redaction.
- Optional Admin SQL runners use disposable network-disabled PostgreSQL with cached images and no application credentials: `test-admin-role-delegation.mjs`, `test-admin-field-freeze.mjs`, `test-historical-hall-of-fame.mjs`, `test-admin-driver-roster.mjs`, `test-admin-bulk-participants.mjs`, and `test-season-rules-documents.mjs` under `scripts/`. Their fixtures never use live league rows. Current integrated QA evidence and limitations belong in `docs/ADMIN_EXPANSION_PROGRESS.md`.
- Recovery endpoint tests cover immediate cache invalidation, truthful post-commit responses,
  authorization, and preservation of portable snapshot bytes through download/upload.
- `npm run test:recovery:db` tests the actual PostgreSQL recovery functions in a disposable local
  Docker container with no network and no application credentials. It requires Docker and an
  already-cached PostgreSQL image; see `docs/SEASON_RECOVERY.md`. It is opt-in and is not part of
  `npm run verify`.

- `npm run test:recovery:retention` exercises the three-copy routine limit, protection, reviewed
  cleanup and stale-review rejection in a fresh network-disabled `postgres:16-alpine` container.
  It also checks that existing automatic/correction policies and other recovery points remain intact.
- `npm run test:picks:db` covers first/genuine/unchanged saves, six/eight groups, authorization,
  season/enrollment/deadline/field/result gates, timestamp/version preservation, concurrent retries
  and doubleheader navigation in a disposable network-disabled `postgres:16-alpine` container.
- `npm run test:picks:ui` covers the actual form, mobile layouts, edits/reverts, first saves,
  numeric speed formatting and draft recovery with fictional props and all browser requests blocked.
  These focused runners do not load application credentials or contact live services.

- Playwright config starts `npm run dev -- --port 3007` unless `PW_USE_EXISTING_SERVER=1` is set.
- Read-only production smoke: `tests/e2e/production-readonly.spec.ts` checks public auth pages and anonymous redirects, with writing browser requests blocked. `.github/workflows/production-smoke-e2e.yml` skips protected previews and uses the public production alias after successful production deployments. No bypass/login/database secrets or browser artifact uploads are used. See `docs/PRODUCTION_SMOKE.md`.
- Mutating auth test: `tests/e2e/public-auth.spec.ts` covers signup validation and account creation cleanup on isolated Supabase only.
- Full mutation flow: `tests/e2e/full-flow.spec.ts` seeds Supabase users/drivers/races, uploads a race banner, submits picks, verifies unsaved-change guard, locks picks, enters results, checks leaderboard sorting/analytics, submits feedback, archives a race, and cleans up.
- Indy 500 mutation flow: `tests/e2e/indy-500-flow.spec.ts` seeds a 33-driver qualifying field, creates an Indy 500 race, verifies picks are unavailable before qualifying import, imports qualifying order, submits 8 picks, checks race-start lock behavior, verifies the results publish preview, inserts race results, checks G7/G8 leaderboard display/scoring, and cleans up.
- Mutating E2E requires `PW_ALLOW_SUPABASE_E2E=1` plus `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY`, and `E2E_SUPABASE_SERVICE_ROLE_KEY` from the process environment. It refuses normal `.env.local` database credentials and must use a dedicated/local Supabase project.
- Global setup/teardown removes exact-pattern Playwright artifacts and recomputes published driver standings.

## Files To Check First For Future Changes

- Auth and yearly registration: `src/app/actions/auth.ts`, `src/app/login/page.tsx`, `src/app/signup/page.tsx`, `src/app/onboarding/page.tsx`, `src/app/season-registration/page.tsx`, `src/lib/authenticated-user.ts`, `middleware.ts`.
- Picks: `src/app/picks/page.tsx`, `src/app/picks/actions.ts`, `src/components/pickem-form.tsx`, `src/components/pick-submission-snapshot.tsx`.
- Leaderboard/scoring: `src/app/leaderboard/page.tsx`, `src/lib/scoring.ts`, `src/lib/season-scoring-model.ts`, `src/lib/scoring-engine.ts`, `src/lib/weekly-ranking.ts`, `src/components/standings-table.tsx`, `src/components/picks-by-race-table.tsx`.
- Admin: `src/app/admin/page.tsx`, `src/app/admin/*-actions.ts`, `src/components/admin-results-import-form.tsx`.
- Race format helpers: `src/lib/race-format.ts`, `src/lib/qualifying-order.ts`.
- Data and security: `supabase/schema.sql`, `supabase/migrations/`, `supabase/operations/`, `src/lib/supabase/`, `src/lib/admin.ts`.
- Cron: `src/app/api/cron/fantasy-winner/route.ts`, `src/app/api/cron/pick-reminders/route.ts`, `src/lib/fantasy-winner.ts`, `src/lib/pick-reminders.ts`.

## Project Invariants To Preserve

- Do not score races from mutable current groups when a race-specific snapshot exists.
- Do not allow pick submissions after the race-specific pick deadline or for archived races.
- Do not merge doubleheader picks, results, speed tie-breakers, or scoring rows; only the qualifying
  deadline and field-freeze window are shared.
- Do not expose draft results or use them for standings, reminders, next-race groups, or winners.
- Do not use `profiles.is_active` as yearly enrollment; use `season_participants`.
- Do not include unregistered profiles in current standings, analytics, winners, or reminders.
- Do not run mutating Playwright tests against live/shared Supabase.
- Keep the Indianapolis 500 exception explicit through `pick_format`; do not infer it from race name.
- Keep admin result import and manual result entry behavior aligned.
- Revalidate `/admin`, `/picks`, and `/leaderboard` after changes that affect drivers, races, picks, results, winners, or feedback.
- Avoid deleting drivers that are referenced by picks or results; mark inactive instead.
- Treat README and deployment docs as user-facing; update this context file when implementation-level behavior changes.
