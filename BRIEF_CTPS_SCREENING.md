# CTPS/TPS auto-screening via Data Soap API, plus `create_contact` MCP tool. Trailhead OS

## Context

Trailhead OS (this repo, Next.js App Router, TypeScript strict, Supabase, Vercel, deployed as `trailhead-os`) runs the Engineer OS sales operation. Prospects live in `public.contacts`. A cold email campaign runs from `lib/outreach/*` on the `/api/cron/outreach-send` cron. A Sales Lead works a phone queue built by `lib/sales/queue.ts` (`getSalesQueue`) and exposed over MCP as `list_queue`.

A number is callable ONLY when `contacts.ctps_checked_at is not null` and `contacts.ctps_registered is not true` and `do_not_call is false` (see `lib/db/outreach.ts` `getCallQueue` and `lib/sales/queue.ts` `getCallEligibility`). Calling a CTPS-registered number is a PECR reg 21 breach, so the gate is correct and must stay.

Today screening is manual: a CSV with `ctps_registered` and `ctps_checked_at` goes through `app/api/contacts/import/route.ts`. Nobody has done it. Live state: 100 contacts, 0 CTPS-clear, 93 need screening, queue empty. A weekly automated prospecting run will add roughly 40 contacts every Monday, and the TPS/CTPS registers change, so screening must be re-run every 28 days. This brief makes screening automatic.

Also: the MCP server (`lib/mcp/tools.ts`) has `create_account` and `update_contact` but no `create_contact`. Outreach and the call queue hang off `contacts`, not `accounts`, so an automated prospecting agent currently has no way to add a callable prospect. This brief adds `create_contact`, which screens the phone on creation.

Work in this worktree (`brandopps-sales`, the sales branch). Do not touch `_Admin/` or anything under `data/`.

## Stack
Next.js App Router · TypeScript strict · Supabase · Vercel · Vitest
No `any`. Shared types in `lib/types.ts`. Env via `process.env` only inside the new `lib/ctps/datasoap.ts` client (match how `lib/outreach/send.ts` reads `RESEND_API_KEY`).

## Provider: Data Soap validation API
- Base URL: `https://api.datasoap.co.uk/v2` (env `DATASOAP_API_URL`, default this)
- Auth: `Authorization: Bearer <token>` (env `DATASOAP_API_TOKEN`)
- `GET /v2/authorised` returns `{ "authorised": true }`
- `GET /v2/balance` returns `{ "credits": { "tps": number, ... } }`
- Lookup: JSON body `{ "lookup": "447700900123", "checks": ["Tps"] }`. Response contains `"tps": { "tps": boolean, "ctps": boolean }`. Credits used come back in header `X-TPS-Credits-Used`.
- Error codes: -99 token not recognised, -98 insufficient credit, -97 temporary error (retry), -96 value not valid for lookup type (permanent), -92 unverified account over limit, -90 own rate limit hit (temporary).
- Duplicate lookups are billed each time. Never screen the same number twice in one run.
- The docs at https://www.datasoap.co.uk/docs/validation-api do not state the lookup path and method in the fetched copy. In STEP 1 confirm it (expected `POST /v2/` or `POST /v2/validate`). If the docs are unreachable, write the client against `POST {DATASOAP_API_URL}/validate` and expose the path as `DATASOAP_LOOKUP_PATH` env with that default, and say so in your final report.

## STEP 1. AUDIT FIRST

Read and report the current state of:
- `lib/db/outreach.ts` (`getCallQueue`, `getUnscreenedCallCount`)
- `lib/sales/queue.ts` (`getCallEligibility`, `getSalesQueue`, `getSalesDashboard`)
- `lib/mcp/tools.ts` (find `defineTool`, `supabaseService`, `createAccountTool`, `updateContactTool`, `listQueueTool`, and how tools are registered/exported at the bottom)
- `lib/cowork-contacts.ts` and `lib/cowork-accounts.ts` (duplicate-guard conventions)
- `app/api/contacts/import/route.ts` (the `contacts` insert at roughly line 185 and the `parseBool`/`sanitizeText` helpers)
- `app/api/cron/outreach-send/route.ts` (cron auth pattern)
- `lib/supabase/service.ts` and `lib/supabase/admin.ts`
- `lib/outreach/send.ts` (how a third-party API key is read and how fetch errors are handled)
- `lib/rate-limit.ts`
- `supabase/migrations/20260725100000_outreach_engine.sql` (contact columns)
- `supabase/migrations/20261024100000_sales_pipeline.sql` (`contacts_sales_guard`, `is_sales()`)
- `vercel.json` crons
- `.env.example`
- `vitest.config.*` and one existing unit test for the pattern

