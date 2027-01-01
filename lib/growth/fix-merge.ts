import { parsePrUrl, type PrRef } from '@/lib/growth/fix-pr-status'

/**
 * Merging a fix PR from /growth/fixes. Rob presses Merge, confirms, and the
 * PR is squash-merged through the GitHub API with GITHUB_PUBLISH_TOKEN. The
 * other caller is automatic SEO (lib/growth/autopilot), which only merges on a
 * site whose switch is on, after its own rules pass.
 *
 * Before the button shows, the page asks GitHub about each PR waiting for
 * review (prReviewInfo) so it can link the Vercel preview and say plainly why
 * a PR can't be merged (a conflict, a draft, already closed).
 */

export interface PrSnapshot {
  state: string
  merged: boolean
  draft?: boolean
  mergeable: boolean | null
  mergeable_state?: string
  merge_commit_sha?: string | null
  head: { sha: string }
  base: { ref: string }
}

export interface PrReviewInfo {
  ref: PrRef
  headSha: string | null
  base: string
  previewUrl: string | null
  /** Plain reason the PR can't be merged from here, or null when it can. */
  blocker: string | null
}

/** Why a PR can't be merged now, in plain words. Null means go ahead. Pure. */
export function mergeBlocker(pr: Pick<PrSnapshot, 'state' | 'merged' | 'draft' | 'mergeable' | 'mergeable_state'>): string | null {
  if (pr.merged) return 'This PR is already merged.'
  if (pr.state === 'closed') return 'This PR was closed, so there is nothing to merge.'
  if (pr.draft) return 'This PR is still a draft. Open it and mark it ready first.'
  if (pr.mergeable === false || pr.mergeable_state === 'dirty') {
    return 'This PR clashes with newer changes on the site (a merge conflict). Open the PR to fix the conflict, or close it on GitHub to reject it.'
  }
  return null
}

/** Turns a failed GitHub merge reply into one plain sentence. Pure. */
export function mergeErrorMessage(status: number, message: string): string {
  if (status === 409) return 'The PR changed after this page loaded. Reload the page, check it again, then merge.'
  if (status === 405) {
    if (/conflict/i.test(message)) return 'GitHub found a merge conflict. Open the PR to fix it, or close it on GitHub.'
    if (/review|approv|status check|protected/i.test(message)) return `GitHub's branch rules blocked the merge: ${message}`
    return `GitHub won't merge this PR yet: ${message}`
  }
  if (status === 403 || status === 404) return 'The OS GitHub token can’t merge on this repo. Give GITHUB_PUBLISH_TOKEN write access to it, or merge on GitHub.'
  if (status === 422) return `GitHub refused the merge: ${message}`
  return `GitHub didn't merge it (HTTP ${status}). Try again, or merge on GitHub.`
}

/** The deployment preview link for a commit, from GitHub deployment statuses (Vercel posts them). Pure. */
export function previewFromStatuses(statuses: Array<{ state: string; environment_url?: string | null; target_url?: string | null }>): string | null {
  const ok = statuses.find((s) => s.state === 'success' && (s.environment_url || s.target_url))
  return ok ? (ok.environment_url || ok.target_url) ?? null : null
}

export function gh(token: string, path: string, init?: RequestInit) {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
}

async function previewUrlFor(token: string, repo: string, sha: string): Promise<string | null> {
  try {
    const res = await gh(token, `/repos/${repo}/deployments?sha=${sha}&per_page=5`)
    if (!res.ok) return null
    const deployments = (await res.json()) as Array<{ id: number; environment: string }>
    for (const d of deployments) {
      if (/production/i.test(d.environment) && !/preview/i.test(d.environment)) continue
      const sres = await gh(token, `/repos/${repo}/deployments/${d.id}/statuses?per_page=10`)
      if (!sres.ok) continue
      const url = previewFromStatuses((await sres.json()) as Array<{ state: string; environment_url?: string | null; target_url?: string | null }>)
      if (url) return url
    }
  } catch {
    // A missing preview link never blocks the page.
  }
  return null
}

/** What the Merge button needs for one PR. Null when there is no token or the link isn't a GitHub PR. Never throws. */
export async function prReviewInfo(prUrl: string | null): Promise<PrReviewInfo | null> {
  const token = process.env.GITHUB_PUBLISH_TOKEN
  const ref = parsePrUrl(prUrl)
  if (!token || !ref) return null
  try {
    const res = await gh(token, `/repos/${ref.repo}/pulls/${ref.number}`)
    if (!res.ok) {
      return {
        ref,
        headSha: null,
        base: 'main',
        previewUrl: null,
        blocker: res.status === 403 || res.status === 404 ? 'The OS GitHub token can’t see this repo, so merge it on GitHub.' : null,
      }
    }
    const pr = (await res.json()) as PrSnapshot
    return {
      ref,
      headSha: pr.head.sha,
      base: pr.base.ref,
      previewUrl: await previewUrlFor(token, ref.repo, pr.head.sha),
      blocker: mergeBlocker(pr),
    }
  } catch {
    return { ref, headSha: null, base: 'main', previewUrl: null, blocker: null }
  }
}

export type MergeResult = { ok: true; mergeSha: string | null } | { ok: false; message: string }

/**
 * Squash-merges one PR, but only if its head is still the commit Rob saw
 * (sha), so a push after the page loaded is never merged unseen.
 */
export async function mergeFixPr(prUrl: string, sha: string | null, title: string): Promise<MergeResult> {
  const token = process.env.GITHUB_PUBLISH_TOKEN
  const ref = parsePrUrl(prUrl)
  if (!token) return { ok: false, message: 'GITHUB_PUBLISH_TOKEN is not set in Vercel, so the OS can’t merge. Merge on GitHub.' }
  if (!ref) return { ok: false, message: 'This fix has no GitHub PR link.' }

  const pre = await gh(token, `/repos/${ref.repo}/pulls/${ref.number}`)
  if (!pre.ok) return { ok: false, message: mergeErrorMessage(pre.status, '') }
  const pr = (await pre.json()) as PrSnapshot
  if (pr.merged) return { ok: true, mergeSha: pr.merge_commit_sha ?? null }
  const blocked = mergeBlocker(pr)
  if (blocked) return { ok: false, message: blocked }
  if (sha && pr.head.sha !== sha) return { ok: false, message: mergeErrorMessage(409, '') }

  const res = await gh(token, `/repos/${ref.repo}/pulls/${ref.number}/merge`, {
    method: 'PUT',
    body: JSON.stringify({ merge_method: 'squash', sha: pr.head.sha, commit_title: `${title} (#${ref.number})` }),
  })
  const body = (await res.json().catch(() => ({}))) as { message?: string; sha?: string }
  if (res.ok) return { ok: true, mergeSha: body.sha ?? null }
  return { ok: false, message: mergeErrorMessage(res.status, body.message ?? '') }
}
