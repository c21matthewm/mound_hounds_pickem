# Mound Hounds Pick'em

A custom INDYCAR fantasy league app for managing race picks, driver groups, race results,
season standings, league rules, feedback, and admin operations.

## Stack

- Next.js App Router
- React
- Tailwind CSS
- Supabase Auth, PostgreSQL, Storage, RLS, and `pg_cron`/`pg_net`
- Vercel for production hosting
- Vitest for deterministic scoring/import unit tests
- Playwright for read-only production smoke tests and isolated end-to-end testing

## Core Concepts

- Picks open automatically at midnight Indianapolis time on Monday of race week, once every
  race in the previous pick window has published results. The opener has no previous-results
  requirement. Both races of a shared doubleheader use the week of the earlier race.
- Participants submit one driver from each of six groups before qualifying starts.
- Driver groups are based on active driver championship standings.
- Indianapolis 500 races are the exception: participants pick after qualifying order is uploaded,
  choose one driver from each of eight qualifying-order groups, and picks lock at race start.
- Race results update driver championship points and regenerate groups for the next race.
- Race scoring uses the group mapping that was active for that race, not whatever the current
  groups become after results are saved.
- Participants who do not submit picks receive the lowest possible score for that race: the
  lowest scoring driver from each race-specific group.
- Highest and lowest benchmark scores are calculated from the best/worst driver in each
  race-specific group.
- Average speed tiebreaks apply only to first-place ties for a race.
- Season standings rank by total points, then points in the latest completed race, then points
  in the second-to-last completed race. No earlier race or average-speed guess breaks a season
  tie. An unresolved first-place tie pauses finalization until the league determines one champion.
- Accounts and profiles are permanent. Participation is registered separately for each season, so
  returning users sign in with the same credentials and confirm whether they are joining that year.

## Local Setup

Use the tested Node 24 LTS patch from `.nvmrc` and npm version from `packageManager`:

```bash
nvm install
nvm use
node scripts/install-toolchain.mjs
npm ci
cp .env.local.example .env.local
```

The installer changes npm only for the selected Node installation and is safe to rerun. npm rejects
commands run with an incompatible Node or npm version before installing or building. After upgrading
Node, rerun the installer.

For app panels, automation, or terminals that inherited an older PATH, use the repository launcher:

```bash
./scripts/with-node.sh npm run dev -- --hostname 0.0.0.0 --port 3007
./scripts/with-node.sh npm run verify
```

It selects the installed `.nvmrc` version through NVM without downloading anything. If setup is
missing, it gives the commands needed to repair it. See [Toolchain maintenance](docs/NODE_TOOLCHAIN.md).

Fill `.env.local` with values from Supabase and your local/dev settings:

```bash
NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
NEXT_PUBLIC_SITE_URL=http://localhost:3000
CRON_SECRET=...
```

Email reminder values are optional while reminders are on hold:

```bash
RESEND_API_KEY=
RESEND_FROM_EMAIL=
RESEND_REPLY_TO=
LEAGUE_ADMIN_EMAIL=indymoundhounds@gmail.com
PICK_EMAILS_ENABLED=false
```

Set `LEAGUE_ADMIN_EMAIL` to the monitored league address. It appears on the contact page and beside
season invite-code fields so participants can request the current code.

Set `PICK_EMAILS_ENABLED=true` only in the production environment after Resend is verified and the
schedule migration is applied. Pick notifications are email-only.

Run the app:

```bash
npm run dev
```

Open `http://localhost:3000`. To use the league's usual local/mobile development port instead:

```bash
npm run dev -- --hostname 0.0.0.0 --port 3007
```

Open `http://localhost:3007` on this computer, or `http://<computer-LAN-IP>:3007` on a phone
connected to the same Wi-Fi. Use the computer's current LAN address.

## Verification

Run the full local verification set:

```bash
npm run verify
```

That runs:

- `npm run lint`
- `npm run typecheck`
- `npm run test`
- `npm run build`

