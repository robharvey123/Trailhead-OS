# Agent protocol: scheduled runs, Pause all and queued runs

How a scheduled Claude agent should behave against the Trailhead OS agent
control plane. Tools are on the MCP server at `/api/mcp`; the same calls exist
on the Cowork REST API (`Authorization: Bearer {COWORK_API_KEY}`).

## Every scheduled run

1. Call `agent_status {agent}` (`GET /api/cowork/agents/{slug}/status`).
   If `runnable` is false, stop and do nothing else.
2. Call `agent_run_requests_pending {agent}` (`GET /api/cowork/agent-run-requests?agent={slug}`).
   - If a request exists, call `agent_run_start {agent, request_id}`. Treat the
     request `note` (also in the run's `metadata.request_note`) as the focus of this run.
   - If none, call `agent_run_start {agent}` as a normal scheduled run.
3. Before each batch of work, call `agent_status` again. If it is not
   runnable, call `agent_run_finish` with status `cancelled` and a one-line
   summary, then stop.
4. Propose anything outbound or money-related with `agent_propose_action` and
   wait for a person to approve it. Never retry a refused call.
5. Finish with `agent_run_finish` and record the week's metrics with
   `agent_metric_record`.

## Meetings and leads

- `list_meetings`, `get_meeting`: notes, attendees and actions. `has_notes: false` means the call was not recorded or its notes have not arrived.
- `resolve_meeting_action`: after creating a task for a meeting action, pass its `task_id` so the meeting page stops offering it.
- `list_leads`: the Leads inbox, read only. A person approves or dismisses leads in the UI.

## The command centre

`/agents/command` shows the newest brief from the `chief-of-staff` agent beside
live figures. The Chief of Staff passes the brief as `brief` on
`agent_run_finish` (shape in `lib/agents/brief.ts`), and it is kept on that run.
The page is for admins only.

## Codes

| Code | HTTP | Meaning |
|------|------|---------|
| `agents_paused_globally` | 409 | A person or Claude pressed Pause all. Only a person can resume, in the UI. |
| `agent_paused` | 409 | This agent is paused on its own. |
| `agent_retired` | 409 | This agent is retired. |
| `request_already_queued` | 409 | One open request per agent. The body carries the existing `request`. |
| `request_not_available` | 409 | The request was claimed, cancelled or expired. |
| `request_not_found` | 404 | No such request. |

`agent_run_finish`, `agent_metric_record` and `agent_action_executed` keep
working while paused, so an agent can always close out cleanly.

## What the API can and cannot do

- Pause all: `agents_pause_all {reason?}` / `POST /api/cowork/agent-controls/pause`. Idempotent.
- Read the pause state: `GET /api/cowork/agent-controls`.
- Queue a run: `agent_run_request {agent, note?}` / `POST /api/cowork/agents/{slug}/run-requests`.
  This does not start the agent. It runs at its next scheduled check.
- There is no resume and no cancel through the API or MCP. A person does both
  on `/agents`. The database refuses a resume from anything but a signed-in person.

A pause is soft for runs in flight: the agent stops when it next calls the OS.
The hard stop is turning the scheduled task off in Claude.
