import { createPrivateKey, sign } from 'crypto'
import type { EbAccount, EbBalance, EbTransaction } from './core'

// Enable Banking (api.enablebanking.com): read-only Open Banking for UK and
// EU banks. Used in restricted production mode, which is free and only reads
// accounts Rob links himself. No payment scopes are ever requested.
//
// Auth: every call carries a short-lived RS256 JWT signed with the private key
// generated when the application was registered. kid = the application id.
//   ENABLE_BANKING_APP_ID       application id (a UUID)
//   ENABLE_BANKING_PRIVATE_KEY  the .pem from registration (\n escapes accepted)

const BASE = 'https://api.enablebanking.com'

export function enableBankingConfigured(): boolean {
  return Boolean(process.env.ENABLE_BANKING_APP_ID && process.env.ENABLE_BANKING_PRIVATE_KEY)
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url')

/** RS256 JWT for one hour. Exported for tests. */
export function enableBankingJwt(appId: string, privateKeyPem: string, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId }))
  const body = b64url(JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now, exp: now + 3600 }))
  const key = createPrivateKey(privateKeyPem.replace(/\\n/g, '\n'))
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${body}`), key)
  return `${header}.${body}.${b64url(signature)}`
}

export class EnableBankingError extends Error {
  constructor(message: string, public status: number, public code: string | null) {
    super(message)
  }
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const appId = process.env.ENABLE_BANKING_APP_ID
  const pem = process.env.ENABLE_BANKING_PRIVATE_KEY
  if (!appId || !pem) throw new EnableBankingError('Enable Banking is not set up. Add ENABLE_BANKING_APP_ID and ENABLE_BANKING_PRIVATE_KEY.', 0, null)
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${enableBankingJwt(appId, pem)}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {}
  if (!res.ok) {
    const j = (json ?? {}) as { message?: string; error?: string; detail?: unknown }
    const code = typeof j.error === 'string' ? j.error : null
    const msg = typeof j.message === 'string' ? j.message : `HTTP ${res.status}`
    throw new EnableBankingError(friendly(code, msg, res.status), res.status, code)
  }
  return json as T
}

function friendly(code: string | null, message: string, status: number): string {
  if (code === 'ASPSP_RATE_LIMIT_EXCEEDED') return 'The bank allows about four reads a day without you present. It will catch up at the next scheduled sync.'
  if (code === 'EXPIRED_SESSION' || code === 'CLOSED_SESSION' || code === 'REVOKED_SESSION') return 'The bank consent has ended. Press Renew to reconnect.'
  if (status === 401) return 'Enable Banking rejected the key. Check ENABLE_BANKING_APP_ID matches the private key.'
  return `Enable Banking: ${message}`
}

export interface Aspsp { name: string; country: string; logo?: string | null; maximum_consent_validity?: number | null; psu_types?: string[] | null }

/** Banks available in a country for personal accounts, A to Z. */
export async function listBanks(country = 'GB'): Promise<Aspsp[]> {
  const res = await call<{ aspsps?: Aspsp[] }>('GET', `/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`)
  return (res.aspsps ?? []).filter((a) => !a.psu_types || a.psu_types.includes('personal')).sort((a, b) => a.name.localeCompare(b.name))
}

/** Start consent: returns the bank's sign-in URL to send Rob to. */
export async function startAuthorisation(input: { bank: string; country: string; validUntil: string; state: string; redirectUrl: string }): Promise<string> {
  const res = await call<{ url?: string }>('POST', '/auth', {
    access: { valid_until: input.validUntil },
    aspsp: { name: input.bank, country: input.country },
    state: input.state,
    redirect_url: input.redirectUrl,
    psu_type: 'personal',
  })
  if (!res.url) throw new EnableBankingError('Enable Banking did not return a bank link.', 500, null)
  return res.url
}

export interface EbSession { session_id: string; accounts: EbAccount[]; access?: { valid_until?: string } | null }

/** Swap the code from the bank redirect for a session and its accounts. */
export function createSession(code: string): Promise<EbSession> {
  return call<EbSession>('POST', '/sessions', { code })
}

export async function deleteSession(sessionId: string): Promise<void> {
  await call('DELETE', `/sessions/${encodeURIComponent(sessionId)}`).catch(() => undefined)
}

export async function getBalances(uid: string): Promise<EbBalance[]> {
  const res = await call<{ balances?: EbBalance[] }>('GET', `/accounts/${encodeURIComponent(uid)}/balances`)
  return res.balances ?? []
}

/** Every transaction since dateFrom, following continuation keys (capped at 20 pages). */
export async function getTransactions(uid: string, dateFrom: string): Promise<EbTransaction[]> {
  const out: EbTransaction[] = []
  let key: string | null = null
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ date_from: dateFrom })
    if (key) qs.set('continuation_key', key)
    const res: { transactions?: EbTransaction[]; continuation_key?: string | null } = await call('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${qs}`)
    out.push(...(res.transactions ?? []))
    key = res.continuation_key ?? null
    if (!key) break
  }
  return out
}
