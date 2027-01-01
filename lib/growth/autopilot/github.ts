import { gh, mergeFixPr, type MergeResult } from '@/lib/growth/fix-merge'
import { parsePrUrl } from '@/lib/growth/fix-pr-status'
import type { PrFacts, PrFile } from './rules'

/** The GitHub calls automatic SEO makes, all with GITHUB_PUBLISH_TOKEN. */

function token(): string {
  const t = process.env.GITHUB_PUBLISH_TOKEN
  if (!t) throw new Error('GITHUB_PUBLISH_TOKEN is not set in Vercel, so automatic SEO cannot merge.')
  return t
}

async function json<T>(path: string): Promise<T> {
  const res = await gh(token(), path)
  if (!res.ok) throw new Error(`GitHub ${path.split('?')[0]} answered ${res.status}`)
  return (await res.json()) as T
}

export async function readPr(prUrl: string): Promise<{ pr: PrFacts & { node_id: string; merge_commit_sha: string | null }; files: PrFile[] }> {
  const ref = parsePrUrl(prUrl)
  if (!ref) throw new Error(`Not a PR link: ${prUrl}`)
  const [pr, files] = await Promise.all([
    json<PrFacts & { node_id: string; merge_commit_sha: string | null }>(`/repos/${ref.repo}/pulls/${ref.number}`),
    json<PrFile[]>(`/repos/${ref.repo}/pulls/${ref.number}/files?per_page=100`),
  ])
  return { pr, files }
}

export type DeployState = 'pending' | 'success' | 'failed' | 'failed_other' | 'unknown'

/**
 * Has the site finished deploying this merge? Vercel reports it as a commit
 * status. When something newer was pushed since, the newest commit's status is
 * the one that is live, and its failure is not this fix's fault.
 */
export async function deployState(repo: string, mergeSha: string, branch: string): Promise<DeployState> {
  const t = token()
  const headRes = await gh(t, `/repos/${repo}/commits/${encodeURIComponent(branch)}`)
  const head = headRes.ok ? ((await headRes.json()) as { sha: string }).sha : mergeSha
  const res = await gh(t, `/repos/${repo}/commits/${head}/status`)
  if (!res.ok) return 'unknown'
  const body = (await res.json()) as { statuses?: Array<{ context: string; state: string }> }
  const vercel = (body.statuses ?? []).filter((s) => /^vercel/i.test(s.context))
  if (vercel.length === 0 || vercel.some((s) => s.state === 'pending')) return 'pending'
  if (vercel.some((s) => s.state === 'failure' || s.state === 'error')) return head === mergeSha ? 'failed' : 'failed_other'
  return 'success'
}

/** Opens the PR that undoes a merged PR. GitHub works out the reverse change; it fails if the same lines changed again since. */
export async function openRevertPr(prUrl: string, why: string): Promise<string> {
  const { pr } = await readPr(prUrl)
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'mutation($id: ID!, $body: String!) { revertPullRequest(input: { pullRequestId: $id, body: $body }) { revertPullRequest { url } } }',
      variables: { id: pr.node_id, body: `Undone by automatic SEO in Trailhead OS: ${why}` },
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  })
  const body = (await res.json().catch(() => ({}))) as {
    data?: { revertPullRequest?: { revertPullRequest?: { url?: string } } | null }
    errors?: Array<{ message: string }>
  }
  const url = body.data?.revertPullRequest?.revertPullRequest?.url
  if (!url) throw new Error(body.errors?.[0]?.message ?? `GitHub answered ${res.status} to the undo request`)
  return url
}

export function mergePr(prUrl: string, sha: string | null, title: string): Promise<MergeResult> {
  return mergeFixPr(prUrl, sha, title)
}
