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

/**
 * What a Build press tells the routine, on top of its stored prompt: Rob picked
 * these fixes by hand, so each one is built on its own branch as its own PR,
 * even when one site has several, or already has a fix PR open. The morning
 * run keeps its one-PR-per-site limit.
 */
export const BUILD_NOW_RULES = [
  'Rob picked these fixes himself in Trailhead OS. Build every one of them: one fix, one branch, one PR.',
  'The one-PR-per-site limit does not apply to this run. Build them even when several are for the same site, or that site already has a fix building or a PR open.',
  'Name each branch claude/seo-fix-<first 8 characters of the fix id> (Rob gives permission to create and push these), and branch each one from the latest default branch, never from another fix branch, so every PR merges on its own.',
  'Set every listed fix to building first, then work through them in the order listed. Update seo_fixes right after each PR opens. If two fixes touch the same file, say so in the later PR body.',
  'Only skip a listed fix that is no longer status open. Never merge.',
]

/** The text the routine receives: the rules above, then the fix ids to build, one per line. */
export function buildRequestText(fixIds: string[]): string {
  return ['BUILD NOW', ...BUILD_NOW_RULES, ...fixIds.map((id) => `fix ${id}`)].join('\n')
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
