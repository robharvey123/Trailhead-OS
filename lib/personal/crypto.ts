import { createHash, createHmac, createPrivateKey, randomBytes, sign } from 'crypto'
import { mergeBalances, normaliseKrakenAsset, type ExchangeProvider, type WalletChain } from './core'

// Read-only crypto balances. Exchange keys must be created view-only (no
// trade, no withdraw); the code only ever calls balance endpoints. Wallets are
// public addresses read from free public APIs. Prices come from Coinbase's
// public exchange-rates feed, which needs no key.

export type Holding = { asset: string; quantity: number }

const TIMEOUT = 20_000

async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) })
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`)
  return JSON.parse(text) as T
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url')

// --- Coinbase (Advanced Trade / CDP key, ECDSA, View permission) ------------

/** ES256 JWT for one request, as the CDP docs specify. Exported for tests. */
export function coinbaseJwt(keyName: string, privateKeyPem: string, method: string, host: string, path: string, now = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyName, nonce: randomBytes(16).toString('hex'), typ: 'JWT' }))
  const body = b64url(JSON.stringify({ sub: keyName, iss: 'cdp', nbf: now, exp: now + 120, uri: `${method} ${host}${path}` }))
  const key = createPrivateKey(privateKeyPem)
  const sig = sign('SHA256', Buffer.from(`${header}.${body}`), { key, dsaEncoding: 'ieee-p1363' })
  return `${header}.${body}.${b64url(sig)}`
}

async function coinbaseBalances(keyName: string, pem: string): Promise<Holding[]> {
  const host = 'api.coinbase.com'
  const path = '/api/v3/brokerage/accounts'
  const rows: Holding[] = []
  let cursor = ''
  for (let page = 0; page < 10; page++) {
    const qs = `?limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const jwt = coinbaseJwt(keyName, pem, 'GET', host, path)
    const res = await getJson<{ accounts?: { currency?: string; available_balance?: { value?: string }; hold?: { value?: string } }[]; has_next?: boolean; cursor?: string }>(
      `https://${host}${path}${qs}`,
      { headers: { Authorization: `Bearer ${jwt}` } }
    )
    for (const a of res.accounts ?? []) {
      if (!a.currency) continue
      rows.push({ asset: a.currency.toUpperCase(), quantity: Number(a.available_balance?.value ?? 0) + Number(a.hold?.value ?? 0) })
    }
    if (!res.has_next || !res.cursor) break
    cursor = res.cursor
  }
  return mergeBalances(rows)
}

// --- Kraken (Query Funds permission only) -----------------------------------

/** API-Sign = base64(HMAC-SHA512(path + SHA256(nonce + body), base64decode(secret))). Exported for tests. */
export function krakenSignature(path: string, nonce: string, body: string, secretB64: string): string {
  const hash = createHash('sha256').update(nonce + body).digest()
  return createHmac('sha512', Buffer.from(secretB64, 'base64')).update(Buffer.concat([Buffer.from(path), hash])).digest('base64')
}

async function krakenBalances(key: string, secret: string): Promise<Holding[]> {
  const path = '/0/private/Balance'
  const nonce = String(Date.now() * 1000)
  const body = `nonce=${nonce}`
  const res = await getJson<{ error?: string[]; result?: Record<string, string> }>(`https://api.kraken.com${path}`, {
    method: 'POST',
    headers: { 'API-Key': key, 'API-Sign': krakenSignature(path, nonce, body, secret), 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (res.error?.length) throw new Error(`Kraken: ${res.error.join(', ')}`)
  return mergeBalances(Object.entries(res.result ?? {}).map(([code, q]) => ({ asset: normaliseKrakenAsset(code), quantity: Number(q) })))
}

// --- Binance (Enable Reading only) ------------------------------------------

export function binanceSignature(query: string, secret: string): string {
  return createHmac('sha256', secret).update(query).digest('hex')
}

async function binanceBalances(key: string, secret: string): Promise<Holding[]> {
  const query = `omitZeroBalances=true&recvWindow=10000&timestamp=${Date.now()}`
  const res = await getJson<{ balances?: { asset: string; free: string; locked: string }[] }>(
    `https://api.binance.com/api/v3/account?${query}&signature=${binanceSignature(query, secret)}`,
    { headers: { 'X-MBX-APIKEY': key } }
  )
  return mergeBalances((res.balances ?? []).map((b) => ({ asset: b.asset.toUpperCase(), quantity: Number(b.free) + Number(b.locked) })))
}

export async function exchangeBalances(provider: ExchangeProvider, key: string, secret: string): Promise<Holding[]> {
  if (provider === 'coinbase') return coinbaseBalances(key, secret)
  if (provider === 'kraken') return krakenBalances(key, secret)
  return binanceBalances(key, secret)
}

// --- Wallets ----------------------------------------------------------------

export async function walletBalance(chain: WalletChain, address: string): Promise<Holding> {
  if (chain === 'BTC') {
    const r = await getJson<{ chain_stats: { funded_txo_sum: number; spent_txo_sum: number }; mempool_stats?: { funded_txo_sum: number; spent_txo_sum: number } }>(
      `https://mempool.space/api/address/${encodeURIComponent(address)}`
    )
    const sats = r.chain_stats.funded_txo_sum - r.chain_stats.spent_txo_sum
    return { asset: 'BTC', quantity: sats / 1e8 }
  }
  if (chain === 'ETH') {
    const r = await getJson<{ result?: string; error?: { message: string } }>('https://ethereum-rpc.publicnode.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [address, 'latest'] }),
    })
    if (!r.result) throw new Error(r.error?.message ?? 'No balance returned')
    return { asset: 'ETH', quantity: Number(BigInt(r.result)) / 1e18 }
  }
  const r = await getJson<{ result?: { value: number }; error?: { message: string } }>('https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [address] }),
  })
  if (!r.result) throw new Error(r.error?.message ?? 'No balance returned')
  return { asset: 'SOL', quantity: r.result.value / 1e9 }
}

// --- Prices -----------------------------------------------------------------

/** Units of each currency or coin per 1 GBP. One call covers fiat and crypto. */
export async function ratesPerGbp(): Promise<Record<string, string>> {
  const r = await getJson<{ data?: { rates?: Record<string, string> } }>('https://api.coinbase.com/v2/exchange-rates?currency=GBP')
  return r.data?.rates ?? {}
}
