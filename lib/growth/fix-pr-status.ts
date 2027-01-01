import { createHmac, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SeoFixStatus } from '@/lib/db/seo-fixes'

/**
 * Keeps seo_fixes in step with the fix PRs on GitHub, so /growth/fixes shows a
 * merge or a close without Rob refreshing. Two ways in, both writing the same
 * statuses:
 *  - the GitHub webhook (/api/webhooks/github), instant, for every repo it is
 *    added to;
 *  - syncFixPrStatuses, which asks GitHub about every fix still waiting as a
 *    PR. The fixes page runs it after each render, so it also catches a merge
 *    the webhook missed.
 */

export interface PrRef {
  repo: string // owner/name, lower case
  number: number
}

/** owner/repo and number from a PR link such as https://github.com/o/r/pull/12. */
export function parsePrUrl(url: string | null | undefined): PrRef | null {
  if (!url) return null
  const m = url.match(/^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i)
  if (!m) return null
  return { repo: `${m[1]}/${m[2]}`.toLowerCase(), number: Number(m[3]) }
}

/** What a fix becomes when its PR is in this state. Null means leave it alone. */
export function statusForPr(pr: { state: string; merged: boolean }): Extract<SeoFixStatus, 'pr_open' | 'merged' | 'closed'> {
  if (pr.merged) return 'merged'
  return pr.state === 'closed' ? 'closed' : 'pr_open'
}

/**
 * The statuses a PR event may move. Anything Rob set by hand (skipped, a
 * manual needs_rob, or a manual Done) is never overwritten by GitHub.
 */
export const PR_TRACKED_STATUSES: SeoFixStatus[] = ['building', 'pr_open', 'closed']

/** Checks GitHub's X-Hub-Signature-256 header against the raw body. */
export function verifyGithubSignature(secret: string, body: string, header: string | null): boolean {
  if (!header || !header.startsWith('sha256=')) return false
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
  const given = Buffer.from(header)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

type Db = SupabaseClient

interface TrackedFix {
  id: string
  status: SeoFixStatus
  pr_url: string | null
}

/**
 * Applies one PR's state to the fixes that point at it. Returns how many rows
 * changed. Matches on the PR link, so a fix is only moved by its own PR.
 */
export async function applyPrState(
  db: Db,
  pr: { html_url: string; state: string; merged: boolean }
): Promise<number> {
  const ref = parsePrUrl(pr.html_url)
  if (!ref) return 0
  const next = statusForPr(pr)
  const { data, error } = await db
    .from('seo_fixes')
    .select('id, status, pr_url')
    .eq('pr_number', ref.number)
    .in('status', PR_TRACKED_STATUSES)
  if (error) throw new Error(error.message)
  const ids = ((data ?? []) as TrackedFix[])
    .filter((f) => {
      const own = parsePrUrl(f.pr_url)
      return own && own.repo === ref.repo && own.number === ref.number && f.status !== next
    })
    .map((f) => f.id)
  if (ids.length === 0) return 0
  const { error: upErr } = await db.from('seo_fixes').update({ status: next }).in('id', ids)
  if (upErr) throw new Error(upErr.message)
  if (next === 'merged') {
    // The date its results are measured from. Kept if it is already set.
    const now = new Date().toISOString()
    await db.from('seo_fixes').update({ live_at: now, merged_at: now }).in('id', ids).is('live_at', null)
  }
  return ids.length
}

/** Most PRs one sync looks up, so a page view never fans out into dozens of calls. */
const MAX_LOOKUPS = 25

/**
 * Asks GitHub about every fix waiting as a PR and records merges and closes.
 * Uses GITHUB_PUBLISH_TOKEN; a repo the token cannot read is skipped quietly
 * (the webhook covers it). Never throws: this runs after the page has rendered.
 */
export async function syncFixPrStatuses(db: Db): Promise<{ checked: number; changed: number; errors: string[] }> {
  const token = process.env.GITHUB_PUBLISH_TOKEN
  const out = { checked: 0, changed: 0, errors: [] as string[] }
  if (!token) return out
  try {
    const { data, error } = await db
      .from('seo_fixes')
      .select('id, status, pr_url')
      .eq('status', 'pr_open')
      .not('pr_url', 'is', null)
      .limit(MAX_LOOKUPS)
    if (error) throw new Error(error.message)
    const refs = new Map<string, PrRef>()
    for (const f of (data ?? []) as TrackedFix[]) {
      const ref = parsePrUrl(f.pr_url)
      if (ref) refs.set(`${ref.repo}#${ref.number}`, ref)
    }
    await Promise.all(
      [...refs.values()].map(async (ref) => {
        try {
          const res = await fetch(`https://api.github.com/repos/${ref.repo}/pulls/${ref.number}`, {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(8000),
          })
          if (res.status === 404 || res.status === 403) return
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const pr = (await res.json()) as { html_url: string; state: string; merged: boolean }
          out.checked++
          out.changed += await applyPrState(db, pr)
        } catch (err) {
          out.errors.push(`${ref.repo}#${ref.number}: ${err instanceof Error ? err.message : String(err)}`)
        }
      })
    )
  } catch (err) {
    out.errors.push(err instanceof Error ? err.message : String(err))
  }
  return out
}