Then fetch https://www.datasoap.co.uk/docs/validation-api and confirm the lookup path, method and body. Report what you found.

Compile and confirm before proceeding: `npm run typecheck && npm run lint`

## STEP 2. Migration: audit table, phone-change reset, screening view

Create `supabase/migrations/20261027100000_ctps_screening.sql`:

```sql
-- CTPS/TPS screening audit. One row per lookup we paid for. PECR evidence.
create table if not exists public.ctps_checks (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.contacts(id) on delete set null,
  phone_raw text not null,
  phone_normalised text not null,
  tps boolean,
  ctps boolean,
  registered boolean generated always as (coalesce(tps, false) or coalesce(ctps, false)) stored,
  provider text not null default 'datasoap',
  credits_used int,
  error_code int,
  error_message text,
  source text not null check (source in ('cron', 'create', 'import', 'manual', 'mcp')),
  checked_at timestamptz not null default now()
);
create index if not exists idx_ctps_checks_contact on public.ctps_checks (contact_id, checked_at desc);
create index if not exists idx_ctps_checks_phone on public.ctps_checks (phone_normalised, checked_at desc);
alter table public.ctps_checks enable row level security;
-- Service role only. Admin UI reads go through server code with the service client.

-- A changed phone number is an unscreened number.
create or replace function public.contacts_phone_change_resets_ctps() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.phone is distinct from old.phone then
    new.ctps_registered := null;
    new.ctps_checked_at := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_contacts_phone_change_resets_ctps on public.contacts;
create trigger trg_contacts_phone_change_resets_ctps
  before update of phone on public.contacts
  for each row execute function public.contacts_phone_change_resets_ctps();

-- Who needs screening. Used by the cron and the dashboard.
create or replace view public.contacts_needing_ctps as
  select id, phone, ctps_checked_at
  from public.contacts
  where phone is not null
    and btrim(phone) <> ''
    and merged_into is null
    and coalesce(do_not_call, false) = false
    and (ctps_checked_at is null or ctps_checked_at < now() - interval '28 days');
```

Check: the `contacts_sales_guard` trigger blocks the sales seat from changing `ctps_*`, and the new trigger runs as the row's writer. Confirm the two triggers do not conflict (the reset trigger fires `before update of phone`; the sales guard already blocks the sales seat from changing `phone`, so the reset only ever fires for admin or service-role writes). Report that reasoning.

Apply with the project's normal migration flow (`supabase db push` or the MCP `apply_migration`, whichever this repo uses, check `README.md`). Then run `npm run typecheck && npm run lint`.

## STEP 3. Data Soap client: `lib/ctps/datasoap.ts`

Complete code, no skeleton:

```ts
// lib/ctps/datasoap.ts
export type CtpsLookupResult =
  | { ok: true; phoneNormalised: string; tps: boolean; ctps: boolean; creditsUsed: number | null }
  | { ok: false; phoneNormalised: string; code: number | null; message: string; retryable: boolean }

const BASE = process.env.DATASOAP_API_URL ?? 'https://api.datasoap.co.uk/v2'
const LOOKUP_PATH = process.env.DATASOAP_LOOKUP_PATH ?? '/validate' // confirm in STEP 1
const TOKEN = process.env.DATASOAP_API_TOKEN

/** UK numbers to 44XXXXXXXXXX. Returns null when it cannot be a UK number. */
export function normaliseUkPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '')
  let n = digits.startsWith('+') ? digits.slice(1) : digits
  if (n.startsWith('0044')) n = n.slice(2)
  if (n.startsWith('0')) n = '44' + n.slice(1)
  if (!n.startsWith('44')) return null
  if (n.length < 12 || n.length > 13) return null
  return n
}

export function isConfigured(): boolean {
  return Boolean(TOKEN)
}

export async function getTpsCredits(): Promise<number | null> { /* GET /balance, return credits.tps, null on failure */ }

export async function lookupTps(phoneRaw: string): Promise<CtpsLookupResult> {
  // normalise; if null return { ok:false, code:-96, message:'not a UK number', retryable:false }
  // POST `${BASE}${LOOKUP_PATH}` with { lookup, checks: ['Tps'] }, headers Authorization Bearer, Content-Type application/json
  // 10s AbortController timeout
  // parse: if body.tps is an object with boolean tps/ctps -> ok
  // if body carries a numeric error code (inspect the shape you confirmed in STEP 1) -> map: -97/-90 retryable, others not
  // creditsUsed from header 'x-tps-credits-used' (parseInt, null if absent)
  // never throw; every path returns a CtpsLookupResult
}
```

