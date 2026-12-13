// PayPal REST client. Server only.
//
// Auth is OAuth client credentials from a REST app at developer.paypal.com
// (PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET). PAYPAL_ENV picks the API host and
// defaults to sandbox, so nothing reaches a live account until it is set to
// "live" on purpose.

const HOSTS = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  live: 'https://api-m.paypal.com',
} as const

export type PayPalEnv = keyof typeof HOSTS

export function paypalEnv(): PayPalEnv {
  return process.env.PAYPAL_ENV?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox'
}

export function paypalIsSandbox(): boolean {
  return paypalEnv() === 'sandbox'
}

export function paypalConfigured(): boolean {
  return Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET)
}

function baseUrl(): string {
  return HOSTS[paypalEnv()]
}

let tokenCache: { key: string; token: string; expiresAt: number } | null = null

async function accessToken(): Promise<string> {
  const id = process.env.PAYPAL_CLIENT_ID
  const secret = process.env.PAYPAL_CLIENT_SECRET
  if (!id || !secret) throw new Error('PayPal is not configured. Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET.')
  const key = `${paypalEnv()}:${id}`
  if (tokenCache && tokenCache.key === key && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token

  const res = await fetch(`${baseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
    cache: 'no-store',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`PayPal sign in failed (${res.status}). Check the client ID, secret and PAYPAL_ENV. ${text.slice(0, 200)}`)
  }
  const data = (await res.json()) as { access_token: string; expires_in: number }
  tokenCache = { key, token: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 }
  return data.access_token
}

/** Issue code for a 403 on the reporting API: Transaction search not on yet. */
export const REPORTING_NOT_ENABLED = 'REPORTING_NOT_ENABLED'

/** True when PayPal has not switched Transaction search on for the app yet. */
export function isReportingNotEnabled(err: unknown): boolean {
  return err instanceof PayPalError && err.issue === REPORTING_NOT_ENABLED
}

export class PayPalError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issue: string | null
  ) {
    super(message)
  }
}

async function paypalFetch<T>(
  method: 'GET' | 'POST',
  path: string,
  opts: { body?: unknown; requestId?: string; query?: Record<string, string> } = {},
  retried = false
): Promise<T> {
  const token = await accessToken()
  const qs = opts.query ? `?${new URLSearchParams(opts.query).toString()}` : ''
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  // Makes create and capture idempotent: a retry with the same id returns the first result.
  if (opts.requestId) headers['PayPal-Request-Id'] = opts.requestId
  if (method === 'POST') headers.Prefer = 'return=representation'

  const res = await fetch(`${baseUrl()}${path}${qs}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: 'no-store',
  })
  // A token only carries the scopes the app had when it was issued. After a
  // feature such as Transaction search is ticked, sign in again once.
  if (res.status === 403 && !retried) {
    tokenCache = null
    return paypalFetch<T>(method, path, opts, true)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    if (res.status === 403 && path.startsWith('/v1/reporting/')) {
      throw new PayPalError(
        'PayPal refused the transaction report (403). Tick Transaction search on the REST app at developer.paypal.com. PayPal can take a few hours to switch it on for a live app; the hourly sync will pick it up.',
        403,
        REPORTING_NOT_ENABLED
      )
    }
    let issue: string | null = null
    try {
      const parsed = JSON.parse(text) as { name?: string; details?: Array<{ issue?: string }>; message?: string }
      issue = parsed.details?.[0]?.issue ?? parsed.name ?? null
    } catch {
      // not JSON
    }
    throw new PayPalError(`PayPal ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`, res.status, issue)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

// ── Orders (checkout) ──────────────────────────────────────────────────────

export interface PayPalMoney {
  currency_code: string
  value: string
}

export interface PayPalCapture {
  id: string
  status: string
  amount?: PayPalMoney
  create_time?: string
  update_time?: string
  seller_receivable_breakdown?: { gross_amount?: PayPalMoney; paypal_fee?: PayPalMoney; net_amount?: PayPalMoney }
}

export interface PayPalOrder {
  id: string
  status: 'CREATED' | 'SAVED' | 'APPROVED' | 'VOIDED' | 'COMPLETED' | 'PAYER_ACTION_REQUIRED' | string
  links?: Array<{ href: string; rel: string; method?: string }>
  payer?: { email_address?: string }
  purchase_units?: Array<{
    custom_id?: string
    invoice_id?: string
    amount?: PayPalMoney
    payments?: { captures?: PayPalCapture[] }
  }>
}

/** Money as PayPal wants it: a string with the currency's decimals. JPY and HUF have none. */
export function paypalAmount(amount: number, currency: string): string {
  const zeroDecimal = ['JPY', 'HUF', 'TWD'].includes(currency.toUpperCase())
  return zeroDecimal ? String(Math.round(amount)) : amount.toFixed(2)
}

export async function createOrder(input: {
  amount: number
  currency: string
  description: string
  /** Shown to the payer and in PayPal reports. Must be unique per payment on the account. */
  invoiceRef: string
  customId: string
  brandName: string
  returnUrl: string
  cancelUrl: string
  requestId: string
}): Promise<PayPalOrder> {
  return paypalFetch<PayPalOrder>('POST', '/v2/checkout/orders', {
    requestId: input.requestId,
    body: {
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: input.customId,
          custom_id: input.customId,
          invoice_id: input.invoiceRef,
          description: input.description.slice(0, 127),
          soft_descriptor: input.brandName.replace(/[^A-Za-z0-9 ]/g, '').slice(0, 22) || undefined,
          amount: { currency_code: input.currency, value: paypalAmount(input.amount, input.currency) },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: input.brandName.slice(0, 127),
            user_action: 'PAY_NOW',
            shipping_preference: 'NO_SHIPPING',
            landing_page: 'NO_PREFERENCE',
            return_url: input.returnUrl,
            cancel_url: input.cancelUrl,
          },
        },
      },
    },
  })
}

