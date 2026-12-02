# Trailhead OS — MCP Server

A [Model Context Protocol](https://modelcontextprotocol.io) server that exposes
Trailhead OS to Claude (Cowork, Claude Code, the API — anywhere with MCP
support) as typed, machine-discoverable tools instead of ad-hoc REST calls.

It is a **thin transport adapter** over the existing Cowork helpers
(`lib/cowork-*.ts`) and `lib/db/*` modules — no business logic of its own. The
same code backs both the Cowork REST API and the MCP tools, so the two surfaces
always agree on validation and response shapes.

---

## Endpoint

```
POST https://app.trailheadholdings.uk/api/mcp
```

(Replace the host with your deployment domain. Locally: `http://localhost:3000/api/mcp`.)

- Transport: **MCP Streamable HTTP**, stateless, JSON responses (no SSE session).
- Method: `POST` only. `GET` returns `405`.
- Runtime: Node.js (`runtime = 'nodejs'`).

---

## Authentication

Every request needs the shared bearer token — the **same `COWORK_API_KEY`** the
Cowork REST API already uses. There is no per-user token; Trailhead OS is
single-user (Rob only).

```
Authorization: Bearer ${COWORK_API_KEY}
```

Missing or wrong token → `401 Unauthorised`. The key lives in Vercel production
env (already set for the Cowork API) and in your local `.env.local`.

> **Middleware note:** `/api/mcp` is whitelisted in `middleware.ts`
> (`publicApiPrefixes`) so the app middleware does not 307-redirect it to
> `/login`. The route enforces the bearer token itself.

---

## Connecting

### From Cowork
Settings → add a custom MCP server:
- URL: `https://app.trailheadholdings.uk/api/mcp`
- Header: `Authorization: Bearer <COWORK_API_KEY>`

### From Claude Code
```sh
claude mcp add trailhead-os \
  --transport http \
  https://app.trailheadholdings.uk/api/mcp \
  --header "Authorization: Bearer ${COWORK_API_KEY}"
```
(or add an equivalent entry to `~/.claude.json`). Confirm with the `whoami` tool.

---

## Tool surface (v1)

8 tools. All inputs are validated server-side; a bad input or IO failure comes
back as a tool result with `isError: true` and a human-readable message.

> The workstream-scoped OS-task tools (`list_workstreams`, `list_tasks`,
> `create_task`, `update_task`, `complete_task`) were removed in brief 19 — the OS
> task system now runs on `engagement_tasks`. Use the `*_engagement_task(s)`
> tools below.

| Tool | Input (required **bold**) | Returns |
|---|---|---|
| `whoami` | — | `{ server, version, status, message, identity }` |
| `list_projects` | `status?` | project summary rows (task counts, next milestone) |
| `get_project` | **`id`** | project + phases + milestones + counts |
| `list_engagement_tasks` | **`project_id`**, `status?`, `priority?` | engagement_task rows (with relations) |
| `bulk_create_engagement_tasks` | **`project_id`**, **`tasks[]`** | created engagement_task rows |
| `update_engagement_task` | **`id`**, + any of `title`, `description`, `status`, `priority`, `due_date`, `labels`, `position` | updated engagement_task row (with relations) |
| `add_note` | **`task_id`**, `title?`, `body?` | created note |
| `briefing` | — | today's brief (tasks, calendar, enquiries, invoices) |

### Sales pipeline tools

These act as Rob (the owner) and refuse any contact that isn't on a sales list, meaning a tag starting `Engineer OS` or `MVP Cricket`. The stage rules live in the database functions `log_sales_outcome` and `set_pipeline_stage`, shared with `/sales`.

| Tool | Input (required **bold**) | Returns |
|---|---|---|
| `log_call_outcome` | **`contact_id`**, **`outcome_code`** (`NA` `VM` `GK` `CB` `CONV` `DEMO` `TRIAL` `WON` `DQ` `LOST`), `summary?` (required for CONV/DEMO/DQ/LOST), `next_action_at?` (required for CB), `next_action_note?`, `duration_seconds?`, `channel?`, `reason?` (required for DQ/LOST) | `{ touchpoint_id, stage_before, stage_after, next_action_at, calendar_event_id }` |
| `set_pipeline_stage` | **`contact_id`**, **`stage`**, `reason?` (required for disqualified/lost) | `{ stage_before, stage_after, changed }` |
| `sales_dashboard` | none | this week and last week tiles, stage funnel, list health |
| `list_queue` | `user_id?`, `limit?` | `{ count, rows[] }`: today's queue in order, CTPS-clear numbers only |

### Quote tools

Thin adapters over `lib/cowork-quotes.ts`, shared with the REST twin at
`/api/cowork/quotes` (`GET` list `?status=&account=&limit=`, `POST` create) and
`/api/cowork/quotes/{ref}` (`GET`, `PATCH`, `DELETE`). Every tool that takes a quote
accepts its **number** (`QT-0007`, case-insensitive) or its **uuid**. Amounts are
GBP ex VAT. Soft-deleted quotes are invisible to every tool and every OS page.

| Tool | Input (required **bold**) | Returns |
|---|---|---|
| `list_quotes` | `status?`, `account_name?`, `limit?` (default 50, max 200) | quote rows without `line_items`/`scope`, plus `line_item_count`, newest first |
| `get_quote` | **`quote`** | the full quote: account, contact, workstream slug, project, line items with `line_total`, scope, `subtotal`/`vat`/`total`, `url` |
| `create_quote` | **`title`**, `items` or `line_items` (one is required), `scope?`, `account_name?`, `contact_name?`, `workstream?`, `project_id?`, `summary?`, `pricing_type?`, `vat_rate?` (20), `issue_date?` (today), `valid_until?`, `payment_terms?`, `notes?`, `estimated_timeline?`, `status?` (`draft` default, or `review`) | the full quote |
| `update_quote` | **`quote`**, + any create field, `status` (any value except `converted`) | the full quote |
| `delete_quote` | **`quote`** | `{ deleted: true, soft: true, quote_number }` |

**Two lists, one convenience field.** A quote has `line_items` (priced rows:
`{ description, qty, unit_price, type }`, `type` = `fixed` · `hourly` ·
`milestone`, default `fixed`) and `scope` (described rows for the quote body and
PDF: `{ phase, description, deliverables[], duration, estimated_hours? }`). The
`items` field fills both from one array, in order:

```ts
items: Array<{
  title: string            // short name of the piece of work → line item description + scope phase
  description: string      // client-facing description, one to three sentences → scope description
  price: number            // unit price; 0 allowed (included at no charge)
  qty?: number             // default 1
  deliverables?: string[]  // default []
  duration?: string        // default "TBC"
  estimated_hours?: number
}>
```

`items` cannot be combined with `line_items` or `scope` (400). On `update_quote`,
`items` replaces **both** lists in full; `line_items` or `scope` alone replace just
that list. Negative qty or price is a 400 naming the row (`items[1] ("Bad"): price
must be zero or greater`).

**Rules.**
- `account_name` / `contact_name` must match an existing record exactly
  (case-insensitive); not found is a 400. Accounts are never created here. A
  contact alone defaults the account from the contact.
- `workstream` is a slug (`app-dev`, `consulting`, …); unknown is a 400.
- On update, `null` clears `account_name`, `contact_name`, `workstream`,
  `project_id`, `valid_until`, `summary`, `notes`, `estimated_timeline`. Moving to
  `sent` stamps `sent_at` if empty. Setting `converted` is a 400; conversion only
  happens from the quote page in the OS.
- **Lock:** a quote with status `converted`, or with `converted_invoice_id` set,
  only accepts `notes`; anything else is a 409.
- **Delete is soft** (`quotes.deleted_at`). Refused (409) for `accepted` or
  `converted` quotes, or any quote linked to an invoice; set the status to
  `declined` or `expired` instead. Unknown or already-deleted is a 404.
- Every write is logged to `cowork_activity` (entity `quote`). A quote update
  stores the changed fields' prior values in `before` and can be reverted from
  the activity log; creates and deletes are not revertible (same as invoices).

Create a 3-item quote:
```sh
... "params":{"name":"create_quote","arguments":{
      "title":"JobLogic replacement",
      "account_name":"Bright Fire Services",
      "workstream":"app-dev",
      "summary":"A field-service app to replace JobLogic for the engineering team.",
      "valid_until":"2026-12-31",
      "items":[
        {"title":"Job scheduling","description":"Office staff schedule and reassign jobs on a shared calendar; engineers see their day on their phone.","price":2500,"deliverables":["Calendar","Mobile job list"],"duration":"3 weeks"},
        {"title":"Engineer forms","description":"Digital service sheets with photos and customer sign-off, synced when signal returns.","price":1800,"duration":"2 weeks"},
        {"title":"Data migration","description":"Customers and sites imported from the JobLogic export.","price":0}
      ]}}}
```

### Information request (RFI) tools

Thin adapters over `lib/cowork-rfi.ts`, shared with the REST twin at
`/api/cowork/rfis` (`GET` list, `POST` create), `/api/cowork/rfis/{id}` (`GET`),
`/api/cowork/rfis/{id}/items` (`PATCH`), `/api/cowork/rfis/{id}/link` (`POST` new
link, `DELETE` revoke) and `/api/cowork/rfis/{id}/export` (`GET`). Requests are
addressed by uuid.

| Tool | Input (required **bold**) | Returns |
|---|---|---|
| `list_rfis` | `status?`, `account_name?`, `account_id?`, `include_archived?`, `limit?` | rows with status, link state and progress. Never the link |
| `get_rfi` | **`id`** | status, account, recipient, link state, progress, every item by key, answers by section |
| `create_rfi` | **`account_id`, `account_name`, or `client_name` for a first contact with no account**, `preset_key?` (`new_website` default, `website_rebuild`, `minimal_quick_start`), `overrides?`, `custom_items?`, `title?`, `recipient_name?`, `recipient_email?`, `recipient_phone?` (mobile for WhatsApp), `due_date?`, `intro_message?`, `strict_required?`, `reminders_enabled?` (true), `engagement_id?`, `project_id?`, `create_link?` (true) | `{ id, link_url, link_expires_at, whatsapp_url, os_url }`. `link_url` is returned this once. `whatsapp_url` opens WhatsApp with the message ready |
| `update_rfi_items` | **`id`**, `overrides?`, `custom_items?` | counts on and required, plus answered items kept but switched off |
| `regenerate_rfi_link` | **`id`** | a new `link_url` (once) and `whatsapp_url`. The old link stops working |
| `revoke_rfi_link` | **`id`** | `{ revoked }` |
| `get_rfi_export` | **`id`** | `{ markdown }` for a build brief |

`overrides` are `{ key, enabled?, required?, label?, help_text? }` against library
item keys (see `get_rfi`). `custom_items` are `{ section_key, label, type,
help_text?, options?, show_if?, required? }`. None of these tools email the
client. Writes are logged to `cowork_activity` (entity `rfi`).

### Enums
- project `status`: `planning` · `active` · `on_hold` · `completed` · `cancelled`
- engagement task `status`: `backlog` · `in_progress` · `review` · `done` · `cancelled`
- engagement task `priority`: `low` · `normal` · `high` · `urgent`
- quote `status`: `draft` · `review` · `sent` · `accepted` · `rejected` · `declined` · `expired` · `converted`
- quote `pricing_type`: `fixed` · `time_and_materials` · `milestone`
- dates: `YYYY-MM-DD`; `completed_at`: ISO datetime

### Example invocations (raw JSON-RPC)

List the tools:
```sh
curl -X POST https://app.trailheadholdings.uk/api/mcp \
  -H "Authorization: Bearer ${COWORK_API_KEY}" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Call a tool:
```sh
curl -X POST https://app.trailheadholdings.uk/api/mcp \
  -H "Authorization: Bearer ${COWORK_API_KEY}" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call",
       "params":{"name":"list_engagement_tasks","arguments":{"project_id":"<uuid>","status":"in_progress"}}}'