Fill in both functions fully. Write `lib/ctps/datasoap.test.ts` with Vitest: `normaliseUkPhone` cases (`01245 123456`, `+44 7700 900123`, `0044...`, `07700900123`, `12345`, `+1 212 555 0100` returns null), and `lookupTps` with a mocked `fetch` for: clear, ctps registered, tps registered, -98 insufficient credit (not retryable), -97 (retryable), non-JSON 500 (retryable), timeout.

`npm run typecheck && npm run lint && npx vitest run lib/ctps`

## STEP 4. Screening service: `lib/ctps/screen.ts`

```ts
export type ScreenSource = 'cron' | 'create' | 'import' | 'manual' | 'mcp'
export interface ScreenSummary { attempted: number; clear: number; registered: number; failed: number; skipped: number; creditsUsed: number; stoppedReason: 'insufficient_credit' | 'not_configured' | null }

export async function screenContacts(supabase: SupabaseClient /* service client type from lib/mcp/tools.ts */, contactIds: string[], source: ScreenSource): Promise<ScreenSummary>
export async function screenDueContacts(supabase, opts: { limit?: number; source: ScreenSource }): Promise<ScreenSummary>
```

Rules:
- If `!isConfigured()`, return immediately with `stoppedReason: 'not_configured'`, write nothing.
- Load contacts by id (`id, phone, ctps_checked_at`). Skip any with empty phone (count as skipped).
- Dedupe by `normaliseUkPhone(phone)` within the run so one number is only billed once; apply the single result to every contact sharing it.
- Concurrency 5 (simple promise pool, no new dependency).
- On `ok: true`: update `contacts` set `ctps_registered = tps || ctps`, `ctps_checked_at = now()`; insert a `ctps_checks` row with `source`.
- On `ok: false`: insert a `ctps_checks` row with `error_code`/`error_message`, leave the contact untouched (it stays unscreened and therefore uncallable, which is the safe state). If `code === -98` set `stoppedReason = 'insufficient_credit'` and stop issuing new lookups.
- `screenDueContacts` reads `contacts_needing_ctps` ordered by `ctps_checked_at nulls first`, limit default 500, then calls `screenContacts`.
- Use the service-role client so the `contacts_sales_guard` trigger is bypassed (`is_sales()` is false for service role). Confirm this in code comments by reference to the guard.

`npm run typecheck && npm run lint`

## STEP 5. Nightly cron: `app/api/cron/ctps-screen/route.ts`

Match `app/api/cron/outreach-send/route.ts` exactly for auth (`Bearer ${process.env.CRON_SECRET}`) and response shape. `export const maxDuration = 300`. Body: `screenDueContacts(supabaseService, { source: 'cron', limit: 500 })`, return the `ScreenSummary` as JSON.

Add to `vercel.json` crons: `{ "path": "/api/cron/ctps-screen", "schedule": "30 4 * * *" }` (04:30 UTC, before the 05:47 UK list build and well before the 08:17 UK call sheet).

If `stoppedReason === 'insufficient_credit'`, also send Rob an email through the existing Resend helper used elsewhere in `lib/email` (find the simplest internal-notification sender already in the repo, do not build a new template system): subject "CTPS screening stopped: Data Soap credits exhausted", body with the summary counts.

`npm run typecheck && npm run lint`

## STEP 6. Screen on creation