export function getOrder(orderId: string): Promise<PayPalOrder> {
  return paypalFetch<PayPalOrder>('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`)
}

export function captureOrder(orderId: string): Promise<PayPalOrder> {
  return paypalFetch<PayPalOrder>('POST', `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
    body: {},
    requestId: `capture-${orderId}`,
  })
}

/** The approve link PayPal sends the payer to. */
export function approveUrl(order: PayPalOrder): string | null {
  return order.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href ?? null
}

/** The completed capture on an order, if any. */
export function completedCapture(order: PayPalOrder): PayPalCapture | null {
  for (const unit of order.purchase_units ?? []) {
    const capture = unit.payments?.captures?.find((c) => c.status === 'COMPLETED')
    if (capture) return capture
  }
  return null
}

// ── Reporting (Transaction Search) ─────────────────────────────────────────

export interface PayPalTransactionDetail {
  transaction_info: {
    transaction_id: string
    paypal_reference_id?: string
    paypal_reference_id_type?: string
    transaction_event_code?: string
    transaction_initiation_date?: string
    transaction_updated_date?: string
    transaction_amount?: PayPalMoney
    fee_amount?: PayPalMoney
    transaction_status?: string
    transaction_subject?: string
    transaction_note?: string
    invoice_id?: string
    custom_field?: string
    bank_reference_id?: string
  }
  payer_info?: {
    email_address?: string
    payer_name?: { given_name?: string; surname?: string; alternate_full_name?: string }
  }
  shipping_info?: { name?: string }
  cart_info?: { item_details?: Array<{ item_name?: string; item_description?: string }> }
}

/** PayPal's reporting dates: ISO 8601 without milliseconds. */
function reportDate(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

const MAX_RANGE_MS = 31 * 86400000 - 1000

/** Every transaction between two dates. Searches in 31 day windows, the most PayPal allows. */
export async function listTransactions(from: Date, to: Date): Promise<PayPalTransactionDetail[]> {
  const out: PayPalTransactionDetail[] = []
  for (let start = from.getTime(); start < to.getTime(); start += MAX_RANGE_MS) {
    const end = Math.min(start + MAX_RANGE_MS, to.getTime())
    for (let page = 1; page <= 50; page += 1) {
      const res = await paypalFetch<{ transaction_details?: PayPalTransactionDetail[]; total_pages?: number }>(
        'GET',
        '/v1/reporting/transactions',
        {
          query: {
            start_date: reportDate(new Date(start)),
            end_date: reportDate(new Date(end)),
            fields: 'transaction_info,payer_info,shipping_info,cart_info',
            page_size: '500',
            page: String(page),
          },
        }
      )
      out.push(...(res.transaction_details ?? []))
      if (!res.total_pages || page >= res.total_pages) break
    }
  }
  return out
}

export interface PayPalBalance {
  currency: string
  primary?: boolean
  total_balance?: PayPalMoney
  available_balance?: PayPalMoney
}

export async function listBalances(): Promise<PayPalBalance[]> {
  const res = await paypalFetch<{ balances?: PayPalBalance[] }>('GET', '/v1/reporting/balances', {
    query: { currency_code: 'ALL' },
  })
  return res.balances ?? []
}

// ── Webhooks ───────────────────────────────────────────────────────────────

/**
 * Ask PayPal whether a webhook delivery is genuine. Needs PAYPAL_WEBHOOK_ID,
 * the id PayPal shows for the webhook on the REST app.
 */
export async function verifyWebhook(headers: Headers, event: unknown): Promise<boolean> {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID
  if (!webhookId) return false
  const get = (name: string) => headers.get(name) ?? ''
  if (!get('paypal-transmission-id') || !get('paypal-transmission-sig')) return false
  const res = await paypalFetch<{ verification_status?: string }>('POST', '/v1/notifications/verify-webhook-signature', {
    body: {
      auth_algo: get('paypal-auth-algo'),
      cert_url: get('paypal-cert-url'),
      transmission_id: get('paypal-transmission-id'),
      transmission_sig: get('paypal-transmission-sig'),
      transmission_time: get('paypal-transmission-time'),
      webhook_id: webhookId,
      webhook_event: event,
    },
  })
  return res.verification_status === 'SUCCESS'
}
