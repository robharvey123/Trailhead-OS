import { CHIEF_OF_STAFF_SLUG, briefFromMetadata, type AgentBrief } from '@/lib/agents/brief'
import { getAgent, listActions, listAgents, listRuns, type Db } from '@/lib/agents/service'
import type { AgentAction, AgentRun, AgentWithOverview } from '@/lib/agents/types'
import { londonDate, londonMidnightUtc } from '@/lib/agents/week'
import { getSalesDashboard } from '@/lib/sales/queue'
import { calculateTotals, type LineItem } from '@/lib/types'

/**
 * Data for /agents/command. Every section loads on its own: one that fails
 * comes back null, and the page says so rather than showing a zero.
 */

/** Invoices under this are tests, and are left out of the total. */
const TEST_INVOICE_GBP = 5

export type OverdueInvoice = { id: string; number: string; name: string; gbp: number; dueDate: string | null; daysLate: number }
export type OverdueGroup = { name: string; tasks: Array<{ id: string; title: string; high: boolean }> }
export type TrailEvent = { id: string; title: string; start_at: string }
export type TeamMember = { agent: AgentWithOverview; lastRun: AgentRun | null }

export type CommandCentre = {
  brief: { content: AgentBrief; writtenAt: string; runId: string } | null
  events: TrailEvent[] | null
  invoices: OverdueInvoice[] | null
  tasks: { count: number; groups: OverdueGroup[] } | null
  calls: { onList: number; clear: number; dials: number; demos: number; credits: number | null } | null
  approvals: AgentAction[] | null
  team: TeamMember[] | null
}

type Named = { name: string | null }
const one = <T>(value: T | T[] | null): T | null => (Array.isArray(value) ? (value[0] ?? null) : value)

export type InvoiceRow = {
  id: string
  invoice_number: string
  due_date: string | null
  line_items: LineItem[] | null
  vat_rate: number | string | null
  currency: string | null
  fx_rate_to_gbp: number | string | null
  account: Named | Named[] | null
}

/** Overdue invoices in pounds, biggest first. A foreign invoice with no saved rate is left out rather than read as pounds. */
export function toOverdueInvoices(rows: InvoiceRow[], today: string): OverdueInvoice[] {
  return rows
    .flatMap((row) => {
      const rate = row.fx_rate_to_gbp === null ? null : Number(row.fx_rate_to_gbp)
      if ((row.currency ?? 'GBP') !== 'GBP' && !rate) return []
      const gbp = Math.round(calculateTotals(row.line_items ?? [], Number(row.vat_rate ?? 0)).total * (rate || 1) * 100) / 100
      if (gbp < TEST_INVOICE_GBP) return []
      const late = row.due_date ? Math.round((Date.parse(today) - Date.parse(row.due_date)) / 86_400_000) : 0
      return [{ id: row.id, number: row.invoice_number, name: one(row.account)?.name ?? 'No account', gbp, dueDate: row.due_date, daysLate: Math.max(0, late) }]
    })
    .sort((a, b) => b.gbp - a.gbp)
}

export type TaskRow = { id: string; title: string; priority: string | null; project: Named | Named[] | null; engagement: Named | Named[] | null }

/** Overdue tasks grouped by project, biggest group first, high and urgent ones leading. */
export function groupOverdue(rows: TaskRow[]): OverdueGroup[] {
  const groups = new Map<string, OverdueGroup>()
  for (const row of rows) {
    const name = one(row.project)?.name ?? one(row.engagement)?.name ?? 'No project'
    const group = groups.get(name) ?? { name, tasks: [] }
    group.tasks.push({ id: row.id, title: row.title, high: row.priority === 'high' || row.priority === 'urgent' })
    groups.set(name, group)
  }
  for (const group of groups.values()) group.tasks.sort((a, b) => Number(b.high) - Number(a.high))
  return [...groups.values()].sort((a, b) => b.tasks.length - a.tasks.length)
}

async function loadBrief(db: Db): Promise<CommandCentre['brief']> {
  const chief = await getAgent(db, CHIEF_OF_STAFF_SLUG)
  const { runs } = await listRuns(db, { agentId: chief.id, limit: 20 })
  for (const run of runs) {
    const content = briefFromMetadata(run.metadata)
    if (content) return { content, writtenAt: run.finished_at ?? run.started_at, runId: run.id }
  }
  return null
}

async function loadEvents(db: Db, today: string): Promise<TrailEvent[]> {
  const start = londonMidnightUtc(today)
  const next = new Date(`${today}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  const { data, error } = await db
    .from('calendar_events')
    .select('id, title, start_at')
    .eq('all_day', false)
    .gte('start_at', start)
    .lt('start_at', londonMidnightUtc(next.toISOString().slice(0, 10)))
    .order('start_at')
    .limit(12)
  if (error) throw error
  return (data ?? []) as TrailEvent[]
}

async function loadInvoices(db: Db, today: string): Promise<OverdueInvoice[]> {
  const { data, error } = await db
    .from('invoices')
    .select('id, invoice_number, due_date, line_items, vat_rate, currency, fx_rate_to_gbp, account:accounts(name)')
    .eq('status', 'overdue')
    .is('deleted_at', null)
  if (error) throw error
  return toOverdueInvoices((data ?? []) as unknown as InvoiceRow[], today)
}

async function loadTasks(db: Db, today: string): Promise<NonNullable<CommandCentre['tasks']>> {
  const { data, error, count } = await db
    .from('engagement_tasks')
    .select('id, title, priority, project:projects(name), engagement:engagements(name)', { count: 'exact' })
    .is('completed_at', null)
    .not('status', 'in', '(done,cancelled)')
    .lt('due_date', today)
    .limit(200)
  if (error) throw error
  const rows = (data ?? []) as unknown as TaskRow[]
  return { count: count ?? rows.length, groups: groupOverdue(rows) }
}

async function loadCalls(db: Db): Promise<NonNullable<CommandCentre['calls']>> {
  const { listHealth, thisWeek } = await getSalesDashboard(db)
  return {
    onList: listHealth.newRemaining,
    clear: listHealth.ctpsClear,
    dials: thisWeek.dials,
    demos: thisWeek.demosBooked,
    credits: listHealth.datasoapTpsCredits,
  }
}

async function loadTeam(db: Db): Promise<TeamMember[]> {
  const agents = (await listAgents(db)).filter((agent) => agent.status !== 'retired')
  return Promise.all(
    agents.map(async (agent) => ({
      agent,
      lastRun: agent.last_run_at ? ((await listRuns(db, { agentId: agent.id, limit: 1 })).runs[0] ?? null) : null,
    }))
  )
}

export async function loadCommandCentre(db: Db): Promise<CommandCentre> {
  const today = londonDate()
  const soft = <T>(promise: Promise<T>): Promise<T | null> => promise.catch(() => null)
  const [brief, events, invoices, tasks, calls, approvals, team] = await Promise.all([
    soft(loadBrief(db)),
    soft(loadEvents(db, today)),
    soft(loadInvoices(db, today)),
    soft(loadTasks(db, today)),
    soft(loadCalls(db)),
    soft(listActions(db, { status: 'pending', oldestFirst: true, limit: 50 })),
    soft(loadTeam(db)),
  ])
  return { brief, events, invoices, tasks, calls, approvals, team }
}
