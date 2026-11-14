import { createClient } from '@/lib/supabase/server'
import {
  calculateTotals,
  roundMoney,
  type Account,
  type Contact,
  type EngagementTaskPriority,
  type EngagementTaskStatus,
  type LineItem,
  type Task,
  type TaskPriority,
  type TaskWithWorkstream,
  type Workstream,
} from '@/lib/types'

/**
 * Cross-table queries for the dashboard: what needs the signed-in person's
 * attention today, wherever it is stored.
 *
 * Work lives in two task tables. `engagement_tasks` holds project and
 * engagement tasks (assigned by people id). The older `tasks` table holds the
 * "master tasks" made by quick-add and by the Cowork API (owned by auth user
 * id). Money lives in `invoices` plus the `invoice_payments` ledger, and in
 * `quotes`. Everything here goes through the caller's own client, so row
 * security still decides what each role can read.
 */

type SupabaseClient = Awaited<ReturnType<typeof createClient>>
type RelationValue<T> = T | T[] | null
type CountOptions = { count: 'exact'; head?: boolean }

function firstRelation<T>(value: RelationValue<T> | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

async function getSupabase(client?: SupabaseClient) {
  return client ?? createClient()
}

/* ---------------------------------------------------------------------------
   Tasks
   --------------------------------------------------------------------------- */

/** One priority scale for both task tables: the engagement task scale. */
export type AttentionPriority = EngagementTaskPriority

export type AttentionSource = 'engagement' | 'master'

export interface AttentionTask {
  id: string
  /** `engagement`: a row in engagement_tasks, with its own page. `master`: a row in the older tasks table. */
  source: AttentionSource
  title: string
  due_date: string | null
  priority: AttentionPriority
  /** The project, engagement or workstream the task sits under. */
  context: string | null
  /** An engagement task nobody is assigned to. An owner sees these as theirs. */
  unassigned: boolean
  /** Board position, handed back unchanged when the task is completed from the brief. */
  position: number
}

export interface AttentionScope {
  /** Auth user id: owns master tasks. */
  userId: string
  /** People id: assignee and reporter on engagement tasks. Null when the login has no person record. */
  personId: string | null
  /** Owner or admin. Sees unassigned and unowned work as their own. */
  isAdmin: boolean
  /** Today as YYYY-MM-DD in Europe/London. */
  today: string
}

/** Ids of the engagements and projects whose unassigned tasks count as live work. */
export interface LiveWorkIds {
  engagementIds: string[]
  projectIds: string[]
}

export interface AttentionQueue {
  /** The most pressing rows only. `total` is the true size of the queue. */
  rows: AttentionTask[]
  total: number
  /** Due before today. */
  overdue: number
  /** Due today exactly. Never includes overdue. */
  dueToday: number
}

const QUEUE_VISIBLE = 10
/** The master table cannot be ordered by priority in SQL (it is free text), so a few spare rows are fetched and ranked here. */
const MASTER_QUEUE_FETCH = 40
const WEEK_FETCH = 100

const PRIORITY_RANK: Record<AttentionPriority, number> = { urgent: 3, high: 2, normal: 1, low: 0 }

/** The older table has low, medium, high, urgent and critical. */
export function fromMasterPriority(priority: TaskPriority | null | undefined): AttentionPriority {
  if (priority === 'critical' || priority === 'urgent') return 'urgent'
  if (priority === 'high') return 'high'
  if (priority === 'low') return 'low'
  return 'normal'
}

/** 0 overdue, 1 due today, 2 in the queue on priority alone. */
function bucketOf(task: Pick<AttentionTask, 'due_date'>, today: string): number {
  if (task.due_date && task.due_date < today) return 0
  if (task.due_date === today) return 1
  return 2
}

/**
 * Overdue first with the most overdue at the top, then due today, then urgent
 * work that is not due yet (dated before undated). Priority breaks a tie.
 */
export function compareAttention(left: AttentionTask, right: AttentionTask, today: string): number {
  const bucket = bucketOf(left, today) - bucketOf(right, today)
  if (bucket !== 0) return bucket

  if (left.due_date !== right.due_date) {
    if (!left.due_date) return 1
    if (!right.due_date) return -1
    return left.due_date < right.due_date ? -1 : 1
  }

  const priority = PRIORITY_RANK[right.priority] - PRIORITY_RANK[left.priority]
  if (priority !== 0) return priority

  return left.title.localeCompare(right.title)
}

/**
 * Active engagements, and projects that are planning or active. An unassigned
 * task belongs to an owner only while the work it sits under is live.
 */
export async function getLiveWorkIds(client?: SupabaseClient): Promise<LiveWorkIds> {
  const supabase = await getSupabase(client)
  const [engagements, projects] = await Promise.all([
    supabase.from('engagements').select('id').eq('status', 'Active'),
    supabase.from('projects').select('id').in('status', ['planning', 'active']),
  ])

  if (engagements.error) throw new Error(engagements.error.message || 'Failed to load active engagements')
  if (projects.error) throw new Error(projects.error.message || 'Failed to load active projects')

  return {
    engagementIds: ((engagements.data ?? []) as Array<{ id: string }>).map((row) => row.id),
    projectIds: ((projects.data ?? []) as Array<{ id: string }>).map((row) => row.id),
  }
}

/**
 * Whose engagement tasks these are, as one PostgREST `or` filter:
 * assigned to me, or reported by me, or (owner and admin only) assigned to
 * nobody on live work. Null when nothing can match.
 *
 * The id lists are small here (a handful of engagements and projects). They
 * travel in the query string, so this is not the shape for hundreds of them.
 */
function engagementScopeFilter(scope: AttentionScope, live: LiveWorkIds): string | null {
  const clauses: string[] = []

  if (scope.personId) {
    clauses.push(`assignee_person_id.eq.${scope.personId}`, `reporter_person_id.eq.${scope.personId}`)
  }

  if (scope.isAdmin) {
    const liveWork: string[] = []
    if (live.engagementIds.length > 0) liveWork.push(`engagement_id.in.(${live.engagementIds.join(',')})`)
    if (live.projectIds.length > 0) liveWork.push(`project_id.in.(${live.projectIds.join(',')})`)

    if (liveWork.length === 1) clauses.push(`and(assignee_person_id.is.null,${liveWork[0]})`)
    if (liveWork.length === 2) clauses.push(`and(assignee_person_id.is.null,or(${liveWork.join(',')}))`)
  }

  return clauses.length > 0 ? clauses.join(',') : null
}

const ENGAGEMENT_TASK_COLUMNS =
  'id, title, due_date, priority, position, assignee_person_id, project:projects(name), engagement:engagements(name, code)'

type EngagementTaskRow = {
  id: string
  title: string
  due_date: string | null
  priority: EngagementTaskPriority
  position: number | string | null
  assignee_person_id: string | null
  project: RelationValue<{ name: string }>
  engagement: RelationValue<{ name: string; code: string | null }>
}

function mapEngagementTask(row: EngagementTaskRow): AttentionTask {
  const project = firstRelation(row.project)
  const engagement = firstRelation(row.engagement)

  return {
    id: row.id,
    source: 'engagement',
    title: row.title,
    due_date: row.due_date,
    priority: row.priority,
    context: project?.name ?? engagement?.name ?? null,
    unassigned: !row.assignee_person_id,
    position: Number(row.position ?? 0),
  }
}

const MASTER_TASK_COLUMNS = 'id, title, due_date, priority, workstreams(label), projects(name)'

type MasterTaskRow = {
  id: string
  title: string
  due_date: string | null
  priority: TaskPriority | null
  workstreams: RelationValue<{ label: string }>
  projects: RelationValue<{ name: string }>
}

function mapMasterTask(row: MasterTaskRow): AttentionTask {
  const project = firstRelation(row.projects)
  const workstream = firstRelation(row.workstreams)

  return {
    id: row.id,
    source: 'master',
    title: row.title,
    due_date: row.due_date,
    priority: fromMasterPriority(row.priority),
    context: project?.name ?? workstream?.label ?? null,
    unassigned: false,
    position: 0,
  }
}

/** Open engagement tasks in scope. Callers add the date or priority filter. */
function openEngagementTasks(supabase: SupabaseClient, scopeFilter: string, columns: string, options?: CountOptions) {
  return supabase
    .from('engagement_tasks')
    .select(columns, options)
    .not('status', 'in', '(done,cancelled)')
    .or(scopeFilter)
}

/**
 * Open master tasks in scope: mine, plus the unowned ones for an owner or
 * admin. `status` is nullable on old rows, and a null status is open.
 */
function openMasterTasks(supabase: SupabaseClient, scope: AttentionScope, columns: string, options?: CountOptions) {
  const query = supabase
    .from('tasks')
    .select(columns, options)
    .is('completed_at', null)
    .or('status.is.null,status.not.in.(done,cancelled)')

  return scope.isAdmin
    ? query.or(`owner_user_id.eq.${scope.userId},owner_user_id.is.null`)
    : query.eq('owner_user_id', scope.userId)
}

type QueueSlice = { rows: AttentionTask[]; total: number; overdue: number; dueToday: number }

const EMPTY_SLICE: QueueSlice = { rows: [], total: 0, overdue: 0, dueToday: 0 }

async function loadEngagementQueue(
  supabase: SupabaseClient,
  scope: AttentionScope,
  scopeFilter: string
): Promise<QueueSlice> {
  // The priority column is an enum declared low to urgent, so descending puts
  // urgent first and the first rows here are the most pressing ones.
  const [rows, overdue, dueToday] = await Promise.all([
    openEngagementTasks(supabase, scopeFilter, ENGAGEMENT_TASK_COLUMNS, { count: 'exact' })
      .or(`due_date.lte.${scope.today},priority.eq.urgent`)
      .order('due_date', { ascending: true, nullsFirst: false })
      .order('priority', { ascending: false })
      .order('title', { ascending: true })
      .limit(QUEUE_VISIBLE),
    openEngagementTasks(supabase, scopeFilter, 'id', { count: 'exact', head: true }).lt('due_date', scope.today),
    openEngagementTasks(supabase, scopeFilter, 'id', { count: 'exact', head: true }).eq('due_date', scope.today),
  ])

  if (rows.error || overdue.error || dueToday.error) {
    throw new Error(rows.error?.message || overdue.error?.message || dueToday.error?.message || 'Failed to load tasks')
  }

  return {
    rows: ((rows.data ?? []) as unknown as EngagementTaskRow[]).map(mapEngagementTask),
    total: rows.count ?? 0,
    overdue: overdue.count ?? 0,
    dueToday: dueToday.count ?? 0,
  }
}

async function loadMasterQueue(supabase: SupabaseClient, scope: AttentionScope): Promise<QueueSlice> {
  const [rows, overdue, dueToday] = await Promise.all([
    openMasterTasks(supabase, scope, MASTER_TASK_COLUMNS, { count: 'exact' })
      .or(`due_date.lte.${scope.today},priority.in.(urgent,critical)`)
      .order('due_date', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .limit(MASTER_QUEUE_FETCH),
    openMasterTasks(supabase, scope, 'id', { count: 'exact', head: true }).lt('due_date', scope.today),
    openMasterTasks(supabase, scope, 'id', { count: 'exact', head: true }).eq('due_date', scope.today),
  ])

  if (rows.error || overdue.error || dueToday.error) {
    throw new Error(
      rows.error?.message || overdue.error?.message || dueToday.error?.message || 'Failed to load master tasks'
    )
  }

  return {
    rows: ((rows.data ?? []) as unknown as MasterTaskRow[]).map(mapMasterTask),
    total: rows.count ?? 0,
    overdue: overdue.count ?? 0,
    dueToday: dueToday.count ?? 0,
  }
}

/**
 * The "Action required" queue: every open task in scope that is overdue, due
 * today, or urgent, from both task tables. Returns the ten most pressing rows
 * and the true counts, which are fetched as counts and not by loading the rows.
 */
export async function getAttentionQueue(
  scope: AttentionScope,
  live: LiveWorkIds,
  client?: SupabaseClient
): Promise<AttentionQueue> {
  const supabase = await getSupabase(client)
  const scopeFilter = engagementScopeFilter(scope, live)

  const [engagement, master] = await Promise.all([
    scopeFilter ? loadEngagementQueue(supabase, scope, scopeFilter) : Promise.resolve(EMPTY_SLICE),
    loadMasterQueue(supabase, scope),
  ])

  const rows = [...engagement.rows, ...master.rows]
    .sort((left, right) => compareAttention(left, right, scope.today))
    .slice(0, QUEUE_VISIBLE)

  return {
    rows,
    total: engagement.total + master.total,
    overdue: engagement.overdue + master.overdue,
    dueToday: engagement.dueToday + master.dueToday,
  }
}

/**
 * Open tasks in the same scope that fall due from today to `to` inclusive, for
 * the "This week" list. Any priority.
 */
export async function getTasksDueBetween(
  scope: AttentionScope,
  live: LiveWorkIds,
  to: string,
  client?: SupabaseClient
): Promise<AttentionTask[]> {
  const supabase = await getSupabase(client)
  const scopeFilter = engagementScopeFilter(scope, live)

  const [engagement, master] = await Promise.all([
    scopeFilter
      ? openEngagementTasks(supabase, scopeFilter, ENGAGEMENT_TASK_COLUMNS)
          .gte('due_date', scope.today)
          .lte('due_date', to)
          .order('due_date', { ascending: true })
          .order('priority', { ascending: false })
          .limit(WEEK_FETCH)
      : Promise.resolve({ data: [], error: null }),
    openMasterTasks(supabase, scope, MASTER_TASK_COLUMNS)
      .gte('due_date', scope.today)
      .lte('due_date', to)
      .order('due_date', { ascending: true })
      .limit(WEEK_FETCH),
  ])

  if (engagement.error || master.error) {
    throw new Error(engagement.error?.message || master.error?.message || 'Failed to load the week ahead')
  }

  return [
    ...((engagement.data ?? []) as unknown as EngagementTaskRow[]).map(mapEngagementTask),
    ...((master.data ?? []) as unknown as MasterTaskRow[]).map(mapMasterTask),
  ].sort((left, right) => compareAttention(left, right, scope.today))
}

/* ---------------------------------------------------------------------------
   Project tasks (the dashboard's "Open tasks" block)
   --------------------------------------------------------------------------- */

export interface PressingProjectTask {
  id: string
  title: string
  status: EngagementTaskStatus
  priority: EngagementTaskPriority
  due_date: string | null
  project_id: string
  project_name: string
}

/**
 * Open tasks on projects that have not ended, most pressing first: overdue
 * (the most overdue at the top), then by due date, then undated. Capped in SQL,
 * with the full count alongside.
 */
export async function listPressingProjectTasks(
  limit: number,
  client?: SupabaseClient
): Promise<{ rows: PressingProjectTask[]; total: number }> {
  const supabase = await getSupabase(client)
  const { data, error, count } = await supabase
    .from('engagement_tasks')
    .select('id, title, status, priority, due_date, project_id, projects!inner(name, status)', { count: 'exact' })
    .not('status', 'in', '(done,cancelled)')
    .not('project_id', 'is', null)
    .not('projects.status', 'in', '(completed,cancelled)')
    .order('due_date', { ascending: true, nullsFirst: false })
    .order('priority', { ascending: false })
    .order('title', { ascending: true })
    .limit(limit)

  if (error) throw new Error(error.message || 'Failed to load project tasks')

  type Row = {
    id: string
    title: string
    status: EngagementTaskStatus
    priority: EngagementTaskPriority
    due_date: string | null
    project_id: string
    projects: RelationValue<{ name: string; status: string }>
  }

  return {
    rows: ((data ?? []) as unknown as Row[]).map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status,
      priority: row.priority,
      due_date: row.due_date,
      project_id: row.project_id,
      project_name: firstRelation(row.projects)?.name ?? 'Project',
    })),
    total: count ?? 0,
  }
}

