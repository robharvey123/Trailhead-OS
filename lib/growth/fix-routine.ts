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

/**
 * What every build records on its seo_fixes row, so Trailhead OS can merge the
 * PR and check the live page itself on sites with automatic SEO on. Without a
 * test record for the PR's exact commit, nothing merges by itself.
 */
export const RECORD_RULES = [
  'Run the repo’s typecheck, lint, unit tests and production build on the final commit. Record the real results only: never write pass for a check that failed or did not run.',
  'After pushing the final commit, save on the seo_fixes row: checks = {"sha": "<full 40 character head commit>", "typecheck": "pass|fail|none", "lint": "pass|fail|none", "tests": "pass|fail|none", "build": "pass|fail|none", "note": "<what failed, if anything>"}. none means the repo has no such check. Any later push needs a new record.',
  'Also save live_target = {"path": "/the-page", "expect": ["a short exact phrase from the new visible text or title"], "new_page": true|false}, so the live page can be checked. Use 1 to 3 phrases that only appear once the change is live, as they read on the page.',
  'Set hold_reason (one plain sentence for Rob) whenever the change needs his judgement: a price, a claim about customers or results, a fact you could not confirm from the repo, or anything beyond marketing pages. Still open the PR.',
  'These columns may be written as well as status, note, pr_url and pr_number: checks, live_target, hold_reason, content_change, auto_job.',
  'trailheadholdings.uk blog posts live in the blog_posts table. Do not edit that table. For a fix to one, save content_change = {"slug": "...", "set": {"title": "...", "excerpt": "..."}, "replace": [{"find": "exact text that appears once in body", "with": "new text"}]} (leave out what does not change) plus live_target, and set status pr_open with no PR link. Trailhead OS publishes it.',
  'If a fix is already done, or a page on the site already answers that search, set status skipped with a note saying where. Never leave a duplicate for Rob.',
  'If a fix is only a check, set status needs_rob with auto_job, and Trailhead OS does it: {"kind": "index", "paths": ["/page"]} to wait for Google to list pages, {"kind": "volumes", "keywords": ["..."]} for search volumes, {"kind": "page_shows", "pages": [{"path": "/page", "expect": ["exact phrase"]}]} to see that a live page shows a change.',
  'Use needs_rob with a note and no auto_job only for something only Rob can do or decide, such as a price, a customer claim or a fact you cannot confirm.',
]

/** What an automatic run says instead of BUILD_NOW_RULES: nobody ticked these, the switch is on. */
export const AUTO_RULES = [
  'Rob has automatic SEO switched on for these sites (approved 1 Jan 2027). Trailhead OS picked these fixes. Build every one: one fix, one branch, one PR. The one-PR-per-site limit does not apply.',
  'Name each branch claude/seo-fix-<first 8 characters of the fix id> (Rob gives permission to create and push these), from the latest default branch, never from another fix branch.',
  'Set each listed fix to building when you start it, then work in the order listed, and update its row right after its PR opens.',
  'A listed fix that already has a PR (status pr_open) needs its PR refreshed, not a new one: check out the PR’s own branch, merge the latest default branch into it, settle any conflict, run the checks, push, and record the results. Keep its status pr_open. Never force push.',
  'Never merge. Trailhead OS merges, checks the live page and undoes a change that breaks it.',
  'Delivery: if nothing needs Rob, do not post a message, only resolve the thread. If something does, post one short message with just those items.',
]

/** The text the routine receives: the rules above, then the fix ids to build, one per line. */
export function buildRequestText(fixIds: string[], auto = false): string {
  return ['BUILD NOW', ...(auto ? AUTO_RULES : BUILD_NOW_RULES), ...RECORD_RULES, ...fixIds.map((id) => `fix ${id}`)].join('\n')
}

export async function fireFixRoutine(fixIds: string[], auto = false): Promise<{ sessionUrl: string | null }> {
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
    body: JSON.stringify({ text: buildRequestText(fixIds, auto) }),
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
