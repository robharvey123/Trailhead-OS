import { createClient } from '@/lib/supabase/server'
import { toClientSafeTask, resolveTimeEntryDescription, type ClientSafeTask } from '@/lib/engagements/client-safe'
import { billingPeriodStartFor, billingPeriodsTouching, entryDateLowerBound, formatBillingPeriod } from '@/lib/engagements/periods'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>
async function getSupabase(client?: SupabaseClient) {
  return client ?? createClient()
}

/**
 * The factual spine of a reporting period — deterministic and reproducible. Task
 * state is reconstructed from engagement_task_activity (the immutable history),
 * NEVER from engagement_tasks.status/completed_at (mutable caches), so a report
 * regenerated months later for the same period returns identical content.
 * Contains no AI and no leaky fields (task arrays pass the client-safe projection).
 */

const IN_PROGRESS_STATUSES = new Set(['in_progress', 'review'])
const COMPLETED_STATUS = 'done'
const DEAD_STATUSES = new Set(['done', 'cancelled'])
const DEFAULT_LOOKAHEAD_DAYS = 7

/** `key` is the task id: it lets the review screen hide one item. Never rendered. */
export type SpineTask = ClientSafeTask & { key?: string }
export type SpineCompletedTask = SpineTask & { completed_at: string; reopened: boolean }
export type SpineInProgressTask = SpineTask & { started_at: string | null }
export type SpineAddedTask = SpineTask & { created_at: string }

/** A client interaction in the period: a logged touchpoint or an email thread. */
export type SpineTouchpoint = {
  key: string
  date: string
  type: 'call' | 'email' | 'message' | 'meeting'
  subject: string
  with: string | null
  /** Emails in the thread within the period (email rows only). */
  count?: number
  direction?: 'sent' | 'received' | 'both'
}

/** One time entry in the period, client-safe. `description` is null when the
 * entry has no client wording yet; the PDF then labels it by project. */
export type SpineTimeEntry = {
  key: string
  date: string
  description: string | null
  project: string | null
  hours: number
}

export type EngagementPeriodSpine = {
  engagement: { code: string | null; name: string; period_start: string; period_end: string; includes_pre_start_from?: string | null }
  completed: SpineCompletedTask[]
  in_progress: SpineInProgressTask[]
  scheduled_next: SpineTask[]
  slipped: SpineTask[]
  /** Tasks added to the plan during the period that are not yet started. */
  added?: SpineAddedTask[]
  unattributed: { count: number; hours: number }
  hours: {
    used_in_period: number
    // One row per BILLING month the period touches (anchored on the engagement's
    // billing_month_start_day, e.g. 15 Aug to 14 Sep), so a week straddling a
    // rollover reports each billing month against its own allowance. `month` is the
    // display label; reports generated before billing months stored "YYYY-MM".
    months: Array<{ month: string; period_start?: string; period_end?: string; used: number; included: number | null; over: number }>
  }
  tier1_movements: { account_name: string; gate: string; date: string }[]
  tier1_position: { account_name: string; gates_set: number; is_complete: boolean }[]
  // Open deals on the tier-1 accounts, grouped by stage. Account + stage only —
  // deal names are internal sales-side labels, never client-safe.
  pipeline: { stage: string; accounts: string[] }[]
  meetings: { key?: string; date: string; title: string; attendees_summary: string; minutes?: number | null }[]
  risks: { raised_at: string; title: string; status: string; detail: string | null }[]
  touchpoints?: SpineTouchpoint[]
  /** Every time entry in the period (hours only, no rates or people). */
  time_log?: SpineTimeEntry[]
  /** Everything logged on the engagement up to the period end. */
  all_time?: { hours: number; first_entry: string | null; by_project: { project: string; hours: number }[] }
  /** Item keys the reviewer took out of this report. Kept across regenerations. */
  hidden?: string[]
}

// ── Pure date helpers (no now(), so the spine is time-invariant) ──────────────

/** Date portion of an ISO timestamp/date — ISO strings sort lexicographically. */
function dateOf(ts: string | null | undefined): string {
  return (ts ?? '').slice(0, 10)
}
function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ── Task state reconstruction (history only) ──────────────────────────────────

