# Quote tools for the Trailhead OS connector (MCP and Cowork API)

You are an expert full-stack developer with 10+ years in Next.js App Router, TypeScript, Supabase and Vercel. Methodical: audit before building, compile after every step, never batch steps. Never use `any`.

## Context

Trailhead OS (`app.trailheadholdings.uk`, this repo) is Rob Harvey's single-user business operating system. It is hosted on **Vercel** (team "Trailhead Holdings", project `trailhead-os`). The README and `netlify.toml` say Netlify. They are wrong.

Claude reaches the OS through the MCP server at `/api/mcp` (and the secret-URL connector route `/api/mcp/c/[token]`). The tool layer is `lib/mcp/tools.ts`: each tool is a thin `defineTool({...})` adapter over a helper in `lib/cowork-*.ts`, every write calls `void recordCoworkWrite({...})`, and each tool is added to the exported registry array at the bottom of the file. There is also a REST twin under `app/api/cowork/*`.

Quotes already exist in the OS: table `quotes` (number `QT-0001` from `quote_number_seq`), UI under `app/(os)/quotes`, session-authenticated routes under `app/api/quotes`, and data helpers in `lib/db/quotes.ts` (`getQuotes`, `getQuoteById`, `createQuote`, `updateQuote`, `calculateTotals`). The connector has **no quote tools at all**, so Claude can raise invoices but cannot create, change or remove a quote. There is no way to delete a quote anywhere in the OS, and `quotes` has no `deleted_at` column.

The working tree may be on a feature branch with uncommitted changes that belong to other work. **Do not stash, commit, reset or otherwise touch them.** Do this work in a separate git worktree created from `origin/main`.

## Stack

Next.js App Router · TypeScript strict · Tailwind CSS · Supabase · Vercel · Zod

## What you are building

