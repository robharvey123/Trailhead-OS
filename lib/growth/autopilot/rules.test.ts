import { describe, expect, it } from 'vitest'
import { applyBlogChange, blogProblem, checksProblem, claimProblem, decideMerge, diffProblem, judgeLive, parseBlogChange, parseChecks, parseLiveTarget, pathAllowed, readableText, type BuildChecks, type PrFacts, type PrFile } from './rules'

const ENG = 'robharvey123/engineer-os'
const SHA = 'a'.repeat(40)
const file = (filename: string, patch = '+New words\n-Old words', status = 'modified'): PrFile => ({ filename, status, patch })
const checks: BuildChecks = { sha: SHA, typecheck: 'pass', lint: 'pass', tests: 'pass', build: 'pass' }
const pr = (over: Partial<PrFacts> = {}): PrFacts => ({
  state: 'open',
  merged: false,
  draft: false,
  mergeable: true,
  mergeable_state: 'clean',
  head: { sha: SHA, repo: { full_name: ENG } },
  base: { ref: 'main', repo: { full_name: ENG, default_branch: 'main' } },
  ...over,
})
const decide = (over: Partial<Parameters<typeof decideMerge>[0]> = {}) =>
  decideMerge({ repo: ENG, pr: pr(), files: [file('content/blog/a.mdx')], checks, target: { path: '/blog/a', expect: [], newPage: false }, ...over })

describe('which files may go live by themselves', () => {
  it('allows marketing pages and written content', () => {
    expect(pathAllowed(ENG, 'content/blog/field-service-pricing.mdx')).toBe(true)
    expect(pathAllowed('robharvey123/Golf_Society', 'src/app/platform/handicaps/page.tsx')).toBe(true)
    expect(pathAllowed('robharvey123/Golf_Society', 'src/lib/seo/robots.ts')).toBe(true)
    expect(pathAllowed('robharvey123/add-shutters-web', 'src/content/locations/kent.mdx')).toBe(true)
  })
  it('refuses app code, prices, payments, logins, data and unknown repos', () => {
    for (const p of ['middleware.ts', 'app/(app)/jobs/page.tsx', 'app/(marketing)/pricing/page.tsx', 'app/(marketing)/signup/page.tsx', 'lib/marketing/pricing.ts', 'package.json', 'supabase/migrations/1.sql', '.github/workflows/ci.yml', 'content/blog/../../middleware.ts', 'app/(marketing)/demo/actions.ts', 'app/(marketing)/x/route.ts'])
      expect(pathAllowed(ENG, p), p).toBe(false)
    expect(pathAllowed('robharvey123/Golf_Society', 'src/app/platform/admin/page.tsx')).toBe(false)
    expect(pathAllowed('someone/else', 'content/blog/a.mdx')).toBe(false)
  })
})

describe('prices and claims', () => {
  it('stops new ones and lets kept ones through', () => {
    expect(claimProblem('From £29 a month', '')).toMatch(/price/)
    expect(claimProblem('Now £29 a month', 'Was £29 a month')).toBeNull()
    expect(claimProblem('Trusted by 200 clubs', '')).toMatch(/claim/)
    expect(claimProblem('Plan your week in minutes', '')).toBeNull()
  })
  it('stops deletions, unreadable diffs and oversized changes', () => {
    expect(diffProblem(ENG, [])).toMatch(/nothing/)
    expect(diffProblem(ENG, [file('content/blog/a.mdx', '-x', 'removed')])).toMatch(/deletes/)
    expect(diffProblem(ENG, [{ filename: 'content/blog/a.mdx', status: 'modified' }])).toMatch(/could not be read/)
    expect(diffProblem(ENG, Array.from({ length: 26 }, (_, i) => file(`content/blog/${i}.mdx`)))).toMatch(/26 files/)
    expect(diffProblem(ENG, [{ filename: 'content/blog/a.mdx', status: 'renamed', previous_filename: 'middleware.ts' }])).toMatch(/middleware/)
  })
})