/* ---------------------------------------------------------------------------
   One master task, with what its editor needs
   --------------------------------------------------------------------------- */

type MasterTaskFullRow = Task & {
  workstreams: RelationValue<Pick<Workstream, 'slug' | 'label' | 'colour'>>
  projects: RelationValue<{ name: string; title?: string | null }>
  project_phases: RelationValue<{ name: string }>
}

export interface MasterTaskForEdit {
  task: TaskWithWorkstream
  /** The linked account and contact, so the editor can name them. */
  account: Account | null
  contact: Contact | null
}

/** A master task in the shape `TaskSlideOver` edits, plus its linked account and contact. */
export async function getMasterTaskForEdit(id: string, client?: SupabaseClient): Promise<MasterTaskForEdit | null> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('tasks')
    .select('*, workstreams(slug, label, colour), projects(name, title), project_phases(name)')
    .eq('id', id)
    .maybeSingle()

  if (error) throw new Error(error.message || 'Failed to load task')
  if (!data) return null

  const { workstreams, projects, project_phases: phases, ...row } = data as unknown as MasterTaskFullRow
  const workstream = firstRelation(workstreams)
  const project = firstRelation(projects)
  const phase = firstRelation(phases)

  const task: TaskWithWorkstream = {
    ...row,
    phase_id: row.phase_id ?? null,
    parent_task_id: row.parent_task_id ?? null,
    owner_user_id: row.owner_user_id ?? null,
    status: row.status ?? (row.completed_at ? 'done' : 'todo'),
    owner: row.owner ?? null,
    start_date: row.start_date ?? null,
    due_time: row.due_time ?? null,
    estimated_hours: row.estimated_hours ?? null,
    actual_hours: row.actual_hours ?? null,
    tags: row.tags ?? [],
    order_index: row.order_index ?? row.sort_order,
    custom_fields: row.custom_fields ?? {},
    workstream_slug: workstream?.slug ?? null,
    workstream_label: workstream?.label ?? null,
    workstream_colour: workstream?.colour ?? null,
    project_name: project?.name ?? null,
    project_title: project?.title ?? project?.name ?? null,
    phase_name: phase?.name ?? null,
  }

  const [account, contact] = await Promise.all([
    task.account_id
      ? supabase.from('accounts').select('*').eq('id', task.account_id).maybeSingle()
      : Promise.resolve({ data: null }),
    task.contact_id
      ? supabase.from('contacts').select('*').eq('id', task.contact_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  return {
    task,
    account: (account.data as Account | null) ?? null,
    contact: (contact.data as Contact | null) ?? null,
  }
}

/* ---------------------------------------------------------------------------
   Invoices and quotes
   --------------------------------------------------------------------------- */

/** One figure per currency. Amounts in different currencies are never added together. */
export interface MoneyTotal {
  currency: string
  amount: number
  count: number
}

export interface OverdueInvoice {
  id: string
  invoice_number: string
  client: string | null
  currency: string
  /** What is still owed: the invoice total less the payments ledger. */
  balance: number
  due_date: string
}

export interface InvoiceAttention {
  /** Every invoice that is sent, part paid or overdue and still has a balance. */
  outstanding: MoneyTotal[]
  outstandingCount: number
  /** The outstanding ones whose due date has passed. */
  overdue: MoneyTotal[]
  overdueCount: number
  /** Most overdue first. */
  overdueInvoices: OverdueInvoice[]
}

type OpenInvoiceRow = {
  id: string
  invoice_number: string
  due_date: string | null
  currency: string | null
  line_items: LineItem[] | null
  vat_rate: number | string | null
  bill_to_name: string | null
  invoice_payments: Array<{ amount: number | string }> | null
}

function addToTotals(totals: Map<string, MoneyTotal>, currency: string, amount: number) {
  const current = totals.get(currency) ?? { currency, amount: 0, count: 0 }
  totals.set(currency, {
    currency,
    amount: roundMoney(current.amount + amount),
    count: current.count + 1,
  })
}

function sortTotals(totals: Map<string, MoneyTotal>): MoneyTotal[] {
  // Sterling first (the home currency), then the rest by code.
  return [...totals.values()].sort((left, right) => {
    if (left.currency === 'GBP') return -1
    if (right.currency === 'GBP') return 1
    return left.currency.localeCompare(right.currency)
  })
}

/**
 * Outstanding and overdue invoices from the ledger, not from the stored status.
 * A part-paid invoice past its due date keeps the status `part_paid`, so
 * "overdue" here means: due before today and a balance above zero.
 */
export async function getInvoiceAttention(today: string, client?: SupabaseClient): Promise<InvoiceAttention> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('invoices')
    .select('id, invoice_number, due_date, currency, line_items, vat_rate, bill_to_name, invoice_payments(amount)')
    .in('status', ['sent', 'part_paid', 'overdue'])
    .is('deleted_at', null)

  if (error) throw new Error(error.message || 'Failed to load invoices')

  const outstanding = new Map<string, MoneyTotal>()
  const overdue = new Map<string, MoneyTotal>()
  const overdueInvoices: OverdueInvoice[] = []

  for (const invoice of (data ?? []) as unknown as OpenInvoiceRow[]) {
    const paid = (invoice.invoice_payments ?? []).reduce((sum, payment) => sum + Number(payment.amount), 0)
    const total = calculateTotals(invoice.line_items ?? [], Number(invoice.vat_rate ?? 0)).total
    const balance = roundMoney(total - paid)
    if (balance <= 0) continue

    const currency = invoice.currency ?? 'GBP'
    addToTotals(outstanding, currency, balance)

    if (invoice.due_date && invoice.due_date < today) {
      addToTotals(overdue, currency, balance)
      overdueInvoices.push({
        id: invoice.id,
        invoice_number: invoice.invoice_number,
        client: invoice.bill_to_name,
        currency,
        balance,
        due_date: invoice.due_date,
      })
    }
  }

  overdueInvoices.sort((left, right) => left.due_date.localeCompare(right.due_date))

  const outstandingTotals = sortTotals(outstanding)
  const overdueTotals = sortTotals(overdue)

  return {
    outstanding: outstandingTotals,
    outstandingCount: outstandingTotals.reduce((sum, total) => sum + total.count, 0),
    overdue: overdueTotals,
    overdueCount: overdueInvoices.length,
    overdueInvoices,
  }
}

export interface AwaitingQuote {
  id: string
  quote_number: string | null
  title: string
  account_name: string | null
  sent_at: string | null
}

const AWAITING_QUOTES_VISIBLE = 5

/** Quotes that have been sent and not yet answered, longest waiting first. */
export async function getQuotesAwaitingReply(
  client?: SupabaseClient
): Promise<{ rows: AwaitingQuote[]; total: number }> {
  const supabase = await getSupabase(client)
  const { data, error, count } = await supabase
    .from('quotes')
    .select('id, quote_number, title, sent_at, accounts(name)', { count: 'exact' })
    .eq('status', 'sent')
    .order('sent_at', { ascending: true, nullsFirst: false })
    .limit(AWAITING_QUOTES_VISIBLE)

  if (error) throw new Error(error.message || 'Failed to load sent quotes')

  type Row = {
    id: string
    quote_number: string | null
    title: string
    sent_at: string | null
    accounts: RelationValue<{ name: string }>
  }

  return {
    rows: ((data ?? []) as unknown as Row[]).map((row) => ({
      id: row.id,
      quote_number: row.quote_number,
      title: row.title,
      account_name: firstRelation(row.accounts)?.name ?? null,
      sent_at: row.sent_at,
    })),
    total: count ?? 0,
  }
}