Focused offline pick and recovery-retention checks are available under Node 24:

```bash
npm run test:picks:db
npm run test:picks:ui
npm run test:recovery:retention
```

The database suites use new network-disabled local Docker containers with an already-cached
`postgres:16-alpine` image. The browser suite renders the real form with fictional data and blocks
all requests. Neither uses application credentials or live services; these checks are opt-in and
separate from `npm run verify`.

Run Playwright smoke tests:

```bash
npm run e2e:smoke
```

The smoke suite is anonymous and read-only. The CI workflow skips protected previews; production checks
need no automation secret or database credentials. See [Production smoke checks](docs/PRODUCTION_SMOKE.md).

For the mutating suite, apply [the test checkpoint cleanup fixture](tests/e2e/fixtures/cleanup-test-checkpoints.sql) once to the dedicated E2E database. This lets teardown remove the checkpoints generated when a test admin publishes results. Then run the suite against that project.

```bash
export E2E_SUPABASE_URL=YOUR_TEST_PROJECT_URL
export E2E_SUPABASE_ANON_KEY=YOUR_TEST_PROJECT_ANON_KEY
export E2E_SUPABASE_SERVICE_ROLE_KEY=YOUR_TEST_PROJECT_SERVICE_ROLE_KEY
PW_ALLOW_SUPABASE_E2E=1 npm run e2e
```

Mutating tests refuse the normal `.env.local` database credentials and refuse an E2E URL matching
the normal app URL. The full flow creates users, drivers, races, picks, and results in the isolated
project, then cleans them up and recomputes published driver standings.

## Supabase Setup

For a fresh Supabase project, run the consolidated schema:

```text
supabase/schema.sql
```

Then apply the migrations listed below in filename order. For an existing
project, apply only migration files in `supabase/migrations/` that have not already been run.
Migration history is intentionally not squashed or replaced by SQL Editor documents.

```text
supabase/migrations/20260725_harden_race_and_season_operations.sql
supabase/migrations/20260726_add_shared_pick_windows.sql
supabase/migrations/20260729_scale_weekly_operations.sql
supabase/migrations/20260730_atomic_picks_and_season_recovery.sql
supabase/migrations/20260818_bound_recovery_jobs_and_registration.sql
supabase/migrations/20260821_add_application_error_inbox.sql
supabase/migrations/20260822_harden_pick_reminder_delivery.sql
supabase/migrations/20260822_retire_five_day_pick_email.sql
supabase/migrations/20260831_harden_season_rollover_registration.sql
supabase/migrations/20260831_repair_timestamp_variable_collisions.sql
supabase/migrations/20260831_retire_sms_participant_data.sql
supabase/migrations/20260904_fix_portable_season_backups.sql
```

Apply the later migrations in filename order through `20261201_race_week_pick_release.sql`
before deploying the race-week opening rule.

The expected production schema version is:

```text
20260904_portable_season_backups_v2
```

After applying a migration, regenerate the checked-in TypeScript database contract from the live
Supabase schema:

```bash
npm run db:types
```

This read-only command uses `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from
`.env.local`; it does not change database data. Before a production release, run
`npm run verify:release` to fail if the generated contract is stale, then run the normal lint,
typecheck, tests, and build checks.

Portable backup downloads use format version 2, preserving the database snapshot text and
checksum through download and import. Apply the portable-backup migration before deploying this
version. Existing internal restore points remain unchanged and can be downloaded in the new
format. Version-1 files import only when their original checksum still matches; see
`docs/SEASON_RECOVERY.md` for compatibility and isolated recovery testing.

Reusable health, cron, and race-diagnostic queries are in `supabase/operations/`. The deployment
sequence is maintained in `DEPLOY_VERCEL.md`.

After creating your first user account, promote it to admin in Supabase SQL Editor:

```sql
update public.profiles p
set role = 'admin'
from auth.users u
where p.id = u.id
  and lower(u.email) = lower('your-admin-email@example.com');
