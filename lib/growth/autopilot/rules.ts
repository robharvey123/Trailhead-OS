/**
 * The rules automatic SEO follows before it merges anything. Pure, so every
 * one is unit tested. The fix builder (a Claude Code run) says its tests
 * passed; these rules decide, from the actual diff on GitHub, whether the
 * change is the kind that may go live without Rob.
 */

export interface PrFile {
  filename: string
  status: string
  previous_filename?: string
  patch?: string
}

/**
 * Where each site keeps its marketing pages. A file outside these never merges
 * by itself. A repo missing from this list never merges anything by itself.
 */
const MARKETING_PATHS: Record<string, RegExp[]> = {
  'robharvey123/engineer-os': [
    /^content\/(blog|help)\//,
    /^app\/\(marketing\)\//,
    /^components\/marketing\//,
    /^lib\/(compare|help)\//,
    /^lib\/marketing\/(electrical|scheduling|solo)(\.test)?\.ts$/,
    /^app\/sitemap\.ts$/,
  ],
  'robharvey123/mvp-cricket-v2': [
    /^apps\/web\/app\/\(marketing\)\//,
    /^apps\/web\/components\/marketing\//,
    /^apps\/web\/lib\/(guides|comparisons|schema)\.ts$/,
    /^apps\/web\/lib\/__tests__\/(seo-[\w-]+|schema|guides|comparisons)\.test\.ts$/,
    /^apps\/web\/app\/sitemap\.ts$/,
  ],
  'robharvey123/golf_society': [
    /^src\/app\/platform\//,
    /^src\/components\/marketing\//,
    /^src\/lib\/(marketing|seo)\//,
    /^content\/help\//,
  ],
  'robharvey123/add-shutters-web': [
    /^src\/content\/(counties|guides|locations)\//,
    /^src\/app\/page\.tsx$/,
    /^src\/app\/(about|areas|fly-screens|guides|motorised-blinds|plantation-shutters|services)\//,
    /^src\/components\/(sections|seo)\//,
    /^src\/config\/pages\.ts$/,
    /^tests\/unit\/[\w-]+\.test\.ts$/,
    /^(PROGRESS|DECISIONS)\.md$/,
  ],
  'robharvey123/brookweald-site': [
    /^content\/blog\//,
    /^app\/page\.tsx$/,
    /^app\/(blog|brookweald-day|gallery|hire|join|season)\//,
    /^lib\/seo\//,
    /^lib\/club-copy\.ts$/,
    /^app\/sitemap\.ts$/,
  ],
  'robharvey123/trailhead-os': [/^app\/\(marketing\)\/marketing\//, /^components\/marketing\//],
}

/** Never automatic, wherever the file sits: logins, payments, prices, legal, data, build and tracking code. */
const BLOCKED: RegExp[] = [
  /(^|\/)(api|admin|auth|login|signup|start|societies|founding|legal|privacy|terms|cookies|pricing|checkout|billing|supabase|migrations)(\/|$)/i,
  /(^|\/)(actions|[\w-]*-action|route|middleware|proxy|pricing|robots|analytics|google-analytics|GoogleAnalytics|consent|attribution|email|spam)(\.test)?\.[cm]?[jt]sx?$/,
  /(^|\/)[\w-]*(Form|form|PricingTable|ChatWidget|sign-in|AttributionCapture)\.tsx$/,
  /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|vercel\.json|[\w.-]*\.config\.[cm]?[jt]s|\.env[\w.-]*)$/,
  /(^|\/)\.(github|claude)\//,
  /\.(sql|sh|html|svg|js|mjs|cjs)$/i,
]

/** Golf guide pages have to be added to this list to be found, so it is the one robots file allowed. */
const GOLF_ROBOTS = /^src\/lib\/seo\/(__tests__\/)?robots(\.test)?\.ts$/

export const MAX_FILES = 25

/** Written content: the file name can hold any word (a post about pricing) without being the thing itself. */
const isContent = (path: string) => /\.(md|mdx)$/.test(path)

