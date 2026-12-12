import { createAdminClient as createServiceClient } from '@/lib/supabase/admin'
import { reportError } from './errors'

type CronHandler = (request: Request) => Promise<Response>

function client() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null
  return createServiceClient()
}

async function readErrorText(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as { error?: unknown }
    if (typeof body?.error === 'string') return body.error
  } catch {}
  return `HTTP ${response.status}`
}

/**
 * Wrap a Vercel cron route so every run leaves a heartbeat in cron_runs and a
 * failure (a thrown error or a 5xx response) is reported and emailed. A 401
 * (wrong CRON_SECRET) is not a run and records nothing, so a stranger poking
 * the URL cannot fake a heartbeat or trigger alerts. Monitoring never changes
 * the response the job returns.
 */
export function withCronMonitor(job: string, handler: CronHandler): CronHandler {
  return async (request: Request) => {
    // Paused from the Build page: skip the work. Only a caller holding
    // CRON_SECRET learns that; anyone else falls through to the handler's 401.
    if (process.env.CRON_SECRET && request.headers.get('authorization') === `Bearer ${process.env.CRON_SECRET}` && (await isPaused(job))) {
      return Response.json({ skipped: 'paused', job })
    }
    const started = Date.now()
    const startedAt = new Date(started).toISOString()
    let response: Response
    try {
      response = await handler(request)
    } catch (err) {
      await record(job, startedAt, started, err instanceof Error ? err.message : String(err))
      await reportError(err, { source: 'cron', route: job })
      throw err
    }
    if (response.status === 401 || response.status === 403) return response
    if (response.status >= 500) {
      const message = await readErrorText(response)
      await record(job, startedAt, started, message)
      await reportError(new Error(message), { source: 'cron', route: job, meta: { status: response.status } })
    } else {
      await record(job, startedAt, started, null)
    }
    return response
  }
}

/** True when the job is paused on the Build page. Fails open: a read error never stops a job. */
async function isPaused(job: string): Promise<boolean> {
  try {
    const supabase = client()
    if (!supabase) return false
    const { data, error } = await supabase.from('cron_runs').select('paused_at').eq('job', job).maybeSingle()
    if (error) return false
    return !!(data as { paused_at?: string | null } | null)?.paused_at
  } catch {
    return false
  }
}

async function record(job: string, startedAt: string, started: number, error: string | null): Promise<void> {
  try {
    const supabase = client()
    if (!supabase) return
    const { data } = await supabase.from('cron_runs').select('runs, failures').eq('job', job).maybeSingle()
    const now = new Date().toISOString()
    await supabase.from('cron_runs').upsert({
      job,
      last_started_at: startedAt,
      last_duration_ms: Date.now() - started,
      runs: (data?.runs ?? 0) + 1,
      failures: (data?.failures ?? 0) + (error ? 1 : 0),
      ...(error ? { last_error_at: now, last_error: error.slice(0, 1000) } : { last_ok_at: now }),
    })
  } catch (err) {
    console.error('[monitoring] cron heartbeat failed:', job, err)
  }
}
