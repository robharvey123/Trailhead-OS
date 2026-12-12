import { supabaseProjectRef } from '@/lib/monitoring/health'
import {
  checkRollup,
  failed,
  httpProblem,
  looksBillingLocked,
  off,
  ok,
  productionPicture,
  serviceHealth,
  summariseAdvisors,
  toDeployment,
  type AdvisorSummary,
  type CheckRollup,
  type CheckRunRaw,
  type ProductionPicture,
  type ServiceHealthRaw,
  type StackResult,
  type SupabaseLint,
  type VercelDeploymentRaw,
} from './core'

// Server-side readers for the Build page. Each returns a StackResult so one
// provider being down or unconfigured never breaks the page. Tokens stay on
// the server and are never sent to the browser.

const TIMEOUT_MS = 8000

// The Trailhead OS project on Vercel. Env vars override, for a move or a fork.
export const vercelProjectId = () => process.env.VERCEL_PROJECT_ID_OVERRIDE || 'prj_y5Cej4PHgsLZgC2clHT4Mfyzt9Xc'
export const vercelTeamId = () => process.env.VERCEL_TEAM_ID || 'team_F1BDUssZjHGqVUXzZqfZ1rcx'
export const githubRepo = () => process.env.GITHUB_REPO || 'robharvey123/Trailhead-OS'

type Json = Record<string, unknown>

async function getJson(url: string, token: string, init?: RequestInit): Promise<{ status: number; body: Json | Json[] | null }> {
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  let body: Json | Json[] | null = null
  try {
    body = (await res.json()) as Json | Json[]
  } catch {}
  return { status: res.status, body }
}

const errText = (err: unknown) => (err instanceof Error ? (err.name === 'TimeoutError' ? 'timed out' : err.message) : String(err))

// ---------------------------------------------------------------------------
// Vercel
// ---------------------------------------------------------------------------

export function vercelUrl(path: string): string {
  const sep = path.includes('?') ? '&' : '?'
  return `https://api.vercel.com${path}${sep}teamId=${encodeURIComponent(vercelTeamId())}`
}

export async function readVercel(): Promise<StackResult<ProductionPicture & { previews: number }>> {
  const token = process.env.VERCEL_API_TOKEN
  if (!token) return off('Add VERCEL_API_TOKEN in Vercel to see deploys and use redeploy and rollback.')
  try {
    const project = vercelProjectId()
    const [proj, deps] = await Promise.all([
      getJson(vercelUrl(`/v9/projects/${project}`), token),
      getJson(vercelUrl(`/v6/deployments?projectId=${project}&limit=20`), token),
    ])
    if (proj.status !== 200) return failed(httpProblem('Vercel', proj.status, 'VERCEL_API_TOKEN'))
    if (deps.status !== 200) return failed(httpProblem('Vercel', deps.status, 'VERCEL_API_TOKEN'))
    const targets = (proj.body as Json).targets as { production?: { id?: string } } | undefined
    const liveId = targets?.production?.id ?? null
    const list = (((deps.body as Json).deployments ?? []) as VercelDeploymentRaw[]).map(toDeployment).filter((d) => d !== null)
    const production = list.filter((d) => d.production)
    const picture = productionPicture(production, liveId)
    return ok({ ...picture, rows: picture.rows.slice(0, 10), previews: list.length - production.length })
  } catch (err) {
    return failed(`Could not reach Vercel: ${errText(err)}`)
  }
}

