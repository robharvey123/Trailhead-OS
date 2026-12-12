// Pure rules for the Build page (/build). No network, no env reads except
// where an env object is passed in, so every rule here is unit tested.

/** What every stack fetcher returns: data, switched off (no token), or failed. */
export type StackResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'off'; message: string }
  | { status: 'error'; message: string }

export const ok = <T,>(data: T): StackResult<T> => ({ status: 'ok', data })
export const off = <T,>(message: string): StackResult<T> => ({ status: 'off', message })
export const failed = <T,>(message: string): StackResult<T> => ({ status: 'error', message })

/** Turn a non-2xx from a provider API into one plain sentence. */
export function httpProblem(service: string, status: number, tokenName: string): string {
  if (status === 401) return `${service} rejected ${tokenName}. It may have expired or been revoked.`
  if (status === 403) return `${tokenName} does not have permission for this. Add the read scopes listed in docs/BUILD.md.`
  if (status === 404) return `${service} could not find the project. Check the project id settings.`
  if (status === 429) return `${service} is rate limiting. Try again in a minute.`
  return `${service} returned HTTP ${status}.`
}

// ---------------------------------------------------------------------------
// Vercel deployments
// ---------------------------------------------------------------------------

export interface VercelDeploymentRaw {
  uid?: string
  id?: string
  url?: string | null
  state?: string
  readyState?: string
  target?: string | null
  created?: number
  createdAt?: number
  creator?: { username?: string } | null
  meta?: { githubCommitSha?: string; githubCommitRef?: string; githubCommitMessage?: string } | null
  isRollbackCandidate?: boolean | null
  inspectorUrl?: string | null
}

export type DeployState = 'READY' | 'BUILDING' | 'ERROR' | 'QUEUED' | 'CANCELED' | 'INITIALIZING' | 'BLOCKED' | 'UNKNOWN'

export interface Deployment {
  id: string
  url: string | null
  state: DeployState
  production: boolean
  createdAt: string
  sha: string | null
  branch: string | null
  message: string
  creator: string | null
  inspectorUrl: string | null
  rollbackCandidate: boolean
}

const STATES: DeployState[] = ['READY', 'BUILDING', 'ERROR', 'QUEUED', 'CANCELED', 'INITIALIZING', 'BLOCKED']

export function toDeployment(raw: VercelDeploymentRaw): Deployment | null {
  const id = raw.uid ?? raw.id
  if (!id) return null
  const rawState = (raw.state ?? raw.readyState ?? '').toUpperCase() as DeployState
  const created = raw.created ?? raw.createdAt ?? 0
  return {
    id,
    url: raw.url ? `https://${raw.url.replace(/^https?:\/\//, '')}` : null,
    state: STATES.includes(rawState) ? rawState : 'UNKNOWN',
    production: raw.target === 'production',
    createdAt: new Date(created).toISOString(),
    sha: raw.meta?.githubCommitSha ?? null,
    branch: raw.meta?.githubCommitRef ?? null,
    // First line only: the rest is the PR body.
    message: (raw.meta?.githubCommitMessage ?? '').split('\n')[0].trim() || 'Manual deploy',
    creator: raw.creator?.username ?? null,
    inspectorUrl: raw.inspectorUrl ?? null,
    rollbackCandidate: raw.isRollbackCandidate !== false,
  }
}

export interface DeploymentView extends Deployment {
  live: boolean
  /** Buttons to offer on this row. */
  actions: ('redeploy' | 'rollback' | 'promote')[]
}

export interface ProductionPicture {
  rows: DeploymentView[]
  live: Deployment | null
  /** Newest production deployment that finished building. */
  newestReady: Deployment | null
  /**
   * True when production points at an older build than the newest ready one:
   * after a rollback Vercel stops promoting new pushes until something is
   * promoted again, so the page shows a banner with Promote latest.
   */
  rolledBack: boolean
}

/**
 * Work out what is live and which controls each row gets. `liveId` is the
 * project's production target (GET /v9/projects/{id} targets.production.id).
 */