```

Import a roadmap (bulk):
```sh
... "params":{"name":"bulk_create_engagement_tasks","arguments":{
      "project_id":"<uuid>",
      "tasks":[{"title":"M1: Auth","priority":"high","labels":["M1"]},
               {"title":"M1: DB schema"}]}}
```

> **`Accept` header is required** by the Streamable HTTP transport: it must list
> both `application/json` and `text/event-stream`. MCP clients send this
> automatically; only raw curl needs it spelled out.

---

## Notes & limits

- **`add_note` attaches to a task** (`task_id`). (Project-scoped notes aren't
  supported — the `notes` table has no `project_id`. See `KNOWN_HARDENING.md`.)
- **`bulk_create_engagement_tasks`** derives the engagement from the project
  (`projects.engagement_id`) and appends `position` after any existing tasks,
  mirroring the roadmap-import commit flow.
- **Rate limits:** none yet. Future tech debt.
- **Audit log:** none yet. Future tech debt.
- **Out of scope for v1:** enquiries, invoices, CRM, calendar mutations,
  per-user tokens, token rotation UI, webhook/subscription tools. See
  `KNOWN_HARDENING.md`.

---

## How it fits together

```
Claude (MCP client)
   │  POST /api/mcp  (Bearer COWORK_API_KEY)
   ▼
app/api/mcp/route.ts          ← auth + WebStandardStreamableHTTPServerTransport
   │
lib/mcp/tools.ts              ← 12 typed tools (zod schemas)
   │
lib/cowork-tasks.ts           ← createCoworkTask / updateCoworkTask / listCoworkTasks / completeCoworkTask
lib/cowork-briefing.ts        ← getCoworkBriefing
lib/db/projects.ts            ← getProjects / getProjectById
lib/db/engagement-tasks.ts    ← listProjectEngagementTasks / bulkCreateEngagementTasks
lib/db/notes.ts               ← addNote
   │
Supabase (service-role client — single-user, no RLS scoping needed)
```

The Cowork REST routes (`/api/cowork/tasks`, `/api/cowork/briefing`, …) call the
exact same helpers, so REST and MCP never drift.