export function pathAllowed(repo: string, path: string): boolean {
  const key = repo.toLowerCase()
  const allowed = MARKETING_PATHS[key]
  if (!allowed || path.includes('..')) return false
  if (key === 'robharvey123/golf_society' && GOLF_ROBOTS.test(path)) return true
  if (!allowed.some((re) => re.test(path))) return false
  return isContent(path) || !BLOCKED.some((re) => re.test(path))
}

const addedLines = (patch: string) => patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1))
const removedLines = (patch: string) => patch.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1))

const PRICE = /£\s?\d[\d,]*(?:\.\d+)?|\b\d[\d,]*(?:\.\d+)?\s?(?:pounds|GBP)\b|&pound;\s?\d+/gi
const CLAIM =
  /\b(?:\d[\d,]*\+?|hundreds of|thousands of|dozens of)\s+(?:\w+\s+)?(?:customers|clients|clubs|societies|users|members|companies|businesses|firms|homeowners|reviews|jobs|installations|fittings|projects)\b|\b(?:testimonial|award[- ]winning|accredited|guaranteed?|five[- ]star|5[- ]star|rated \d|trusted by|number one|no\.? ?1)\b/gi

function matches(re: RegExp, text: string): Set<string> {
  return new Set([...text.matchAll(re)].map((m) => m[0].toLowerCase().replace(/\s+/g, ' ')))
}

/** New prices or customer claims in the added text that were not in the text it replaces. Null when clean. */
export function claimProblem(added: string, removed: string): string | null {
  const oldPrices = matches(PRICE, removed)
  const prices = [...matches(PRICE, added)].filter((p) => !oldPrices.has(p))
  if (prices.length) return `It adds a price (${prices.slice(0, 3).join(', ')}), so it needs your OK.`
  const oldClaims = matches(CLAIM, removed)
  const claims = [...matches(CLAIM, added)].filter((c) => !oldClaims.has(c))
  if (claims.length) return `It adds a claim to check ("${claims.slice(0, 3).join('", "')}"), so it needs your OK.`
  return null
}

/** Why this diff may not merge by itself, or null when it may. */
export function diffProblem(repo: string, files: PrFile[]): string | null {
  if (files.length === 0) return 'The PR changes nothing.'
  if (files.length > MAX_FILES) return `It changes ${files.length} files, more than a search fix should.`
  const paths = files.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]))
  const outside = paths.find((p) => !pathAllowed(repo, p))
  if (outside) return `It changes ${outside}, which is not a marketing page automatic SEO may edit.`
  if (files.some((f) => f.status === 'removed')) return 'It deletes a file, so it needs your OK.'
  // GitHub leaves the patch out when a text diff is too big to show, so the
  // wording could not be read. Images have no patch either.
  const unread = files.find((f) => f.patch === undefined && f.status !== 'renamed')
  if (unread) return `The change to ${unread.filename} could not be read here, so it needs your OK.`
  const copy = files.filter((f) => !/(\.test\.[jt]sx?|^(PROGRESS|DECISIONS)\.md)$/.test(f.filename))
  return claimProblem(
    copy.flatMap((f) => addedLines(f.patch ?? '')).join('\n'),
    copy.flatMap((f) => removedLines(f.patch ?? '')).join('\n')
  )
}

export type CheckResult = 'pass' | 'fail' | 'none'
export interface BuildChecks {
  sha: string
  typecheck: CheckResult
  lint: CheckResult
  tests: CheckResult
  build: CheckResult
  note?: string
}

export function parseChecks(raw: unknown): BuildChecks | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const ok = (v: unknown): v is CheckResult => v === 'pass' || v === 'fail' || v === 'none'
  if (typeof r.sha !== 'string' || !/^[0-9a-f]{40}$/.test(r.sha)) return null
  if (!ok(r.typecheck) || !ok(r.lint) || !ok(r.tests) || !ok(r.build)) return null
  return { sha: r.sha, typecheck: r.typecheck, lint: r.lint, tests: r.tests, build: r.build, note: typeof r.note === 'string' ? r.note : undefined }
}

