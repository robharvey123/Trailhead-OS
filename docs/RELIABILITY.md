# Reliability: error alerts, cron heartbeats, backup checks, tests

## What runs

| Piece | Where | What it does |
|---|---|---|
| Error alerts | `instrumentation.ts`, `lib/monitoring/errors.ts` | Every unhandled error in a page, API route, server action or middleware is stored in `app_errors` and emailed. One email per distinct error, then at most one an hour while it repeats. Ids, numbers and client tokens are stripped before anything is stored or sent. |
| Cron heartbeats | `lib/monitoring/cron.ts` (`withCronMonitor`) | All 23 cron routes record start, success and failure in `cron_runs`. A thrown error or a 5xx response is reported like any other error. A 401 records nothing. |
| Daily health check | `/api/cron/health`, 06:40 UTC | Supabase backups (via the Management API), crons that are late or failing, money tables that lost rows since yesterday, and config that would silently stop alerts. Emails only when something is wrong. |
| Monday all-clear | same cron | Always emails on Mondays. If it stops arriving, the checker itself has stopped. |
| Off-site export | same cron, Mondays | Money and customer tables as gzipped JSON, emailed to `OFFSITE_EXPORT_EMAIL`. Off until that variable is set. Tokens and bank connections are never included. |
| System health page | Settings > System health | Last check, open errors with Resolve, cron status. Owner and admin only. |

Pure rules live in `lib/monitoring/core.ts` and are unit tested.

## Setup steps (Rob)

1. **Run the SQL.** `supabase/migrations/20261208200000_reliability.sql` in the Supabase SQL editor. Idempotent.
2. **Supabase access token** (turns on the backup check). supabase.com/dashboard/account/tokens, create a token named `trailhead-os-health`, add it in Vercel as `SUPABASE_ACCESS_TOKEN` (Production). Free.
3. **Optional: `ALERT_EMAIL`** in Vercel if alerts should go somewhere other than `NOTIFICATION_EMAIL`.
4. **Optional: `OFFSITE_EXPORT_EMAIL`** in Vercel to get the weekly data export. It contains customer and payroll records, so send it only to a mailbox you control.
5. **Unlock GitHub Actions.** github.com/settings/billing: clear the failed payment or spending limit. `.github/workflows/ci.yml` then runs typecheck, lint, tests and build on every PR. Public-repo minutes are free; a private repo on the Free plan gets 2,000 minutes a month, and one CI run is about 5 minutes.
6. **Redeploy** so the new env vars and cron are picked up, then press **Run check now** on Settings > System health.

## Tests

```bash
npm test          # vitest: 400+ unit tests
npm run test:ci   # vitest plus the offline guard scripts (what CI runs)
```

Money paths covered: invoice totals and VAT rounding, invoice schedules and lists, Books ledger, VAT returns, payroll, directors, bills, year end and reports, bank statement import, bank grouping and saved bank rules, Revolut invoice matching and reconciliation, quotes, retainers, team module access, and route access for seats (`lib/auth/route-access.ts`, which middleware.ts now uses).

Run tests locally before merging while Actions is locked.

## Restoring

- **Supabase daily backups (Pro):** Dashboard > Database > Backups, 7 days kept. Restoring replaces the whole database.
- **Off-site export:** each table is a JSON array under `tables.<name>`. Reload with `insert ... select * from json_populate_recordset(null::public.<table>, '<json>')` per table, parents first (accounts, contacts, then invoices, then invoice_payments).

## Gmail sync safeguards (PR for 14 Dec 2026 inbox loss)

- Mail syncs from one Google connection per person: the earliest with `google_tokens.mail_sync` on. Extra accounts connected for calendars are calendar-only.
- Every stored message carries `email_logs.mailbox_token_id`; reconcile, audit and "gone" handling only touch rows of the connection being synced.
- Rolling audit: up to 500 messages a run, least recently checked first (`labels_checked_at`), each re-checked against Gmail at least daily. Wrong labels, including mail wrongly moved out of the inbox, self-heal.
- Gap fill: any message in Gmail's inbox that was never stored is fetched on the next run.
- Mass-delete breaker: if more than 25 messages (or over half of those checked) come back "not found" in one run, nothing is removed and an alert email goes out.
- Alerts: a mailbox that fails, or has no clean run for 30 minutes, emails an alert (at most hourly per error).