/** POST to Vercel for a control. Returns an error sentence, or null on success. */
export async function vercelPost(path: string, body?: Json): Promise<string | null> {
  const token = process.env.VERCEL_API_TOKEN
  if (!token) return 'VERCEL_API_TOKEN is not set.'
  try {
    const res = await getJson(vercelUrl(path), token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (res.status >= 200 && res.status < 300) return null
    const apiMessage = ((res.body as Json | null)?.error as { message?: string } | undefined)?.message
    return apiMessage ? `Vercel: ${apiMessage}` : httpProblem('Vercel', res.status, 'VERCEL_API_TOKEN')
  } catch (err) {
    return `Could not reach Vercel: ${errText(err)}`
  }
}

// ---------------------------------------------------------------------------
// Supabase
// ---------------------------------------------------------------------------

export interface SupabaseStack {
  projectStatus: string | null
  services: { name: string; healthy: boolean; status: string }[] | null
  advisors: AdvisorSummary | null
  notes: string[]
}

export async function readSupabase(): Promise<StackResult<SupabaseStack>> {
  const token = process.env.SUPABASE_ACCESS_TOKEN
  const ref = supabaseProjectRef()
  if (!token || !ref) return off('Add SUPABASE_ACCESS_TOKEN in Vercel to see service health and advisors.')
  const base = `https://api.supabase.com/v1/projects/${ref}`
  try {
    const [project, health, security, performance] = await Promise.all([
      getJson(base, token),
      getJson(`${base}/health?services=db&services=auth&services=rest&services=storage&services=realtime`, token),
      getJson(`${base}/advisors/security`, token),
      getJson(`${base}/advisors/performance`, token),
    ])
    const notes: string[] = []
    if (project.status === 401) return failed(httpProblem('Supabase', 401, 'SUPABASE_ACCESS_TOKEN'))
    if (project.status !== 200) notes.push(`Project status: ${httpProblem('Supabase', project.status, 'SUPABASE_ACCESS_TOKEN')}`)
    if (health.status !== 200) notes.push(`Service health: ${httpProblem('Supabase', health.status, 'SUPABASE_ACCESS_TOKEN')}`)
    const advisorsOk = security.status === 200 && performance.status === 200
    if (!advisorsOk) notes.push(`Advisors: ${httpProblem('Supabase', security.status !== 200 ? security.status : performance.status, 'SUPABASE_ACCESS_TOKEN')}`)
    const lints = (r: { body: Json | Json[] | null }) => (((r.body as Json | null)?.lints ?? []) as SupabaseLint[])
    return ok({
      projectStatus: project.status === 200 ? String((project.body as Json).status ?? '') || null : null,
      services: health.status === 200 && Array.isArray(health.body) ? serviceHealth(health.body as ServiceHealthRaw[]) : null,
      advisors: advisorsOk ? summariseAdvisors(lints(security), lints(performance)) : null,
      notes,
    })
  } catch (err) {
    return failed(`Could not reach Supabase: ${errText(err)}`)
  }
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

export interface PullRow {
  number: number
  title: string
  url: string
  branch: string
  draft: boolean
  author: string | null
  updatedAt: string
  checks: CheckRollup
}

export interface WorkflowRow {
  name: string
  branch: string | null
  status: string
  conclusion: string | null
  url: string
  createdAt: string
}

export interface GithubStack {
  repo: string
  pulls: PullRow[]
  runs: WorkflowRow[]
  actionsLocked: boolean
}

const GH_HEADERS = { 'X-GitHub-Api-Version': '2022-11-28', Accept: 'application/vnd.github+json' }

export async function readGithub(): Promise<StackResult<GithubStack>> {
  const token = process.env.GITHUB_TOKEN
  if (!token) return off('Add GITHUB_TOKEN in Vercel to see open pull requests and CI.')
  const repo = githubRepo()
  const api = `https://api.github.com/repos/${repo}`
  try {
    const [pulls, runs] = await Promise.all([
      getJson(`${api}/pulls?state=open&per_page=20&sort=updated&direction=desc`, token, { headers: GH_HEADERS }),
      getJson(`${api}/actions/runs?per_page=5`, token, { headers: GH_HEADERS }),
    ])
    if (pulls.status !== 200) return failed(httpProblem('GitHub', pulls.status, 'GITHUB_TOKEN'))
    const rawPulls = (pulls.body ?? []) as Json[]
    const checks = await Promise.all(
      rawPulls.map(async (p) => {
        const sha = (p.head as { sha?: string } | undefined)?.sha
        if (!sha) return 'none' as CheckRollup
        const r = await getJson(`${api}/commits/${sha}/check-runs?per_page=50`, token, { headers: GH_HEADERS }).catch(() => null)
        if (!r || r.status !== 200) return 'none' as CheckRollup
        return checkRollup((((r.body as Json).check_runs ?? []) as CheckRunRaw[]))
      })
    )
    const rawRuns = runs.status === 200 ? ((((runs.body as Json).workflow_runs ?? []) as Json[])) : []
    return ok({
      repo,
      pulls: rawPulls.map((p, i) => ({
        number: Number(p.number),
        title: String(p.title ?? ''),
        url: String(p.html_url ?? ''),
        branch: String((p.head as { ref?: string } | undefined)?.ref ?? ''),
        draft: p.draft === true,
        author: (p.user as { login?: string } | undefined)?.login ?? null,
        updatedAt: String(p.updated_at ?? ''),
        checks: checks[i],
      })),
      runs: rawRuns.map((r) => ({
        name: String(r.name ?? r.display_title ?? 'Workflow'),
        branch: (r.head_branch as string | null) ?? null,
        status: String(r.status ?? ''),
        conclusion: (r.conclusion as string | null) ?? null,
        url: String(r.html_url ?? ''),
        createdAt: String(r.created_at ?? ''),
      })),
      actionsLocked: looksBillingLocked(rawRuns as { conclusion?: string | null; run_started_at?: string | null; updated_at?: string | null }[]),
    })
  } catch (err) {
    return failed(`Could not reach GitHub: ${errText(err)}`)
  }
}

// ---------------------------------------------------------------------------
// Resend
// ---------------------------------------------------------------------------

export interface ResendDomain {
  name: string
  status: string
  region: string | null
}

export async function readResend(): Promise<StackResult<ResendDomain[]>> {
  // A sending-only key cannot list domains, so a separate read key is allowed.
  const token = process.env.RESEND_READ_API_KEY || process.env.RESEND_API_KEY
  if (!token) return off('RESEND_API_KEY is not set, so no email can be sent.')
  try {
    const res = await getJson('https://api.resend.com/domains', token)
    if (res.status === 401 || res.status === 403) {
      return off('The Resend key is sending-only, so domains cannot be listed. Add a full-access key as RESEND_READ_API_KEY to see them.')
    }
    if (res.status !== 200) return failed(httpProblem('Resend', res.status, 'RESEND_API_KEY'))
    const data = ((res.body as Json).data ?? []) as Json[]
    return ok(data.map((d) => ({ name: String(d.name ?? ''), status: String(d.status ?? 'unknown'), region: (d.region as string | null) ?? null })))
  } catch (err) {
    return failed(`Could not reach Resend: ${errText(err)}`)
  }
}