```

## Admin Workflow

1. Open **Admin > Seasons & League** to create a season and set its code. Configure the opening
   roster in **Drivers & Groups**, then activate when ready. Save/review the outgoing final
   standings and select **Complete [year] season** first. No season needs to be active between
   years; completing a season retains its history and creates a recovery backup.
2. Add races with a separate season and round, full event name, race start, qualifying start,
   payout, and optional title image.
   For a doubleheader, create the first race normally, then create the consecutive second race
   with the first race selected under **Shared pick deadline**.
3. For the Indianapolis 500, mark the race with Indy 500 pick rules and import its 33-car
   qualifying order.
4. Participants submit picks before the race-specific pick deadline.
5. After a race, use bulk import to preview and atomically publish the official finishing order, or
   save individual manual rows as drafts. Pickable standard drivers omitted from the official order
   are saved automatically as zero-point nonstarters. Bulk imports require a valid Average Speed
   on the first-place driver's row; correct that cell if preview rejects it.
6. Draft rows stay hidden and do not affect standings. Publish a complete draft with the official
   winning average speed to refresh championship standings/groups and calculate the fantasy winner.
7. Use the leaderboard tabs to review standings, locked picks by race, participant analytics, and
   finalized Hall of Fame seasons.
8. Use **Admin > Race Week** for preparation, picks/reminders, results/audit, and winner stages.
   Use **System Health** for schema checks, job history, the error inbox, and manual winner recovery.
   The dedicated reminder test control sends only to the signed-in admin and preserves participant history.
9. Use **Admin > Recovery** to create and download a portable season backup before unusual
   database work. Follow `docs/SEASON_RECOVERY.md` if a restore is ever needed.

The expanded Admin workspace and step-by-step setup are documented in
[Admin expansion progress](docs/ADMIN_EXPANSION_PROGRESS.md). Seven optional capability migrations
enable role delegation, historical imports, field freezing, driver/participant batches, rules
documents, explicit season completion, off-season profile editing, and capability diagnostics:

```text
supabase/migrations/20260913_admin_role_delegation.sql
supabase/migrations/20260913_add_historical_hall_of_fame_import.sql
supabase/migrations/20260913_admin_freeze_race_field.sql
supabase/migrations/20260919_bulk_driver_roster.sql
supabase/migrations/20260919_admin_bulk_participants.sql
supabase/migrations/20260919_add_season_rules_documents.sql
supabase/migrations/20260921_season_completion.sql
```

All seven migrations are installed in the current project, and the regenerated database contract
was verified on 2026-09-22. For other installations, apply each needed complete file separately
in Supabase SQL Editor. Their controls require the associated
RPC; the expected base schema version stays unchanged. Installation does not change account roles,
freeze fields or create archives. The 2025/2026 historical archives already exist and must not be
re-imported. Do not rerun the completed prelaunch cleanup. Follow the migration, Admin closeout
and release checks in [the 2026-09-21 review](docs/RELEASE_REVIEW_20260921.md).

The September 30 improvements require three additional migrations, in this order:

```text
supabase/migrations/20260930_idempotent_pick_saves.sql
supabase/migrations/20260930_recovery_retention.sql
supabase/migrations/20260930_storage_and_pick_capabilities.sql
```

All three migrations are installed in the current project. On 2026-10-07, signed-in System Health
reported all eleven capabilities **Installed**. `npm run db:types` regenerated the deployed contract;
the diff was reviewed and `npm run db:types:check` passed. The base schema version remains unchanged.
The 2026 season is completed and no season is currently active. See [the verification report](docs/RELEASE_REVIEW_20261007.md)
for app checks, fixes and the isolated production-build procedure. For other installations, apply
each entire file separately, regenerate types and complete `npm run verify:release`.

Recovery keeps the newest three routine manual points per season and provides permanent
protection plus reviewed cleanup for older copies, including completed years. Installing the
migration deletes nothing; imports, safety points and season milestones remain excluded from
routine cleanup. Unchanged pick submissions show **Already saved** and preserve timestamps and
history; actual edits still create versions. See [Operations Guide](docs/OPERATIONS_GUIDE.md) and
[Season Recovery](docs/SEASON_RECOVERY.md) for exact controls and installation steps.

Admin now includes group previews, local deadline countdowns, missing-pick email copying,
selected-season participant controls and paginated audit search. Storage maintenance remains
read-only; it does not delete the candidates it reports. Earlier images are retained when a
driver/race image is replaced or its record deleted, preserving recovery references.

Run `npm run test:admin:ui` under Node 24 for the offline admin component suite. It checks mobile
and desktop layouts plus key form interactions using fictional data and mocked actions, with
all browser network requests blocked. No dev server, credentials, or live database is needed.
Screenshots and temporary build files are written outside the repository.
For iOS/Android notification flow coverage, `npm run test:push:mobile` uses WebKit and
Chromium with the real app display-mode detector and simulated push APIs; see
[phone verification details](docs/PWA.md#ios-and-android-notification-compatibility-checks).


Example paste formats live in:

- `docs/examples/indycar-race-results-sample.txt`
- `docs/examples/championship-standings-sample.txt`

## Production Deployment

Use `DEPLOY_VERCEL.md` for first-time deployment, Vercel environment variables, Supabase Auth
redirect URLs, cron setup, and production smoke testing.

Normal branch workflow:

```bash
git checkout dev
# make and test changes
git push origin dev
git checkout main
git merge dev
git push origin main
git checkout dev
```

Vercel production deploys from `main`.

## Important Routes

- `/login` and `/signup`: public auth pages
- `/forgot-password` and `/reset-password`: Supabase password recovery flow
- `/season-registration`: returning-user confirmation for the active season
- `/dashboard`: participant race-week home, quick actions, saved-pick status, and profile snapshot
- `/more`: compact mobile access to rules, feedback, contact, admin, and account details
- `/picks`: active race pick form
- `/leaderboard`: current standings, picks by race, analytics, and Hall of Fame archives
- `/feedback`: participant bug/improvement submissions
- `/rules`: in-app rules PDF viewer
- `/admin`: admin-only Race Week, Seasons & League, Participants, Drivers & Groups, Race Calendar, System Health, Recovery, and Feedback
- `/api/admin/season-backups`: admin-authenticated backup download/preview/restore endpoint
- `/api/cron/fantasy-winner`: protected hourly fallback for fantasy winner finalization
- `/api/cron/pick-reminders`: protected pick reminder cron

Reusable Supabase SQL Editor queries are organized under `supabase/operations`. Applied schema
changes remain in `supabase/migrations`; do not replace migration history with saved SQL Editor
documents.

## Notes

- `.venv` is not required for the Next.js app. Optional results automation uses a separate Python3.11+ service.
- `node_modules`, `.next`, Playwright artifacts, and local env files are intentionally ignored.
- Reminder delivery requires a configured email provider. Without a verified sending domain, leave
  Resend values unset and keep `PICK_EMAILS_ENABLED=false`.

## Home Screen app

Install guidance is available at `/install` (also linked from Sign in and the League Menu).
The app includes iPhone/Android icons, a standalone web manifest, safe-area layouts, and a small
public-only offline recovery screen. Already-open forms retain the existing unsent pick-draft
protection; saving picks and loading current league data still require internet. Nothing queues
for background submission. See [PWA setup and offline policy](docs/PWA.md) for verification and
HTTPS/device requirements. `npm run test:pwa` uses an isolated temporary app with no real data.


## Results detection and optional phone notifications

Start with the [simple commissioner and participant guide](docs/START_HERE.md).
It separates your one-time setup from the four participant steps. No Python host
or paid messaging account is needed. Results checks follow the race calendar and
only verified official results can be approved in Admin; email is independent.
Technical details live in [the reference runbook](docs/RESULTS_AUTOMATION.md).