6a. `app/api/contacts/import/route.ts`: after the insert loop, collect inserted contact ids whose row did NOT carry `ctps_checked_at` from the CSV, and call `screenContacts(service, ids, 'import')` inside try/catch. Imported rows that already carry `ctps_checked_at` are left alone (they were screened externally). Include the `ScreenSummary` in the route's JSON response under `ctps`.

6b. `lib/mcp/tools.ts`: add `createContactTool`:

```
name: 'create_contact'
description: 'Create a prospect contact (the thing outreach campaigns and the sales call queue run on; accounts are a different, billing-level object). Duplicate-safe: a case-insensitive email match, or a (company, normalised phone) match, returns the existing row (existing:true) and creates nothing. The phone is CTPS/TPS screened immediately via Data Soap so the contact becomes callable without a manual CSV; the result is returned as ctps: { registered, checked_at } or ctps: null if screening was not possible (it will be picked up by the nightly screen). Fields: name (required), company, email, email_greeting, phone, role, website, city, postcode, country, channel, sub_trade, size_signal, status (lead|active|inactive|archived, default lead), notes, tags (string[]), workstream (slug, resolved like create_account), account_name (optional; linked via find-or-create account by case-insensitive name).'
```

Input schema with zod mirroring those fields. Handler: duplicate check, insert into `contacts` with the same column set the import route uses, resolve `workstream_id` and `account_id` the way `lib/cowork-accounts.ts`/the import route do, then `screenContacts(supabaseService, [id], 'mcp')`, re-read `ctps_registered, ctps_checked_at`, return `{ id, existing:false, ctps }`. Register the tool wherever the others are listed/exported so it is live on the MCP server.

6c. `update_contact`: if the patch changes `phone`, after the update call `screenContacts(..., 'mcp')` for that id (the DB trigger has already nulled the ctps columns).

`npm run typecheck && npm run lint`

## STEP 7. Admin visibility

7a. `lib/sales/queue.ts` `getSalesDashboard`: `listHealth` already reports `ctpsClear`, `screenedOver21Days`, `needsScreening`. Add `lastScreenRunAt: string | null` (max `checked_at` from `ctps_checks` where `source = 'cron'`) and `datasoapTpsCredits: number | null` (from `getTpsCredits()`, call it once, tolerate null). Extend the `SalesDashboardData` type in `lib/types.ts` accordingly and surface both in the `sales_dashboard` MCP tool output.

7b. `app/(os)/outreach/calls/page.tsx`: where the unscreened count is shown, add a "Screen now" button that POSTs to a new admin-only route `app/api/outreach/ctps/screen/route.ts` (auth: same admin check the other `/api/outreach/*` routes use; body optional `{ contact_ids?: string[] }`, otherwise screens all due) and shows the returned summary inline. Use the existing button and toast components in `components/os`.

`npm run typecheck && npm run lint`

## STEP 8. Env and docs

- `.env.example`: add `DATASOAP_API_TOKEN=`, `DATASOAP_API_URL=https://api.datasoap.co.uk/v2`, `DATASOAP_LOOKUP_PATH=` (with the confirmed default in a comment).
- `README.md` or the existing ops doc (find where `CRON_SECRET` and `RESEND_*` are documented): add a "CTPS screening" section: what runs when, the 28-day rule, where the audit lives (`ctps_checks`), how to top up Data Soap credits, what the sales seat can and cannot change.
- `TASKS.md`: tick or add the line for this work.

## Final check

`npm run typecheck && npm run lint && npm run build` and report the output in full.

Then, with `DATASOAP_API_TOKEN` set locally, run a live smoke against ONE known number: call `lookupTps` on Rob's own mobile (he will supply it, do not hardcode) and report the raw response shape and the credits header. Do NOT run `screenDueContacts` locally against production data.

List every file created, modified, deleted. State which env vars Rob must add in Vercel (names exactly as in code: `DATASOAP_API_TOKEN`, `DATASOAP_API_URL`, `DATASOAP_LOOKUP_PATH`) and that the first production run is `curl -H "Authorization: Bearer $CRON_SECRET" https://<prod-host>/api/cron/ctps-screen` which should return roughly `attempted: 100` and a non-zero `clear`.