export type TaskRow = {
  id: string
  title: string
  description: string | null
  client_description: string | null
  due_date: string | null
  created_at: string
  /** Current status and completed_at: used ONLY when a task has no recorded
   * history (tasks made before the activity log, or by a bulk import). */
  status?: string | null
  completed_at?: string | null
}

/** History for a task, or a minimal synthetic one when nothing was recorded.
 * Without it a task completed through a path that skipped the activity log
 * (MCP, bulk edit, import) would never appear in any report. */
function historyFor(task: TaskRow, recorded: StatusTransition[] | undefined): StatusTransition[] {
  if (recorded && recorded.length) return recorded
  const status = task.status ?? 'backlog'
  if (status === 'backlog') return []
  const at = status === COMPLETED_STATUS && task.completed_at ? task.completed_at : task.created_at
  return [{ from: 'backlog', to: status, created_at: at }]
}
export type StatusTransition = { to: string; from: string | null; created_at: string }

/** Status as at `at`, from the transition history alone. The first transition's
 * `from` is the true creation status; 'backlog' (the schema default) if none. */
export function reconstructStatusAsAt(transitions: StatusTransition[], at: string): string {
  const sorted = [...transitions].sort((a, b) => a.created_at.localeCompare(b.created_at))
  const initial = sorted.length ? sorted[0].from ?? 'backlog' : 'backlog'
  let state = initial
  for (const t of sorted) {
    if (dateOf(t.created_at) <= at) state = t.to
    else break
  }
  return state
}

function completingTransitionInPeriod(
  transitions: StatusTransition[],
  periodStart: string,
  periodEnd: string
): StatusTransition | null {
  const within = transitions
    .filter((t) => dateOf(t.created_at) >= periodStart && dateOf(t.created_at) <= periodEnd)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const last = within[within.length - 1]
  return last && last.to === COMPLETED_STATUS ? last : null
}

function firstStartedAt(transitions: StatusTransition[]): string | null {
  const started = transitions
    .filter((t) => IN_PROGRESS_STATUSES.has(t.to))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))[0]
  return started ? dateOf(started.created_at) : null
}

export type TaskBuckets = {
  completed: SpineCompletedTask[]
  in_progress: SpineInProgressTask[]
  scheduled_next: SpineTask[]
  slipped: SpineTask[]
  added: SpineAddedTask[]
}

/**
 * Pure bucketing of tasks for a period from their history. Reads only due_date,
 * created_at and the transition list — never a task's current status column — so
 * mutating current status without changing history yields identical output.
 */
export function deriveTaskBuckets(
  tasks: TaskRow[],
  transitionsByTask: Map<string, StatusTransition[]>,
  periodStart: string,
  periodEnd: string,
  lookaheadDays = DEFAULT_LOOKAHEAD_DAYS
): TaskBuckets {
  const scheduledUntil = addDaysIso(periodEnd, lookaheadDays)
  const completed: SpineCompletedTask[] = []
  const in_progress: SpineInProgressTask[] = []
  const scheduled_next: SpineTask[] = []
  const slipped: SpineTask[] = []
  const added: SpineAddedTask[] = []

  for (const task of tasks) {
    if (dateOf(task.created_at) > periodEnd) continue // did not exist yet
    const transitions = historyFor(task, transitionsByTask.get(task.id))
    const safe: SpineTask = { ...toClientSafeTask(task), key: task.id }

    const completing = completingTransitionInPeriod(transitions, periodStart, periodEnd)
    if (completing) {
      const reopened = transitions.some((t) => t.to === COMPLETED_STATUS && dateOf(t.created_at) < periodStart)
      completed.push({ ...safe, completed_at: dateOf(completing.created_at), reopened })
      continue
    }

    const state = reconstructStatusAsAt(transitions, periodEnd)
    if (DEAD_STATUSES.has(state)) continue // done in an earlier period, or cancelled

    const pastDue = task.due_date != null && task.due_date <= periodEnd
    if (pastDue) {
      // Slipped is its own bucket and takes precedence over in_progress — never hide slippage.
      slipped.push(safe)
      continue
    }
    if (IN_PROGRESS_STATUSES.has(state)) {
      in_progress.push({ ...safe, started_at: firstStartedAt(transitions) })
      continue
    }
    if (state === 'backlog' && task.due_date != null && task.due_date > periodEnd && task.due_date <= scheduledUntil) {
      scheduled_next.push(safe)
      continue
    }
    const createdIn = dateOf(task.created_at) >= periodStart && dateOf(task.created_at) <= periodEnd
    if (createdIn && state === 'backlog') {
      added.push({ ...safe, created_at: dateOf(task.created_at) })
    }
  }

  // Stable ordering for byte-identical output.
  const byTitle = (a: SpineTask, b: SpineTask) => a.title.localeCompare(b.title)
  completed.sort((a, b) => a.completed_at.localeCompare(b.completed_at) || byTitle(a, b))
  in_progress.sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? '') || byTitle(a, b))
  scheduled_next.sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? '') || byTitle(a, b))
  slipped.sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? '') || byTitle(a, b))
  added.sort((a, b) => a.created_at.localeCompare(b.created_at) || byTitle(a, b))
  return { completed, in_progress, scheduled_next, slipped, added }
}