Seven connector tools, their shared helpers, a REST twin, and a soft delete for quotes. (The first five shipped in PR #24; `publish_quote` and `revoke_quote_link` were added with the client proposal page, see the last section.)

| Tool | Does |
|---|---|
| `list_quotes` | List quotes, filterable by status and account. Excludes soft-deleted. |
| `get_quote` | One quote in full, by number (`QT-0007`) or uuid. |
| `create_quote` | Create a quote with a described scope and priced line items. |
| `update_quote` | Change any editable field, including replacing the scope and line items, and moving status. |
| `delete_quote` | Soft delete a quote. |
| `publish_quote` | Publish the quote as its interactive client proposal page and return the link, or the list of completeness failures. |
| `revoke_quote_link` | Kill the client proposal link. |

Rules that shape the design:

- **A quote reference is a quote number or a uuid.** Every tool that takes a quote accepts either, the way engagement tools accept a code or uuid. Number matching is case-insensitive.
- **Every piece of work carries a description.** A quote has two parallel lists. `line_items` are the priced rows: `{ description, qty, unit_price, type }`. `scope` is the descriptive list shown in the quote body and PDF: `{ phase, description, deliverables[], duration, estimated_hours? }`. To make described pricing easy, `create_quote` and `update_quote` accept a convenience field `items` (below) that fills both lists from one array. Callers may still pass `line_items` and `scope` directly.
- **Soft delete only.** Nothing is ever removed from the database. This matches invoices (`deleted_at`).
- **No business logic in `lib/mcp/tools.ts`.** It lives in a new `lib/cowork-quotes.ts`, used by both the MCP tools and the REST routes.
- **All access through `supabaseService`**, like the rest of the Cowork layer.
- Errors are thrown as `CoworkApiError` with the right status. Do not catch and return ok.

### Input shapes

`items` (convenience, optional on create and update):

```ts
items: Array<{
  title: string            // short name of the piece of work, e.g. "Quotes"
  description: string      // what the client gets, one to three sentences
  price: number            // unit price, 0 allowed (included at no charge)
  qty?: number             // default 1
  deliverables?: string[]  // optional bullet list
  duration?: string        // optional, default "TBC"
  estimated_hours?: number
}>
```

When `items` is supplied it produces, for each entry and in order:

- a line item `{ id: crypto.randomUUID(), description: title, qty, unit_price: price, type: 'fixed' }`
- a scope entry `{ phase: title, description, deliverables: deliverables ?? [], duration: duration ?? 'TBC', estimated_hours }`

Supplying `items` together with `line_items` or `scope` is a 400. On update, `items` replaces both lists in full.

`create_quote` input:

| Field | Type | Notes |
|---|---|---|
| `title` | string, required | |
| `account_name` | string, optional | Exact case-insensitive match through the existing account lookup. Not found is a 400 naming the account. Never create an account here. |
| `contact_name` | string, optional | Same rule. If only a contact is given, default the account from the contact. |
| `workstream` | string, optional | Workstream slug (`app-dev`, `consulting`, ...). Unknown slug is a 400. |
| `project_id` | uuid, optional | |
| `summary` | string, optional | Intro paragraph shown above the scope |
| `items` | array, optional | See above |
| `line_items` | array, optional | `{ id?, description, qty, unit_price, type?, optional?, default_selected?, detail? }`, `type` defaults to `fixed`. Keep `id` when replacing so scope links and proposal selections survive. |
| `scope` | array, optional | `{ phase, description, deliverables?, duration?, estimated_hours?, line_item_id? }` |
| `pricing_type` | `fixed` \| `time_and_materials` \| `milestone`, optional | default `fixed` |
| `vat_rate` | number, optional | default 20 |
| `issue_date` | `YYYY-MM-DD`, optional | default today |
| `valid_until` | `YYYY-MM-DD`, optional | |
| `payment_terms` | string, optional | DB default applies when omitted |
| `notes` | string, optional | CLIENT-FACING. Shown as "Good to know" on the proposal page and PDF, one point per line. |
| `internal_notes` | string, optional | INTERNAL ONLY. Never shown to the client. |
| `estimated_timeline` | string, optional | |
| `status` | `draft` \| `review`, optional | default `draft`. A quote can never be created as sent, accepted or converted through the connector. |

At least one of `items` or `line_items` must be present with one or more rows.

`update_quote` input: `quote` (number or uuid, required) plus any of the fields above, plus `status` accepting every value the `quotes.status` check constraint currently allows. Use the constraint as it stands in the live schema, not the list in the first migration. Rules:

- No changes supplied is a 400.
- A quote whose status is `converted`, or which has `converted_invoice_id` set, is locked: only `notes` and `internal_notes` may change. Anything else is a 409 explaining it has been converted to an invoice.
- Setting status to `converted` through the connector is a 400. Conversion happens only through the existing convert route.
- Moving status to `sent` stamps `sent_at` if it is empty.
- Passing `null` clears `account_name`, `contact_name`, `workstream`, `project_id`, `valid_until`, `summary`, `notes`, `internal_notes`, `estimated_timeline`.
- Moving status to `accepted` records a manual acceptance (contact as signer, default selection, `meta.manual`), the same row an online accept writes.
- `public_token`, `published_at` and the view counters are not writable here. Only `publish_quote` / `revoke_quote_link` (and the client page itself) change them.

`delete_quote` input: `quote` (number or uuid). Refused with 409 when status is `accepted` or `converted`, or `converted_invoice_id` is set, with a message telling the caller to set the status to `declined` or `expired` instead. Otherwise sets `deleted_at` to now. Deleting an already-deleted or unknown quote is a 404.

`list_quotes` input: `status?`, `account_name?`, `limit?` (default 50, max 200). Newest first by `issue_date` then `created_at`.

### Output shape

One formatter, `formatQuote`, used by every tool and route:

```ts
{
  id, quote_number, title, status, pricing_type,
  account: { id, name } | null,
  contact: { id, name } | null,
  workstream: string | null,          // slug
  project: { id, name } | null,
  summary, issue_date, valid_until, payment_terms, notes, estimated_timeline,
  public_url: string | null,          // client proposal page, null when not published
  published_at, view_count, last_viewed_at,
  vat_rate,
  line_items: Array<{ id, description, qty, unit_price, type, line_total, optional?, default_selected?, detail? }>,
  scope: QuoteScope[],
  internal_notes: string | null,      // get_quote only, never in list_quotes
  subtotal, vat, total,               // from calculateTotals
  converted_invoice_id: string | null,
  sent_at, created_at, updated_at,
  url: `https://app.trailheadholdings.uk/quotes/${id}`
}
```

`list_quotes` returns the same objects without `scope`, `line_items` and `internal_notes`, plus `line_item_count`.

`get_quote` also returns `acceptance`: `{ signer_name, signer_email, signer_role, accepted_at, manual, selected: string[] (line item titles), total }` or `null`.

## STEP 1. AUDIT FIRST

Create the worktree: `git fetch origin && git worktree add ../brandopps-quote-tools -b feat/mcp-quote-tools origin/main`, then work only inside `../brandopps-quote-tools`.

Before writing any code, read these files and report their current state:

- `lib/mcp/tools.ts` (the `defineTool` helper, `engagementRef`, `isoDate`, the invoice tools, and the registry array at the bottom)
- `lib/cowork-invoices.ts` (`createCoworkInvoice`, `deleteCoworkInvoice`, `listCoworkInvoices`, `formatInvoice`, and how it resolves accounts, contacts and workstreams by name)
- `lib/cowork-api.ts` (`CoworkApiError`, `optionalString`, `findAccountByExactName` and the other lookup helpers)
- `lib/cowork-audit.ts` (`recordCoworkWrite`, and `revertCoworkActivity` to see which entities can be reverted and how)
- `lib/db/quotes.ts` and `lib/db/invoices.ts` (`softDeleteInvoice` and how readers exclude `deleted_at`)
- `lib/types.ts` (`Quote`, `QuoteLineItem`, `QuoteScope`, `QuoteStatus`, `PricingType`, `QuoteListItem`)
- `app/api/quotes/route.ts`, `app/api/quotes/[id]/route.ts`, `app/api/quotes/[id]/convert/route.ts`, `app/api/quotes/[id]/pdf/route.ts`
- `app/api/cowork/invoices/route.ts` and `app/api/cowork/invoices/[id]/route.ts` (the REST pattern and its auth check)
- `app/api/mcp/route.ts`, `app/api/mcp/c/[token]/route.ts`, `scripts/mcp-connector-guard.ts`, `docs/MCP_SERVER.md`
- every migration under `supabase/migrations/` that touches `quotes`, to establish the current columns and the current `status` check constraint
- every reader of the quotes table outside `lib/db/quotes.ts`: `app/api/quotes/ai-draft/route.ts`, `app/api/search/route.ts`, `app/(os)/layout.tsx`, `app/(os)/enquiries/[id]/page.tsx`, `lib/db/daily-brief.ts`, `lib/db/accounts.ts`, plus anything else `grep -rn "from('quotes')"` finds

Report: the live status list, how migrations reach the production database in this repo (and whether anything applies them automatically on deploy), whether `scripts/mcp-connector-guard.ts` asserts the tool list or count, and the full list of quote readers that will need the `deleted_at` filter. Then confirm the plan with Rob before Step 2.

## STEP 2. Migration: soft delete on quotes

Add `supabase/migrations/<next timestamp>_quotes_soft_delete.sql`:

```sql
alter table quotes add column if not exists deleted_at timestamptz;
create index if not exists idx_quotes_deleted_at on quotes(deleted_at) where deleted_at is null;
```

Add `deleted_at?: string | null` to `Quote` in `lib/types.ts`.

**Do not apply the migration to production.** Report the exact file and the command or dashboard step Rob needs, based on what the audit found. The column must exist in production before the code that filters on it is deployed, so say that in the handover.

Compile and confirm before proceeding.

## STEP 3. Exclude deleted quotes everywhere they are read

- `lib/db/quotes.ts`: add `.is('deleted_at', null)` to `getQuotes`, `getQuoteById` and `getLatestDraftQuoteByEnquiryId`. Add `softDeleteQuote(id, client?)` that sets `deleted_at`.
- Add the same filter to every other reader the audit listed (search, the layout count, the enquiry page, the daily brief, the account pages, the AI draft route where it looks up an existing quote).
- A deleted quote must 404 in the UI detail, edit, PDF, convert and project routes, which follows from `getQuoteById` returning null. Check each one.

Compile and confirm before proceeding.

## STEP 4. `lib/cowork-quotes.ts`

Create the helper module with:

- `getQuoteByRef(ref: string)`: uuid or quote number, case-insensitive on the number, excludes deleted, throws `CoworkApiError(404)`.
- `formatQuote(quote: QuoteListItem)` and `formatQuoteSummary(quote: QuoteListItem)` to the output shapes above.
- `parseQuoteItems`, `parseQuoteLineItems`, `parseQuoteScope`: strict validation with clear 400 messages (which row, which field). Negative qty or price is a 400. A price of 0 is allowed.
- `listCoworkQuotes({ status, accountName, limit })`
- `createCoworkQuote(body: Record<string, unknown>)`: returns `{ quote }`
- `updateCoworkQuote(ref: string, body: Record<string, unknown>)`: returns `{ quote, before }`, where `before` holds the prior values of only the fields that changed, for the activity log and revert
- `deleteCoworkQuote(ref: string)`: returns `{ quote }`

Reuse the existing account, contact and workstream lookups from the Cowork layer. Reuse `createQuote`, `updateQuote` and `calculateTotals` from `lib/db/quotes.ts`, passing `supabaseService` with the same documented cast `lib/mcp/tools.ts` uses. Do not duplicate the sanitisers in `app/api/quotes/*`; if a shared piece is needed, move it into `lib/cowork-quotes.ts` or `lib/db/quotes.ts` and import it from both places.

Compile and confirm before proceeding.

## STEP 5. MCP tools

In `lib/mcp/tools.ts` add `listQuotesTool`, `getQuoteTool`, `createQuoteTool`, `updateQuoteTool`, `deleteQuoteTool` with `defineTool`, and add all five to the registry array beside the invoice tools.

- Define `quoteRef = z.string().min(1).describe('quote number (e.g. QT-0007) or uuid')`.
- Write Zod schemas that match the input tables above, with `.describe()` on every non-obvious field. `items[].description` must say it is the client-facing description of that piece of work.
- Tool descriptions must be specific enough for a model to use them cold. `create_quote` must explain `items` versus `line_items` and `scope`. `delete_quote` must say it is a soft delete and when it is refused. `update_quote` must say that `items` replaces both lists and that converted quotes are locked.
- Every write records activity:
  - create: `Created draft quote QT-0007, £5,000.00 ex VAT, 10 items, Bright Fire Services (JobLogic replacement)`
  - update: `Updated quote QT-0007: status draft to sent; line items replaced (10 items, £5,000.00 ex VAT)`, listing only what changed, with `before` set
  - delete: `Deleted draft quote QT-0007, Bright Fire Services (soft delete)`
- Use `formatMoney` for amounts.

Compile and confirm before proceeding.

## STEP 6. REST twin

Add, following the invoice routes exactly for auth, error mapping and activity logging:

- `app/api/cowork/quotes/route.ts`: `GET` (list, `?status=&account=&limit=`), `POST` (create, 201)
- `app/api/cowork/quotes/[ref]/route.ts`: `GET`, `PATCH`, `DELETE`

All five delegate to `lib/cowork-quotes.ts`. No logic in the routes.

Compile and confirm before proceeding.

## STEP 7. Revert support

If `revertCoworkActivity` in `lib/cowork-audit.ts` supports reverting invoice writes, add the matching quote cases: revert a create by soft deleting it, revert an update by restoring `before`, revert a delete by clearing `deleted_at`. If it does not support invoices, skip this step and say so.

Compile and confirm before proceeding.

## STEP 8. Tests and docs

- Extend `scripts/mcp-connector-guard.ts` so `tools/list` is asserted to include `list_quotes`, `get_quote`, `create_quote`, `update_quote` and `delete_quote` on both entry points. Update any tool count it asserts. Run `npm run test:mcp-connector`.
- Add `scripts/cowork-quotes-unit.ts` (same no-network style, Supabase env stubbed) covering the pure functions: `parseQuoteItems` produces matching line items and scope in order, a zero price is accepted, a negative price is rejected naming the row, `items` together with `line_items` is rejected, and `formatQuote` totals match `calculateTotals`. Add an npm script `test:cowork-quotes` and run it.
- Update `docs/MCP_SERVER.md`: add a Quotes section with the five tools, the `items` shape, the lock and delete rules, and one worked example of creating a 3-item quote.
- Do not write to the production database from any test.

## Final check

Run `npm run typecheck && npm run lint` and report the output.

Then commit on `feat/mcp-quote-tools` with `feat(mcp): quote tools (list, get, create, update, soft delete) and Cowork REST twin`, stop, and report:

- files changed
- the migration file, and exactly how Rob applies it to production
- the deploy order: migration first, then merge and deploy
- anything in the audit that differed from this brief
- a smoke test Rob can run after deploy, in this order: `create_quote` with two `items` for a test account, `get_quote` by number, `update_quote` replacing `items` with three, `delete_quote`, then `list_quotes` to confirm it has gone and `recent_cowork_activity` to confirm three log lines

Ask before pushing. Do not merge, and do not remove the worktree.

## Added with the client proposal page (2026-11-19, branch `feat/quote-client-page`)

`publish_quote` input: `quote` (number or uuid), `regenerate?: boolean`. Runs the same completeness gate as the OS Publish button (`publishGateFailures` in `lib/quotes/publish.ts`): an account or contact, at least one item priced above zero, `valid_until` set and not in the past, no `TBC` or `TODO` in an item title or client description, and a summary; only draft, review or sent quotes. On failure nothing changes and it returns `{ quote_number, published: false, failures: string[] }` (200, not an error, so the caller can read and fix them). On success it mints a 256-bit token if there is none, stamps `published_at`, moves draft/review to sent with `sent_at`, logs a `published` event and returns `{ quote_number, published: true, public_url, already_published }`. `regenerate: true` swaps the token; the old link 404s immediately. It does not email anyone.

`revoke_quote_link` input: `quote`. Nulls the token and `published_at`, logs `revoked`, returns `{ quote_number, revoked }` (`false` when there was no link). The quote, its status and any acceptance are untouched.

REST twins: `POST /api/cowork/quotes/{ref}/publish` (body `{ regenerate?: true }`) and `POST /api/cowork/quotes/{ref}/revoke`, both Cowork-key authed and logged to the activity feed. `GET /api/cowork/quotes/{ref}` now returns the `get_quote` detail including `acceptance`.

`scripts/mcp-connector-guard.ts` asserts both new tools on the connector and the bearer route.