/** What failed, in words, or null when the build passed and nothing else failed. */
export function checksProblem(c: BuildChecks): string | null {
  const names: Array<[string, CheckResult]> = [['typecheck', c.typecheck], ['lint', c.lint], ['tests', c.tests], ['build', c.build]]
  const failed = names.filter(([, r]) => r === 'fail').map(([n]) => n)
  if (failed.length) return `These checks failed: ${failed.join(', ')}.${c.note ? ` ${c.note}` : ''}`
  if (c.build !== 'pass') return 'The site build was not run, so it is not safe to merge by itself.'
  return null
}

export interface LiveTarget {
  path: string
  expect: string[]
  newPage: boolean
}

/** Only ever a path on the site itself, so the check cannot be pointed anywhere else. */
export function parseLiveTarget(raw: unknown, fallback: string | null): LiveTarget | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const path = typeof r.path === 'string' ? r.path : fallback
  if (!path || !/^\/(?![/\\])[^\s\\?#]*$/.test(path)) return null
  const expect = Array.isArray(r.expect) ? r.expect.filter((e): e is string => typeof e === 'string' && e.trim().length > 0).slice(0, 5) : []
  return { path, expect, newPage: r.new_page === true }
}

export interface PrFacts {
  state: string
  merged: boolean
  draft?: boolean
  mergeable: boolean | null
  mergeable_state?: string
  head: { sha: string; repo: { full_name: string } | null }
  base: { ref: string; repo: { full_name: string; default_branch: string } }
}

export type MergeDecision =
  | { action: 'merge' }
  | { action: 'wait' }
  /** The builder has to look at this PR again: no test record for this commit, or a conflict. */
  | { action: 'recheck'; why: string }
  | { action: 'hold'; why: string }

export function decideMerge(input: { repo: string; pr: PrFacts; files: PrFile[]; checks: BuildChecks | null; target: LiveTarget | null }): MergeDecision {
  const { repo, pr, files, checks, target } = input
  if (pr.merged || pr.state !== 'open') return { action: 'wait' }
  const own = repo.toLowerCase()
  if (pr.base.repo.full_name.toLowerCase() !== own || pr.head.repo?.full_name.toLowerCase() !== own) {
    return { action: 'hold', why: 'The PR does not come from this site’s own repo.' }
  }
  if (pr.base.ref !== pr.base.repo.default_branch) return { action: 'hold', why: `The PR merges into ${pr.base.ref}, not the live branch.` }
  if (pr.draft) return { action: 'hold', why: 'The PR is still a draft.' }
  const diff = diffProblem(repo, files)
  if (diff) return { action: 'hold', why: diff }
  if (pr.mergeable === false || pr.mergeable_state === 'dirty') return { action: 'recheck', why: 'It clashes with newer changes on the site.' }
  if (!checks || checks.sha !== pr.head.sha) return { action: 'recheck', why: 'There is no test record for this version of the PR.' }
  const failed = checksProblem(checks)
  if (failed) return { action: 'hold', why: failed }
  if (!target) return { action: 'recheck', why: 'It does not say which live page to check.' }
  if (pr.mergeable === null) return { action: 'wait' }
  return { action: 'merge' }
}

export interface PageSnapshot {
  /** HTTP status after redirects on the same site. 0 when it could not be reached. */
  status: number
  html: string
  robotsHeader?: string | null
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', pound: '£', ndash: '–' }

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => safeChar(parseInt(h, 16), m))
    .replace(/&#(\d+);/g, (m, d) => safeChar(Number(d), m))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[String(n).toLowerCase()] ?? m)
}
function safeChar(code: number, fallback: string): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback
}
const plain = (s: string) => s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()

/** Text a visitor or Google would read: title and description plus the page with its tags taken out. */
export function readableText(html: string): string {
  const meta = [...html.matchAll(/<meta\b[^>]*\bcontent="([^"]*)"[^>]*>/gi)].map((m) => m[1]).join(' ')
  const body = html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:a|b|strong|em|i|span|mark|u|small)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
  return plain(decode(`${meta} ${body}`))
}