export function productionPicture(deployments: Deployment[], liveId: string | null): ProductionPicture {
  const sorted = [...deployments].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const live = sorted.find((d) => d.id === liveId) ?? null
  const newestReady = sorted.find((d) => d.production && d.state === 'READY') ?? null
  const rolledBack = !!live && !!newestReady && live.id !== newestReady.id && newestReady.createdAt > live.createdAt
  const rows = sorted.map((d): DeploymentView => {
    const isLive = d.id === liveId
    const actions: DeploymentView['actions'] = []
    if (isLive) actions.push('redeploy')
    else if (d.state === 'READY' && d.production) {
      // Older than live: roll back to it. Newer than live: promote it.
      if (live && d.createdAt < live.createdAt) {
        if (d.rollbackCandidate) actions.push('rollback')
      } else actions.push('promote')
    }
    return { ...d, live: isLive, actions }
  })
  return { rows, live, newestReady, rolledBack }
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

export type CheckRollup = 'passing' | 'failing' | 'pending' | 'none'

export interface CheckRunRaw {
  status?: string | null
  conclusion?: string | null
}

const FAILING = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale'])

/** One verdict for a commit's checks: any failure wins, then any still running. */
export function checkRollup(runs: CheckRunRaw[]): CheckRollup {
  if (runs.length === 0) return 'none'
  if (runs.some((r) => r.conclusion && FAILING.has(r.conclusion))) return 'failing'
  if (runs.some((r) => r.status !== 'completed')) return 'pending'
  return 'passing'
}

/**
 * GitHub Actions on this repo was locked over billing (Dec 2026). A run that
 * fails in seconds with no jobs is how that shows up, so say so plainly.
 */
export function looksBillingLocked(runs: { conclusion?: string | null; run_started_at?: string | null; updated_at?: string | null }[]): boolean {
  const recent = runs.slice(0, 3)
  if (recent.length === 0) return false
  return recent.every((r) => {
    if (r.conclusion !== 'failure' && r.conclusion !== 'startup_failure') return false
    if (r.conclusion === 'startup_failure') return true
    if (!r.run_started_at || !r.updated_at) return false
    return new Date(r.updated_at).getTime() - new Date(r.run_started_at).getTime() < 15_000
  })
}

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------

export interface SupabaseLint {
  name?: string
  title?: string
  level?: string
  categories?: string[]
  detail?: string
  description?: string
  remediation?: string
}

export interface AdvisorSummary {
  errors: number
  warnings: number
  info: number
  /** Errors first, then warnings, at most `limit`. */
  top: { level: 'ERROR' | 'WARN'; title: string; detail: string; remediation: string | null; kind: 'security' | 'performance' }[]
}

export function summariseAdvisors(security: SupabaseLint[], performance: SupabaseLint[], limit = 8): AdvisorSummary {
  const all = [
    ...security.map((l) => ({ l, kind: 'security' as const })),
    ...performance.map((l) => ({ l, kind: 'performance' as const })),
  ]
  const level = (l: SupabaseLint) => (l.level ?? '').toUpperCase()
  const rank = (l: SupabaseLint) => (level(l) === 'ERROR' ? 0 : level(l) === 'WARN' ? 1 : 2)
  const top = all
    .filter(({ l }) => rank(l) < 2)
    .sort((a, b) => rank(a.l) - rank(b.l) || (a.kind === 'security' ? -1 : 1) - (b.kind === 'security' ? -1 : 1))
    .slice(0, limit)
    .map(({ l, kind }) => ({
      level: (rank(l) === 0 ? 'ERROR' : 'WARN') as 'ERROR' | 'WARN',
      title: l.title ?? l.name ?? 'Advisor finding',
      detail: (l.detail ?? l.description ?? '').slice(0, 300),
      remediation: l.remediation ?? null,
      kind,
    }))
  return {
    errors: all.filter(({ l }) => level(l) === 'ERROR').length,
    warnings: all.filter(({ l }) => level(l) === 'WARN').length,
    info: all.filter(({ l }) => rank(l) === 2).length,
    top,
  }
}

export interface ServiceHealthRaw {
  name?: string
  healthy?: boolean
  status?: string
  error?: string
}

export function serviceHealth(raw: ServiceHealthRaw[]): { name: string; healthy: boolean; status: string }[] {
  return raw.map((s) => ({
    name: s.name ?? 'unknown',
    healthy: s.healthy === true || s.status === 'ACTIVE_HEALTHY',
    status: s.error ? s.error.slice(0, 120) : (s.status ?? (s.healthy ? 'Healthy' : 'Unhealthy')),
  }))
}

// ---------------------------------------------------------------------------
// Running costs
// ---------------------------------------------------------------------------

export type Currency = 'GBP' | 'USD' | 'EUR'

export interface StackService {
  id: string
  name: string
  category: string
  plan: string | null
  monthly_cost: number | null
  currency: Currency
  billing_url: string | null
  renews_on: string | null
  notes: string | null
  sort_order: number
}

/** Rough conversion for the headline total only; each row keeps its own currency. */
export const DEFAULT_FX_TO_GBP: Record<Currency, number> = { GBP: 1, USD: 0.79, EUR: 0.86 }

export function fxRates(env: Record<string, string | undefined>): Record<Currency, number> {
  const num = (v: string | undefined, d: number) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? n : d
  }
  return { GBP: 1, USD: num(env.BUILD_USD_TO_GBP, DEFAULT_FX_TO_GBP.USD), EUR: num(env.BUILD_EUR_TO_GBP, DEFAULT_FX_TO_GBP.EUR) }
}

