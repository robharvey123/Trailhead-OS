/**
 * Starts the "SEO fix PRs" Claude Code routine on demand, through its API
 * trigger (https://platform.claude.com/docs/en/api/claude-code/routines-fire).
 *
 * SEO_FIX_ROUTINE_ID is the routine's trig_ id and SEO_FIX_ROUTINE_TOKEN the
 * per-routine bearer token generated in claude.ai/code/routines. The token can
 * only start that one routine.
 */

const FIRE_URL = 'https://api.anthropic.com/v1/claude_code/routines'
const API_VERSION = '2026-10-21'

export function fixRoutineConfigured(): boolean {
  return Boolean(process.env.SEO_FIX_ROUTINE_ID && process.env.SEO_FIX_ROUTINE_TOKEN)
}

/** The text the routine receives: the fix ids to build, one per line. */
export function buildRequestText(fixIds: string[]): string {
  return ['BUILD NOW', ...fixIds.map((id) => `fix ${id}`)].join('\n')
}

export async function fireFixRoutine(fixIds: string[]): Promise<{ sessionUrl: string | null }> {
  const id = process.env.SEO_FIX_ROUTINE_ID
  const token = process.env.SEO_FIX_ROUTINE_TOKEN
  if (!id || !token) {
    throw new Error('The fix builder is not connected yet. Add SEO_FIX_ROUTINE_ID and SEO_FIX_ROUTINE_TOKEN in Vercel.')
  }
  const res = await fetch(`${FIRE_URL}/${encodeURIComponent(id)}/fire`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'anthropic-version': API_VERSION,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text: buildRequestText(fixIds) }),
    cache: 'no-store',
  })
  if (!res.ok) {
    const retry = res.headers.get('retry-after')
    if (res.status === 429) {
      throw new Error(`The fix builder has hit its hourly limit${retry ? `. Try again in ${Math.ceil(Number(retry) / 60)} minutes` : ''}.`)
    }
    let message = `HTTP ${res.status}`
    try {
      const body = (await res.json()) as { error?: { message?: string } }
      if (body.error?.message) message = `${message}: ${body.error.message}`
    } catch {
      // keep the status line
    }
    throw new Error(`Could not start the fix builder (${message})`)
  }
  const body = (await res.json()) as { claude_code_session_url?: string }
  return { sessionUrl: body.claude_code_session_url ?? null }
}