export type PageHealth = { ok: true } | { ok: false; kind: 'broken' | 'unreachable'; why: string }

export function pageHealth(page: PageSnapshot): PageHealth {
  if (page.status === 0 || page.status === 401 || page.status === 403 || page.status === 429) {
    return { ok: false, kind: 'unreachable', why: page.status ? `the site refused the check (${page.status})` : 'the site could not be reached' }
  }
  if (page.status !== 200) return { ok: false, kind: 'broken', why: `the page answers ${page.status}` }
  if (/<meta\b(?=[^>]*\bname="(?:robots|googlebot)")[^>]*\bcontent="[^"]*noindex/i.test(page.html) || /noindex/i.test(page.robotsHeader ?? '')) {
    return { ok: false, kind: 'broken', why: 'the page tells Google not to list it' }
  }
  if (!/<title>[^<]+<\/title>/i.test(page.html)) return { ok: false, kind: 'broken', why: 'the page has no title' }
  if (!/<h1\b/i.test(page.html)) return { ok: false, kind: 'broken', why: 'the page has no main heading' }
  return { ok: true }
}

export type LiveVerdict = { result: 'ok' } | { result: 'broken' | 'unreachable' | 'not_showing'; why: string }

/** Compares the live page and homepage now with what the change should show. */
export function judgeLive(page: PageSnapshot, home: PageSnapshot, expect: string[]): LiveVerdict {
  for (const [label, snap] of [['', page], ['homepage: ', home]] as const) {
    const h = pageHealth(snap)
    if (!h.ok) return { result: h.kind, why: `${label}${h.why}` }
  }
  const text = readableText(page.html)
  const missing = expect.find((e) => !text.includes(plain(decode(e))))
  if (missing) return { result: 'not_showing', why: `the live page does not show "${missing.slice(0, 80)}" yet` }
  return { result: 'ok' }
}

/** One blog edit on trailheadholdings.uk, which lives in the database, not the repo. */
export interface BlogChange {
  slug: string
  set: { title?: string; excerpt?: string }
  replace: Array<{ find: string; with: string }>
}

export function parseBlogChange(raw: unknown): BlogChange | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.slug !== 'string' || !/^[a-z0-9-]+$/.test(r.slug)) return null
  const s = (r.set && typeof r.set === 'object' ? r.set : {}) as Record<string, unknown>
  const set: BlogChange['set'] = {}
  if (typeof s.title === 'string' && s.title.trim()) set.title = s.title.trim()
  if (typeof s.excerpt === 'string' && s.excerpt.trim()) set.excerpt = s.excerpt.trim()
  const replace = (Array.isArray(r.replace) ? r.replace : []).filter(
    (x): x is { find: string; with: string } => !!x && typeof x.find === 'string' && x.find.length > 0 && typeof x.with === 'string'
  )
  if (!set.title && !set.excerpt && replace.length === 0) return null
  return { slug: r.slug, set, replace }
}

export interface BlogText {
  title: string
  excerpt: string | null
  body: string
}

/** Applies a blog edit. Each find must be there exactly once, so an edit never lands in the wrong place. */
export function applyBlogChange(post: BlogText, change: BlogChange): { ok: true; post: BlogText } | { ok: false; why: string } {
  let body = post.body
  for (const r of change.replace) {
    const first = body.indexOf(r.find)
    if (first === -1) return { ok: false, why: `The post no longer contains "${r.find.slice(0, 60)}".` }
    if (body.indexOf(r.find, first + 1) !== -1) return { ok: false, why: `"${r.find.slice(0, 60)}" is in the post more than once.` }
    body = body.slice(0, first) + r.with + body.slice(first + r.find.length)
  }
  return { ok: true, post: { title: change.set.title ?? post.title, excerpt: change.set.excerpt ?? post.excerpt, body } }
}

/** Blog edits follow the same rule on prices and claims. */
export function blogProblem(before: BlogText, after: BlogText): string | null {
  const flat = (p: BlogText) => [p.title, p.excerpt ?? '', p.body].join('\n')
  return claimProblem(flat(after), flat(before))
}
