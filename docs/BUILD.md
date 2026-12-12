# Build page (/build)

Owner-only page for the stack Trailhead OS runs on: deploys, runtime errors,
scheduled jobs, database health, code and CI, email domains, config and
running costs. Link sits above Settings in the sidebar, owner login only.
Admins, staff and seats are redirected to the dashboard.

## Controls

| Control | What it does | Guard |
|---|---|---|
| Redeploy | Rebuilds the live production commit (picks up env var changes) | Confirm dialog |
| Roll back to this | Instant rollback to an older ready production build. Vercel then holds new pushes until something is promoted | Type "roll back" |
| Promote / Promote latest | Makes a ready build live, undoing a rollback | Confirm dialog |
| Pause / Resume job | Skips a cron's runs without a redeploy (`cron_runs.paused_at`), health check stops flagging it | Confirm on pause |
| Run now | Calls `/api/cron/<job>` with `CRON_SECRET`, waits up to 25s | None (same as the schedule) |
| Running costs | Add, edit, remove rows in `stack_services` | Confirm on remove |

Every control is written to `build_actions` and shown under Recent controls.

## Setup (Rob)

1. **Run the SQL**: `supabase/migrations/20261212100000_build_controls.sql` in the Supabase SQL editor. Idempotent.
2. **`VERCEL_API_TOKEN`**: vercel.com/account/settings/tokens, create `trailhead-os-build`, scope **Trailhead Holdings** team. Vercel tokens are not finer-grained than team scope, so set an expiry (1 year) and keep it in Production only.
3. **`SUPABASE_ACCESS_TOKEN`**: the existing `trailhead-os-health` token (brand-opps project, read only) already covers Projects, Project settings, Advisors and Database. No change needed, but it expires 15 Dec 2026: replace it with a new read-only brand-opps token with a longer expiry.
4. **`GITHUB_TOKEN`**: github.com/settings/personal-access-tokens, fine-grained, repository `robharvey123/Trailhead-OS` only, read-only permissions: Pull requests, Actions, Checks (Metadata is automatic).
5. **Optional `RESEND_READ_API_KEY`**: only if `RESEND_API_KEY` is sending-only. A full-access key lets the page list domains.
6. **Optional `BUILD_USD_TO_GBP` / `BUILD_EUR_TO_GBP`**: FX for the running-costs headline (defaults 0.79 and 0.86).
7. **Redeploy** so the new variables load.

All tokens stay on the server. The Configuration card shows only whether a variable is set, never its value.

Vercel project and team ids default to `prj_y5Cej4PHgsLZgC2clHT4Mfyzt9Xc` and `team_F1BDUssZjHGqVUXzZqfZ1rcx`; override with `VERCEL_PROJECT_ID_OVERRIDE` and `VERCEL_TEAM_ID`. GitHub repo defaults to `robharvey123/Trailhead-OS` (`GITHUB_REPO`).

## Not included

- Live Vercel billing: the charges API returns several MB a month (FOCUS JSONL), too heavy for a page load. Costs are a register you keep up to date.
- Pausing Supabase or the Vercel project: too destructive for a one-click button.

## Code

- `lib/build/core.ts`: pure rules (deploy actions, rollback detection, CI rollup, advisors, costs, config list), tested in `core.test.ts`.
- `lib/build/stack.ts`: provider readers, each returns ok / off / error so one provider down never breaks the page.
- `app/(os)/build/actions.ts`: server actions, owner check, audit log.
- `lib/monitoring/cron.ts`: pause check in `withCronMonitor`.
