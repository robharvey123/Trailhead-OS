import type { PageSnapshot } from './rules'

const sameSite = (a: string, b: string) => a.replace(/^www\./, '') === b.replace(/^www\./, '')

/**
 * Reads a live page as a visitor would, past any cached copy. Redirects are
 * followed only within the same site. Never throws: an unreachable page is
 * status 0.
 */
export async function fetchLivePage(domain: string, path: string, tag: string): Promise<PageSnapshot> {
  const host = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  try {
    let url = new URL(path, `https://${host}`)
    url.searchParams.set('live-check', tag)
    for (let hop = 0; hop < 5; hop++) {
      if (url.protocol !== 'https:' || !sameSite(url.hostname, host)) return { status: 404, html: '' }
      const res = await fetch(url, {
        redirect: 'manual',
        cache: 'no-store',
        headers: { 'User-Agent': 'TrailheadOS-LiveCheck/1.0', Accept: 'text/html' },
        signal: AbortSignal.timeout(15_000),
      })
      const next = res.headers.get('location')
      if (res.status >= 300 && res.status < 400 && next) {
        url = new URL(next, url)
        continue
      }
      return { status: res.status, html: (await res.text()).slice(0, 3_000_000), robotsHeader: res.headers.get('x-robots-tag') }
    }
    return { status: 508, html: '' }
  } catch {
    return { status: 0, html: '' }
  }
}
