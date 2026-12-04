// Revolut Merchant API client (card payments). Server only.
//
// Separate from the Business API: its own secret key, its own base URL and a
// dated Revolut-Api-Version header. Requests are signed when a signing key is
// configured for the merchant key.

import { parseSigningKey, signRequest, signingMessage } from '@/lib/revolut/client'

const DEFAULT_BASE = 'https://merchant.revolut.com'
const DEFAULT_VERSION = '2024-09-01'

export function merchantBaseUrl(): string {
  return (process.env.REVOLUT_MERCHANT_BASE_URL ?? DEFAULT_BASE).replace(/\/+$/, '').replace(/\/api$/, '')
}

export function merchantConfigured(): boolean {
  return Boolean(process.env.REVOLUT_MERCHANT_SECRET_KEY)
}

export function merchantIsSandbox(): boolean {
  return merchantBaseUrl().includes('sandbox')
}

async function merchantFetch<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const secret = process.env.REVOLUT_MERCHANT_SECRET_KEY
  if (!secret) throw new Error('Card payments are not configured. Set REVOLUT_MERCHANT_SECRET_KEY.')
  const payload = body === undefined ? '' : JSON.stringify(body)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
    Accept: 'application/json',
    'Revolut-Api-Version': process.env.REVOLUT_MERCHANT_API_VERSION ?? DEFAULT_VERSION,
  }
  if (payload) headers['Content-Type'] = 'application/json'

  const key = parseSigningKey(process.env.REVOLUT_MERCHANT_SIGNING_PRIVATE_KEY)
  if (key) {
    const timestamp = String(Date.now())
    headers['Revolut-Api-Timestamp'] = timestamp
    headers['Revolut-Api-Signature'] = signRequest(key, signingMessage(timestamp, method, path, '', payload))
  }

  const res = await fetch(`${merchantBaseUrl()}${path}`, { method, headers, body: payload || undefined, cache: 'no-store' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Revolut Merchant ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export interface MerchantOrder {
  id: string
  token?: string
  state: string
  amount: number
  currency: string
  outstanding_amount?: number
  checkout_url?: string
  updated_at?: string
}

/** Minor units for the card schemes: two decimals for every currency we invoice in. */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100)
}

export function createOrder(input: {
  amount: number
  currency: string
  description: string
  reference: string
  email?: string | null
  redirectUrl?: string
}): Promise<MerchantOrder> {
  return merchantFetch<MerchantOrder>('POST', '/api/orders', {
    amount: toMinorUnits(input.amount),
    currency: input.currency.toUpperCase(),
    description: input.description,
    merchant_order_data: { reference: input.reference },
    ...(input.email ? { customer: { email: input.email } } : {}),
    ...(input.redirectUrl ? { redirect_url: input.redirectUrl } : {}),
  })
}

export function getOrder(orderId: string): Promise<MerchantOrder> {
  return merchantFetch<MerchantOrder>('GET', `/api/orders/${encodeURIComponent(orderId)}`)
}

export function cancelOrder(orderId: string): Promise<unknown> {
  return merchantFetch('POST', `/api/orders/${encodeURIComponent(orderId)}/cancel`)
}

export function createMerchantWebhook(url: string): Promise<{ id: string; url: string; signing_secret?: string }> {
  return merchantFetch('POST', '/api/1.0/webhooks', {
    url,
    events: ['ORDER_COMPLETED', 'ORDER_CANCELLED', 'ORDER_FAILED'],
  })
}

export function deleteMerchantWebhook(id: string): Promise<void> {
  return merchantFetch<void>('DELETE', `/api/1.0/webhooks/${encodeURIComponent(id)}`)
}