describe('the decision to merge', () => {
  it('merges a tested marketing change', () => expect(decide()).toEqual({ action: 'merge' }))
  it('needs a passing record for exactly this commit', () => {
    expect(decide({ checks: null }).action).toBe('recheck')
    expect(decide({ checks: { ...checks, sha: 'b'.repeat(40) } }).action).toBe('recheck')
    expect(decide({ checks: { ...checks, tests: 'fail' } }).action).toBe('hold')
    expect(decide({ checks: { ...checks, build: 'none' } }).action).toBe('hold')
    expect(checksProblem({ ...checks, lint: 'none' })).toBeNull()
  })
  it('holds forks, drafts and other branches, rechecks clashes, waits for GitHub', () => {
    expect(decide({ pr: pr({ head: { sha: SHA, repo: { full_name: 'x/y' } } }) }).action).toBe('hold')
    expect(decide({ pr: pr({ draft: true }) }).action).toBe('hold')
    expect(decide({ pr: pr({ base: { ref: 'dev', repo: { full_name: ENG, default_branch: 'main' } } }) }).action).toBe('hold')
    expect(decide({ pr: pr({ mergeable: false }) }).action).toBe('recheck')
    expect(decide({ pr: pr({ mergeable: null }) }).action).toBe('wait')
    expect(decide({ pr: pr({ state: 'closed' }) }).action).toBe('wait')
    expect(decide({ target: null }).action).toBe('recheck')
  })
  it('holds a change outside marketing even when tests pass', () => expect(decide({ files: [file('middleware.ts')] }).action).toBe('hold'))
  it('reads only well formed records', () => {
    expect(parseChecks({ ...checks, sha: 'abc' })).toBeNull()
    expect(parseChecks({ ...checks, build: 'yes' })).toBeNull()
    expect(parseChecks(checks)?.build).toBe('pass')
  })
  it('only ever checks a path on the site itself', () => {
    expect(parseLiveTarget({ path: '//evil.com' }, null)).toBeNull()
    expect(parseLiveTarget({ path: 'https://evil.com' }, null)).toBeNull()
    expect(parseLiveTarget({ path: '/a', expect: ['x', 2], new_page: true }, null)).toEqual({ path: '/a', expect: ['x'], newPage: true })
    expect(parseLiveTarget(null, '/b')?.path).toBe('/b')
  })
})

describe('the live page', () => {
  const ok = (body = 'Hello', head = '') => ({ status: 200, html: `<html><head><title>T</title>${head}</head><body><h1>Hi</h1>${body}</body></html>` })
  it('passes a healthy page that shows the change', () => {
    expect(judgeLive(ok('<p>It&#x27;s <b>new</b> here</p>'), ok(), ["It's new here"])).toEqual({ result: 'ok' })
    expect(readableText('<script>hidden</script><p>A &amp; B</p>')).toBe('a & b')
  })
  it('tells broken from unreachable from not there yet', () => {
    expect(judgeLive({ status: 500, html: '' }, ok(), []).result).toBe('broken')
    expect(judgeLive(ok(), { status: 404, html: '' }, []).result).toBe('broken')
    expect(judgeLive(ok('', '<meta name="robots" content="noindex">'), ok(), []).result).toBe('broken')
    expect(judgeLive({ status: 403, html: '' }, ok(), []).result).toBe('unreachable')
    expect(judgeLive({ status: 0, html: '' }, ok(), []).result).toBe('unreachable')
    expect(judgeLive(ok(), ok(), ['Missing']).result).toBe('not_showing')
  })
})

describe('blog edits', () => {
  const post = { title: 'Old', excerpt: null, body: 'One two three two' }
  it('changes text that is there exactly once', () => {
    const c = parseBlogChange({ slug: 'a-post', set: { title: 'New' }, replace: [{ find: 'three', with: '$& four' }] })!
    expect(applyBlogChange(post, c)).toEqual({ ok: true, post: { title: 'New', excerpt: null, body: 'One two $& four two' } })
    expect(applyBlogChange(post, { ...c, replace: [{ find: 'two', with: 'x' }] }).ok).toBe(false)
    expect(applyBlogChange(post, { ...c, replace: [{ find: 'nine', with: 'x' }] }).ok).toBe(false)
  })
  it('refuses empty edits, and prices', () => {
    expect(parseBlogChange({ slug: 'a', set: {} })).toBeNull()
    expect(parseBlogChange({ slug: '../a', set: { title: 'x' } })).toBeNull()
    expect(blogProblem(post, { ...post, body: 'From £5,000' })).toMatch(/price/)
  })
})