// ── The builder ───────────────────────────────────────────────────────────────

function isUuid(s: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
}

type EngRow = {
  id: string
  code: string | null
  name: string
  included_hours_monthly: number | null
  start_date: string | null
  billing_month_start_day: number | null
  end_client_account_id: string | null
  billed_via_account_id: string | null
}

export async function buildEngagementPeriodReport(
  engagementRef: string,
  periodStart: string,
  periodEnd: string,
  opts: { lookaheadDays?: number } = {},
  client?: SupabaseClient
): Promise<EngagementPeriodSpine> {
  const supabase = await getSupabase(client)

  const engQuery = supabase
    .from('engagements')
    .select('id, code, name, included_hours_monthly, start_date, billing_month_start_day, end_client_account_id, billed_via_account_id')
  const { data: eng, error: engErr } = await (isUuid(engagementRef)
    ? engQuery.eq('id', engagementRef)
    : engQuery.eq('code', engagementRef)
  ).maybeSingle()
  if (engErr) throw new Error(engErr.message || 'Failed to load engagement')
  if (!eng) throw new Error(`Engagement not found: ${engagementRef}`)
  const e = eng as EngRow

  // Time entries: everything up to periodEnd (no lower bound). The billing-month
  // rows, the period total and the all-time total all come from this one read,
  // bounded by periodEnd so nothing logged after the period moves a past report.
  const touchedPeriods = billingPeriodsTouching(periodStart, periodEnd, e)
  // A period containing the start date also absorbs pre-start work into its total.
  const periodFoldsPreStart = entryDateLowerBound(periodStart, periodEnd, e) === null

  // Client accounts for the meetings join. Empty in.() is a 400, so fall back to a
  // no-match sentinel when the engagement has neither account set.
  const clientAccountIds = [e.end_client_account_id, e.billed_via_account_id].filter(Boolean) as string[]
  const meetingAccounts = clientAccountIds.length ? clientAccountIds : ['00000000-0000-0000-0000-000000000000']
  const periodFrom = `${periodStart}T00:00:00`
  const periodTo = `${periodEnd}T23:59:59`

  // Projects under the engagement and the client's people: meetings, calls and
  // emails are filed against any of these, not only the engagement itself.
  const [projectsRes, peopleRes] = await Promise.all([
    supabase.from('projects').select('id, name').eq('engagement_id', e.id),
    supabase.from('contacts').select('id, name').in('account_id', meetingAccounts),
  ])
  const projectIds = ((projectsRes.data ?? []) as Array<{ id: string }>).map((p) => p.id)
  const projectsOrSentinel = projectIds.length ? projectIds : ['00000000-0000-0000-0000-000000000000']
  const contactNames = new Map(((peopleRes.data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name]))
  const contactIds = [...contactNames.keys()]
  const contactsOrSentinel = contactIds.length ? contactIds : ['00000000-0000-0000-0000-000000000000']

  const [tasksRes, entriesRes, tier1Res, calRes, accountMeetingsRes, risksRes, touchRes, emailRes, linkedMeetingsRes] = await Promise.all([
    // Tasks marked internal (client_visible = false) never enter a client report.
    // Unmarked tasks are included; the review screen lets the sender hide any item.
    supabase
      .from('engagement_tasks')
      .select('id, title, description, client_description, due_date, created_at, status, completed_at')
      .eq('engagement_id', e.id)
      .or('client_visible.is.null,client_visible.eq.true'),
    supabase
      .from('time_entries')
      .select('id, entry_date, duration_minutes, client_description, description, project:projects(name), task:engagement_tasks(title, client_description)')
      .eq('engagement_id', e.id)
      .eq('is_running', false)
      .lte('entry_date', periodEnd)
      .order('entry_date', { ascending: true }),
    supabase
      .from('tier1_milestones')
      .select('account_id, range_review_decided_at, go_live_confirmed_at, first_po_received_at, is_complete, account:accounts(name)')
      .eq('engagement_id', e.id),
    supabase
      .from('calendar_events')
      .select('id, title, start_at, end_at, all_day, contact:contacts(name)')
      .or(`engagement_id.eq.${e.id},project_id.in.(${projectsOrSentinel.join(',')})`)
      .gte('start_at', periodFrom)
      .lte('start_at', periodTo),
    supabase
      .from('meetings')
      .select('id, title, meeting_date, attendees, account_id, duration_seconds')
      .or(`engagement_id.eq.${e.id},account_id.in.(${meetingAccounts.join(',')}),project_id.in.(${projectsOrSentinel.join(',')})`)
      .gte('meeting_date', periodFrom)
      .lte('meeting_date', periodTo),
    supabase
      .from('engagement_risks')
      .select('title, detail, status, raised_at, closed_at')
      .eq('engagement_id', e.id),
    // Logged calls, messages and meetings. Notes are private jottings: never sent.
    supabase
      .from('touchpoints')
      .select('id, type, subject, occurred_at, contact_id, contact:contacts(name)')
      .or(`engagement_id.eq.${e.id},account_id.in.(${meetingAccounts.join(',')}),contact_id.in.(${contactsOrSentinel.join(',')})`)
      .neq('type', 'note')
      .gte('occurred_at', periodFrom)
      .lte('occurred_at', periodTo),
    supabase
      .from('email_logs')
      .select('id, gmail_thread_id, subject, direction, contact_id, message_at')
      .or(`account_id.in.(${meetingAccounts.join(',')}),contact_id.in.(${contactsOrSentinel.join(',')})`)
      .gte('message_at', periodFrom)
      .lte('message_at', periodTo)
      .limit(500),
    // Meetings linked to the client through the link table (multi-account meetings).
    supabase
      .from('meeting_accounts')
      .select('meeting:meetings(id, title, meeting_date, attendees, duration_seconds)')
      .in('account_id', meetingAccounts),
  ])
  if (tasksRes.error) throw new Error(tasksRes.error.message)

  const tasks = (tasksRes.data ?? []) as TaskRow[]
  const taskIds = tasks.map((t) => t.id)

  // Transition history for those tasks.
  const transitionsByTask = new Map<string, StatusTransition[]>()
  if (taskIds.length) {
    const { data: acts } = await supabase
      .from('engagement_task_activity')
      .select('task_id, payload, created_at')
      .eq('kind', 'status_changed')
      .in('task_id', taskIds)
    for (const a of (acts ?? []) as Array<{ task_id: string; payload: { from?: string; to?: string }; created_at: string }>) {
      if (!a.payload?.to) continue
      const list = transitionsByTask.get(a.task_id) ?? []
      list.push({ to: a.payload.to, from: a.payload.from ?? null, created_at: a.created_at })
      transitionsByTask.set(a.task_id, list)
    }
  }

  const buckets = deriveTaskBuckets(tasks, transitionsByTask, periodStart, periodEnd, opts.lookaheadDays)

  // Hours (no money). One fetch covers used_in_period, the per-month breakdown and
  // the unattributed tally.
  type EntryRow = {
    id: string
    project: { name: string } | { name: string }[] | null
    entry_date: string
    duration_minutes: number | null
    client_description: string | null
    description: string | null
    task: { title: string | null; client_description: string | null } | { title: string | null; client_description: string | null }[] | null
  }
  const entryRows = (entriesRes.data ?? []) as unknown as EntryRow[]
  const included_monthly = e.included_hours_monthly

  const monthUsed = new Map<string, number>()
  let periodMinutes = 0
  let unattributedCount = 0
  let unattributedMinutes = 0
  let allTimeMinutes = 0
  let firstEntry: string | null = null
  const projectMinutes = new Map<string, number>()
  const time_log: SpineTimeEntry[] = []
  for (const r of entryRows) {
    const mins = r.duration_minutes ?? 0
    const project = (Array.isArray(r.project) ? r.project[0] : r.project)?.name ?? null
    allTimeMinutes += mins
    if (firstEntry === null || r.entry_date < firstEntry) firstEntry = r.entry_date
    const pKey = project ?? ''
    projectMinutes.set(pKey, (projectMinutes.get(pKey) ?? 0) + mins)
    const bucket = billingPeriodStartFor(r.entry_date, e)
    monthUsed.set(bucket, (monthUsed.get(bucket) ?? 0) + mins)
    const inPeriod = r.entry_date <= periodEnd && (r.entry_date >= periodStart || periodFoldsPreStart)
    if (inPeriod) {
      periodMinutes += mins
      const task = Array.isArray(r.task) ? r.task[0] : r.task
      const description = resolveTimeEntryDescription({
        entry_client_description: r.client_description,
        entry_description: r.description,
        task_client_description: task?.client_description ?? null,
        task_title: task?.title ?? null,
      })
      if (description === null) {
        unattributedCount += 1
        unattributedMinutes += mins
      }
      time_log.push({ key: r.id, date: r.entry_date, description, project, hours: round2(mins / 60) })
    }
  }
  time_log.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))
  const all_time: NonNullable<EngagementPeriodSpine['all_time']> = {
    hours: round2(allTimeMinutes / 60),
    first_entry: firstEntry,
    by_project: [...projectMinutes.entries()]
      .filter(([name]) => name !== '')
      .map(([project, m]) => ({ project, hours: round2(m / 60) }))
      .sort((a, b) => b.hours - a.hours || a.project.localeCompare(b.project)),
  }
  const used_in_period = round2(periodMinutes / 60)
  // Every billing month the period touches, in order.
  const months: EngagementPeriodSpine['hours']['months'] = touchedPeriods.map((p) => {
    const used = round2((monthUsed.get(p.start) ?? 0) / 60)
    const over = included_monthly != null ? round2(Math.max(0, used - included_monthly)) : 0
    return {
      month: formatBillingPeriod(p, { year: true }),
      period_start: p.start,
      period_end: p.end,
      used,
      included: included_monthly,
      over,
    }
  })

  // Tier 1.
  type Tier1 = {
    account_id: string
    range_review_decided_at: string | null
    go_live_confirmed_at: string | null
    first_po_received_at: string | null
    is_complete: boolean
    account: { name: string } | { name: string }[] | null
  }
  const gateLabels: Array<[keyof Tier1, string]> = [
    ['range_review_decided_at', 'Range review decided'],
    ['go_live_confirmed_at', 'Go-live confirmed'],
    ['first_po_received_at', 'First PO received'],
  ]
  const tier1_movements: EngagementPeriodSpine['tier1_movements'] = []
  const tier1_position: EngagementPeriodSpine['tier1_position'] = []
  for (const m of (tier1Res.data ?? []) as unknown as Tier1[]) {
    const name = (Array.isArray(m.account) ? m.account[0] : m.account)?.name ?? '—'
    let gatesSet = 0
    for (const [col, label] of gateLabels) {
      const val = m[col] as string | null
      if (val) {
        gatesSet += 1
        if (val >= periodStart && val <= periodEnd) tier1_movements.push({ account_name: name, gate: label, date: val })
      }
    }
    tier1_position.push({ account_name: name, gates_set: gatesSet, is_complete: Boolean(m.is_complete) })
  }
  tier1_movements.sort((a, b) => a.date.localeCompare(b.date) || a.account_name.localeCompare(b.account_name))
  tier1_position.sort((a, b) => a.account_name.localeCompare(b.account_name))

  // Pipeline — open deals on the tier-1 accounts, grouped by stage. Account + stage
  // only; deal names are internal sales labels and never rendered. Empty in.() is a
  // 400, so fall back to the same no-match sentinel the meetings query uses.
  const tier1AccountIds = ((tier1Res.data ?? []) as unknown as Tier1[]).map((m) => m.account_id).filter(Boolean)
  const dealAccounts = tier1AccountIds.length ? tier1AccountIds : ['00000000-0000-0000-0000-000000000000']
  const { data: dealsData } = await supabase
    .from('deals')
    .select('stage, account:accounts(name)')
    .in('account_id', dealAccounts)
    .not('stage', 'in', '("Won","Lost")')
  const byStage = new Map<string, Set<string>>()
  for (const d of (dealsData ?? []) as unknown as Array<{ stage: string; account: { name: string } | { name: string }[] | null }>) {
    const name = (Array.isArray(d.account) ? d.account[0] : d.account)?.name
    if (!name) continue
    ;(byStage.get(d.stage) ?? byStage.set(d.stage, new Set<string>()).get(d.stage)!).add(name)
  }
  const pipeline: EngagementPeriodSpine['pipeline'] = [...byStage.entries()]
    .map(([stage, accounts]) => ({ stage, accounts: [...accounts].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => a.stage.localeCompare(b.stage))

  // Meetings — calendar events on this engagement, unioned with recorded meetings
  // on the engagement's client accounts, deduped by (date, title). No fabrication.
  type MeetingOut = EngagementPeriodSpine['meetings'][number]
  const meetingMap = new Map<string, MeetingOut>()
  type MeetingRow = { id: string; title: string; meeting_date: string | null; attendees: Array<{ name?: string }> | null; duration_seconds: number | null }
  // Recorded meetings first: they carry real attendees and length.
  const recorded = [
    ...((accountMeetingsRes.data ?? []) as unknown as MeetingRow[]),
    ...((linkedMeetingsRes.data ?? []) as unknown as Array<{ meeting: MeetingRow | MeetingRow[] | null }>)
      .map((l) => (Array.isArray(l.meeting) ? l.meeting[0] : l.meeting))
      .filter((m): m is MeetingRow => Boolean(m)),
  ]
  for (const g of recorded) {
    if (!g.meeting_date) continue
    const date = dateOf(g.meeting_date)
    if (date < periodStart || date > periodEnd) continue
    const key = `${date}|${g.title}`
    if (meetingMap.has(key)) continue
    const names = (g.attendees ?? []).map((a) => a?.name).filter(Boolean).join(', ')
    // Durations over a day are bad data (some notes carry epoch ms as length).
    const minutes = g.duration_seconds && g.duration_seconds > 0 && g.duration_seconds < 86400 ? Math.round(g.duration_seconds / 60) : null
    meetingMap.set(key, { key: `meeting:${g.id}`, date, title: g.title, attendees_summary: names, minutes })
  }
  type CalRow = { id: string; title: string; start_at: string; end_at: string | null; all_day: boolean | null; contact: { name: string } | { name: string }[] | null }
  for (const c of (calRes.data ?? []) as unknown as CalRow[]) {
    const contact = Array.isArray(c.contact) ? c.contact[0] : c.contact
    const date = dateOf(c.start_at)
    const key = `${date}|${c.title}`
    if (meetingMap.has(key)) continue
    const minutes = !c.all_day && c.end_at ? Math.max(0, Math.round((Date.parse(c.end_at) - Date.parse(c.start_at)) / 60000)) || null : null
    meetingMap.set(key, { key: `event:${c.id}`, date, title: c.title, attendees_summary: contact?.name ?? '', minutes })
  }
  const meetings = [...meetingMap.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))

  // Touchpoints: logged calls/messages/meetings, plus email threads with the
  // client's people (one row per thread, not per email).
  const touchpoints: SpineTouchpoint[] = []
  type TouchRow = { id: string; type: string; subject: string; occurred_at: string; contact_id: string | null; contact: { name: string } | { name: string }[] | null }
  for (const t of (touchRes.data ?? []) as unknown as TouchRow[]) {
    const contact = Array.isArray(t.contact) ? t.contact[0] : t.contact
    const type = (['call', 'email', 'message', 'meeting'].includes(t.type) ? t.type : 'call') as SpineTouchpoint['type']
    // A logged meeting that matches a recorded one is the same event.
    if (type === 'meeting' && meetingMap.has(`${dateOf(t.occurred_at)}|${t.subject}`)) continue
    touchpoints.push({ key: `touch:${t.id}`, date: dateOf(t.occurred_at), type, subject: t.subject, with: contact?.name ?? null })
  }
  type EmailRow = { id: string; gmail_thread_id: string | null; subject: string | null; direction: string | null; contact_id: string | null; message_at: string }
  const threads = new Map<string, { first: EmailRow; last: string; count: number; sent: boolean; received: boolean; contact: string | null }>()
  for (const m of (emailRes.data ?? []) as unknown as EmailRow[]) {
    const id = m.gmail_thread_id ?? m.id
    const cur = threads.get(id)
    const sent = m.direction === 'outbound' || m.direction === 'sent'
    const who = m.contact_id ? contactNames.get(m.contact_id) ?? null : null
    if (!cur) threads.set(id, { first: m, last: m.message_at, count: 1, sent, received: !sent, contact: who })
    else {
      cur.count += 1
      if (m.message_at > cur.last) cur.last = m.message_at
      if (m.message_at < cur.first.message_at) cur.first = m
      cur.sent ||= sent
      cur.received ||= !sent
      cur.contact ||= who
    }
  }
  for (const [id, t] of threads) {
    const subject = (t.first.subject ?? '').replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').trim() || '(no subject)'
    touchpoints.push({
      key: `email:${id}`,
      date: dateOf(t.last),
      type: 'email',
      subject,
      with: t.contact,
      count: t.count,
      direction: t.sent && t.received ? 'both' : t.sent ? 'sent' : 'received',
    })
  }
  touchpoints.sort((a, b) => a.date.localeCompare(b.date) || a.subject.localeCompare(b.subject))

  // Risks: open at any point during the period, or closed within it.
  const risks = ((risksRes.data ?? []) as Array<{ title: string; detail: string | null; status: string; raised_at: string; closed_at: string | null }>)
    .filter((r) => dateOf(r.raised_at) <= periodEnd && (r.closed_at == null || dateOf(r.closed_at) >= periodStart))
    .map((r) => ({ raised_at: dateOf(r.raised_at), title: r.title, status: r.status, detail: r.detail }))
    .sort((a, b) => a.raised_at.localeCompare(b.raised_at) || a.title.localeCompare(b.title))

  // Pre-start fold marker for the PDF period line: earliest entry only when the
  // period absorbs pre-start work and rows actually pre-date the contract start.
  let includesPreStartFrom: string | null = null
  if (periodFoldsPreStart && e.start_date) {
    for (const r of entryRows) {
      const d = r.entry_date
      if (d < e.start_date && (includesPreStartFrom === null || d < includesPreStartFrom)) includesPreStartFrom = d
    }
  }

  return {
    engagement: { code: e.code, name: e.name, period_start: periodStart, period_end: periodEnd, includes_pre_start_from: includesPreStartFrom },
    completed: buckets.completed,
    in_progress: buckets.in_progress,
    scheduled_next: buckets.scheduled_next,
    slipped: buckets.slipped,
    added: buckets.added,
    unattributed: { count: unattributedCount, hours: round2(unattributedMinutes / 60) },
    hours: { used_in_period, months },
    tier1_movements,
    tier1_position,
    pipeline,
    meetings,
    risks,
    touchpoints,
    time_log,
    all_time,
    hidden: [],
  }
}

/** The spine with every item the reviewer hid taken out. Render and narrate from this. */
export function visibleSpine(spine: EngagementPeriodSpine): EngagementPeriodSpine {
  const hidden = new Set(spine.hidden ?? [])
  if (!hidden.size) return spine
  const keep = <T extends { key?: string }>(xs: T[] | undefined): T[] => (xs ?? []).filter((x) => !x.key || !hidden.has(x.key))
  return {
    ...spine,
    completed: keep(spine.completed),
    in_progress: keep(spine.in_progress),
    scheduled_next: keep(spine.scheduled_next),
    slipped: keep(spine.slipped),
    added: keep(spine.added),
    meetings: keep(spine.meetings),
    touchpoints: keep(spine.touchpoints),
  }
}