export interface CostTotals {
  byCurrency: Partial<Record<Currency, number>>
  gbpMonthly: number
  gbpYearly: number
  priced: number
  unpriced: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

export function costTotals(services: Pick<StackService, 'monthly_cost' | 'currency'>[], fx: Record<Currency, number>): CostTotals {
  const byCurrency: Partial<Record<Currency, number>> = {}
  let gbp = 0
  let priced = 0
  for (const s of services) {
    if (s.monthly_cost === null || s.monthly_cost === undefined) continue
    const cost = Number(s.monthly_cost)
    if (!Number.isFinite(cost)) continue
    priced += 1
    byCurrency[s.currency] = round2((byCurrency[s.currency] ?? 0) + cost)
    gbp += cost * (fx[s.currency] ?? 1)
  }
  return { byCurrency, gbpMonthly: round2(gbp), gbpYearly: round2(gbp * 12), priced, unpriced: services.length - priced }
}

/** Validate a cost register row from a form. Returns an error sentence or the clean row. */
export function parseServiceForm(input: Record<string, string | null | undefined>):
  | { error: string }
  | { row: Omit<StackService, 'id' | 'sort_order'> } {
  const name = (input.name ?? '').trim()
  if (!name) return { error: 'Give the service a name.' }
  const costText = (input.monthly_cost ?? '').trim().replace(/[£$€,]/g, '')
  const cost = costText === '' ? null : Number(costText)
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) return { error: 'Monthly cost must be a number, or blank if unknown.' }
  const currency = (input.currency ?? 'GBP').toUpperCase()
  if (!['GBP', 'USD', 'EUR'].includes(currency)) return { error: 'Currency must be GBP, USD or EUR.' }
  const url = (input.billing_url ?? '').trim()
  if (url && !/^https:\/\//i.test(url)) return { error: 'Billing link must start with https://' }
  const renews = (input.renews_on ?? '').trim()
  if (renews && !/^\d{4}-\d{2}-\d{2}$/.test(renews)) return { error: 'Renewal date must be a date.' }
  return {
    row: {
      name: name.slice(0, 80),
      category: ((input.category ?? '').trim() || 'Other').slice(0, 40),
      plan: (input.plan ?? '').trim().slice(0, 60) || null,
      monthly_cost: cost === null ? null : round2(cost),
      currency: currency as Currency,
      billing_url: url || null,
      renews_on: renews || null,
      notes: (input.notes ?? '').trim().slice(0, 500) || null,
    },
  }
}

// ---------------------------------------------------------------------------
// Config checklist: which env vars are set. Values are never read out.
// ---------------------------------------------------------------------------

export interface EnvItem {
  name: string
  purpose: string
  required: boolean
}

export const ENV_GROUPS: { group: string; items: EnvItem[] }[] = [
  {
    group: 'Core',
    items: [
      { name: 'NEXT_PUBLIC_SUPABASE_URL', purpose: 'Database address', required: true },
      { name: 'SUPABASE_SERVICE_ROLE_KEY', purpose: 'Server-side database access', required: true },
      { name: 'CRON_SECRET', purpose: 'Lets Vercel call the scheduled jobs', required: true },
      { name: 'APP_ENCRYPTION_KEY', purpose: 'Encrypts stored tokens', required: true },
      { name: 'NEXT_PUBLIC_APP_URL', purpose: 'Links in emails and Run now', required: false },
    ],
  },
  {
    group: 'Build page',
    items: [
      { name: 'VERCEL_API_TOKEN', purpose: 'Deploys, redeploy, rollback', required: false },
      { name: 'SUPABASE_ACCESS_TOKEN', purpose: 'Backups, service health, advisors', required: false },
      { name: 'GITHUB_TOKEN', purpose: 'Open PRs and CI runs', required: false },
    ],
  },
  {
    group: 'Email and alerts',
    items: [
      { name: 'RESEND_API_KEY', purpose: 'Sends every email', required: true },
      { name: 'NOTIFICATION_EMAIL', purpose: 'Where alerts and enquiries go', required: true },
      { name: 'ALERT_EMAIL', purpose: 'Separate inbox for error alerts', required: false },
      { name: 'OFFSITE_EXPORT_EMAIL', purpose: 'Weekly off-site data export', required: false },
    ],
  },
  {
    group: 'Integrations',
    items: [
      { name: 'ANTHROPIC_API_KEY', purpose: 'Claude features (briefs, receipts, leads)', required: false },
      { name: 'GOOGLE_CLIENT_ID', purpose: 'Gmail, Calendar, Meet sign-in', required: false },
      { name: 'GOOGLE_CLIENT_SECRET', purpose: 'Gmail, Calendar, Meet sign-in', required: false },
      { name: 'COWORK_API_KEY', purpose: 'Cowork API and MCP connector', required: false },
      { name: 'DAILY_API_KEY', purpose: 'Video calls', required: false },
      { name: 'PDL_API_KEY', purpose: 'Lead enrichment', required: false },
      { name: 'GOOGLE_DRIVE_SERVICE_ACCOUNT', purpose: 'Engagement and project folders', required: false },
      { name: 'REVOLUT_API_KEY', purpose: 'Business bank feed', required: false },
      { name: 'GOCARDLESS_ACCESS_TOKEN', purpose: 'Retainer Direct Debits', required: false },
      { name: 'GRANOLA_API_KEY', purpose: 'Meeting notes sync', required: false },
      { name: 'STRIPE_SECRET_KEY', purpose: 'Card payments on invoices', required: false },
    ],
  },
]

export function envChecklist(env: Record<string, string | undefined>): { group: string; items: (EnvItem & { set: boolean })[] }[] {
  return ENV_GROUPS.map((g) => ({ group: g.group, items: g.items.map((i) => ({ ...i, set: !!env[i.name]?.trim() })) }))
}

// ---------------------------------------------------------------------------
// Crons
// ---------------------------------------------------------------------------

/** Job names come from vercel.json paths; only those may be paused or run. */
export function isKnownJob(job: string, crons: { path: string }[]): boolean {
  return /^[a-z0-9-]+$/.test(job) && crons.some((c) => c.path === `/api/cron/${job}`)
}

const SYMBOL: Record<Currency, string> = { GBP: '£', USD: '$', EUR: '€' }
export const formatMoney = (n: number, c: Currency) =>
  `${SYMBOL[c]}${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
