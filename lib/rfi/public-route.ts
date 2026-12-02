import { clientIp, rateLimit } from '@/lib/rate-limit'
import { inactiveLinkResponse, publicJson } from '@/lib/rfi/http'
import { loadLiveRequest } from '@/lib/rfi/public'
import { hashIp, hashRfiToken, isRfiToken } from '@/lib/rfi/token'

/**
 * Gate shared by every /api/rfi-link/{token}/* handler: rate limit per token
 * and per IP, then the full token check. Returns either the live request or the
 * response to send.
 */
export type RateKind = 'save' | 'upload' | 'submit'

const LIMITS: Record<RateKind, number> = { save: 60, upload: 10, submit: 10 }

export async function gatePublic(request: Request, token: string, kind: RateKind) {
  const ip = clientIp(request)
  const tokenKey = isRfiToken(token) ? hashRfiToken(token).slice(0, 24) : 'bad'
  const limit = LIMITS[kind]
  const byToken = rateLimit(`rfi:${kind}:t:${tokenKey}`, limit, 60_000)
  const byIp = rateLimit(`rfi:${kind}:ip:${ip}`, limit, 60_000)
  if (!byToken.ok || !byIp.ok) {
    const retry = Math.max(byToken.retryAfter, byIp.retryAfter)
    return {
      response: publicJson(
        { error: 'Too many saves in a short time. Please wait a moment and try again.', code: 'rate_limited' },
        { status: 429, headers: { 'Retry-After': String(retry) } }
      ),
      live: null,
      ipHash: '',
    } as const
  }
  const live = await loadLiveRequest(token)
  if (!live) return { response: inactiveLinkResponse(), live: null, ipHash: '' } as const
  return { response: null, live, ipHash: hashIp(ip) } as const
}
