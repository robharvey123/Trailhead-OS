import { createAdminClient as createServiceClient } from '@/lib/supabase/admin'
import { sendAlertEmail } from './alert'
import { errorFingerprint, errorParts, isIgnorableError, redactPath } from './core'

export interface ErrorContext {
  /** Where it came from: 'request', 'cron', 'action'... */
  source: string
  /** Route or job name. Never a full URL with a token in it. */
  route?: string | null
  /** Small, non-secret extras (method, route type, status). Never headers or bodies. */
  meta?: Record<string, string | number | boolean | null>
}

/**
 * Log an error, store it in app_errors and email Rob when it is new (or an
 * hour has passed since the last email for the same error). Never throws.
 */
export async function reportError(error: unknown, ctx: ErrorContext): Promise<void> {
  try {
    if (isIgnorableError(error)) return
    const { message, stack, digest } = errorParts(error)
    const route = redactPath(ctx.route)
    console.error(`[monitoring] ${ctx.source}${route ? ` ${route}` : ''}: ${message}`)

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return
    const fingerprint = errorFingerprint(ctx.source, route, message)
    const supabase = createServiceClient()
    const { data, error: rpcError } = await supabase.rpc('record_app_error', {
      p_fingerprint: fingerprint,
      p_source: ctx.source,
      p_route: route,
      p_message: message,
      p_digest: digest,
      p_stack: stack,
      p_context: ctx.meta ?? {},
    })
    // Table missing (SQL not run yet) or DB down: still email, but at most
    // once per cold start per fingerprint, so a DB outage cannot flood the inbox.
    const row = Array.isArray(data) ? (data[0] as { should_alert?: boolean; occurrences?: number } | undefined) : undefined
    const shouldAlert = rpcError ? firstSightingThisInstance(fingerprint) : !!row?.should_alert
    if (!shouldAlert) return

    const lines = [
      `${ctx.source === 'cron' ? 'Cron job' : 'Error'} in ${route ?? ctx.source}: ${message}`,
      row?.occurrences && row.occurrences > 1 ? `Seen ${row.occurrences} times so far. You will get at most one email an hour for this error.` : 'First time this error has been seen.',
      ...(digest ? [`Reference (shown to the user): ${digest}`] : []),
      ...(ctx.meta ? [Object.entries(ctx.meta).map(([k, v]) => `${k}: ${v}`).join(' · ')] : []),
      ...(rpcError ? [`The error log could not be written either: ${rpcError.message}`] : []),
      ...(stack ? [stack.split('\n').slice(0, 6).join('\n')] : []),
    ]
    await sendAlertEmail(`${ctx.source === 'cron' ? 'Cron failed' : 'Error'}: ${route ?? ctx.source}`, lines)
  } catch (err) {
    console.error('[monitoring] reportError failed:', err)
  }
}

const seenThisInstance = new Set<string>()
function firstSightingThisInstance(fingerprint: string): boolean {
  if (seenThisInstance.has(fingerprint)) return false
  seenThisInstance.add(fingerprint)
  return true
}
