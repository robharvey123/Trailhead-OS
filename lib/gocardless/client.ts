import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Minimal GoCardless API client (fetch, no SDK).
 *
 * Env:
 *   GOCARDLESS_ACCESS_TOKEN    read-write access token from the GoCardless dashboard
 *   GOCARDLESS_ENVIRONMENT     'sandbox' (default) or 'live'. Stays sandbox until Rob says go live.
 *   GOCARDLESS_WEBHOOK_SECRET  the secret of the webhook endpoint created in the dashboard
 *
 * Every write sends an Idempotency-Key. When GoCardless answers that the key
 * was already used, the existing resource is fetched and returned, so a retried
 * cron run or webhook never creates a second payment.
 */

const API_VERSION = '2015-07-06'

export function gocardlessEnvironment(): 'sandbox' | 'live' {
  return process.env.GOCARDLESS_ENVIRONMENT === 'live' ? 'live' : 'sandbox'
}

export function gocardlessConfigured(): boolean {
  return Boolean(process.env.GOCARDLESS_ACCESS_TOKEN)
}

function baseUrl(): string {
  return gocardlessEnvironment() === 'live' ? 'https://api.gocardless.com' : 'https://api-sandbox.gocardless.com'
}

export class GoCardlessError extends Error {
  status: number
  type: string | null
  reasons: string[]
  conflictingId: string | null
  constructor(message: string, status: number, body: GcErrorBody | null) {
    super(message)
    this.status = status
    this.type = body?.error?.type ?? null
    this.reasons = (body?.error?.errors ?? []).map((e) => e.reason ?? '').filter(Boolean)
    this.conflictingId = (body?.error?.errors ?? []).map((e) => e.links?.conflicting_resource_id ?? null).find(Boolean) ?? null
  }
}

interface GcErrorBody {
  error?: {
    message?: string
    type?: string
    errors?: Array<{ reason?: string; message?: string; field?: string; links?: { conflicting_resource_id?: string } }>
  }
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const token = process.env.GOCARDLESS_ACCESS_TOKEN
  if (!token) throw new Error('GoCardless is not set up. Add GOCARDLESS_ACCESS_TOKEN.')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'GoCardless-Version': API_VERSION,
    Accept: 'application/json',
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  })
  const text = await res.text()
  const json = text ? (JSON.parse(text) as unknown) : null
  if (!res.ok) {
    const err = json as GcErrorBody | null
    const detail = err?.error?.errors?.map((e) => [e.field, e.message].filter(Boolean).join(' ')).filter(Boolean).join('; ')
    throw new GoCardlessError(
      `GoCardless ${res.status}: ${err?.error?.message ?? res.statusText}${detail ? ` (${detail})` : ''}`,
      res.status,
      err
    )
  }
  return json as T
}

// ── Resources ───────────────────────────────────────────────────────────────

export interface GcBillingRequest {
  id: string
  status: string
  links?: { customer?: string; customer_bank_account?: string; mandate_request_mandate?: string }
  metadata?: Record<string, string>
}

export interface GcMandate {
  id: string
  status: string
  reference?: string
  next_possible_charge_date?: string | null
  links?: { customer?: string; customer_bank_account?: string }
  metadata?: Record<string, string>
}

export interface GcPayment {
  id: string
  amount: number
  currency: string
  status: string
  charge_date: string
  description?: string | null
  metadata?: Record<string, string>
  links?: { mandate?: string; payout?: string }
}

export interface GcPayout {
  id: string
  amount: number
  deducted_fees: number
  currency: string
  arrival_date: string | null
  reference: string | null
  status: string
}

export interface GcEvent {
  id: string
  created_at: string
  resource_type: string
  action: string
  links: Record<string, string | undefined>
  details?: { cause?: string; description?: string; reason_code?: string; origin?: string }
  metadata?: Record<string, string>
}

export interface PrefilledCustomer {
  given_name?: string
  family_name?: string
  email?: string
  company_name?: string
}

/** A Bacs mandate request plus the hosted flow the client completes. */
export async function createMandateSetup(input: {
  retainerId: string
  description: string
  redirectUri: string
  exitUri: string
  customer: PrefilledCustomer
  /** Changes whenever a fresh link is wanted (e.g. the previous one was abandoned). */
  attempt: string
}): Promise<{ billingRequestId: string; authorisationUrl: string }> {
  const br = await createOrFetch<{ billing_requests: GcBillingRequest }>(
    '/billing_requests',
    {
      billing_requests: {
        mandate_request: { scheme: 'bacs', currency: 'GBP', description: input.description.slice(0, 100) },
        metadata: { retainer_id: input.retainerId },
      },
    },
    `retainer-br-${input.retainerId}-${input.attempt}`,
    (id) => `/billing_requests/${id}`
  )
  const prefilled = Object.fromEntries(Object.entries(input.customer).filter(([, v]) => typeof v === 'string' && v.trim()))
  const flow = await request<{ billing_request_flows: { authorisation_url: string } }>('POST', '/billing_request_flows', {
    billing_request_flows: {
      redirect_uri: input.redirectUri,
      exit_uri: input.exitUri,
      links: { billing_request: br.billing_requests.id },
      ...(Object.keys(prefilled).length ? { prefilled_customer: prefilled } : {}),
    },
  })
  return { billingRequestId: br.billing_requests.id, authorisationUrl: flow.billing_request_flows.authorisation_url }
}

export async function getBillingRequest(id: string): Promise<GcBillingRequest> {
  return (await request<{ billing_requests: GcBillingRequest }>('GET', `/billing_requests/${encodeURIComponent(id)}`)).billing_requests
}

export async function getMandate(id: string): Promise<GcMandate> {
  return (await request<{ mandates: GcMandate }>('GET', `/mandates/${encodeURIComponent(id)}`)).mandates
}

export async function cancelMandate(id: string): Promise<GcMandate> {
  return (await request<{ mandates: GcMandate }>('POST', `/mandates/${encodeURIComponent(id)}/actions/cancel`, { data: {} })).mandates
}

export async function getPayment(id: string): Promise<GcPayment> {
  return (await request<{ payments: GcPayment }>('GET', `/payments/${encodeURIComponent(id)}`)).payments
}

export async function getPayout(id: string): Promise<GcPayout> {
  return (await request<{ payouts: GcPayout }>('GET', `/payouts/${encodeURIComponent(id)}`)).payouts
}

/** One collection. amountPence is an integer. chargeDate null = earliest possible. */
export async function createPayment(input: {
  mandateId: string
  amountPence: number
  chargeDate: string | null
  description: string
  invoiceId: string
  idempotencyKey: string
}): Promise<GcPayment> {
  if (!Number.isInteger(input.amountPence) || input.amountPence <= 0) throw new Error('Payment amount must be a whole number of pence above zero.')
  const res = await createOrFetch<{ payments: GcPayment }>(
    '/payments',
    {
      payments: {
        amount: input.amountPence,
        currency: 'GBP',
        ...(input.chargeDate ? { charge_date: input.chargeDate } : {}),
        description: input.description.slice(0, 100),
        metadata: { invoice_id: input.invoiceId },
        links: { mandate: input.mandateId },
      },
    },
    input.idempotencyKey,
    (id) => `/payments/${id}`
  )
  return res.payments
}

/** Ask GoCardless to collect a failed payment again. */
export async function retryPayment(id: string, chargeDate: string | null): Promise<GcPayment> {
  return (
    await request<{ payments: GcPayment }>('POST', `/payments/${encodeURIComponent(id)}/actions/retry`, {
      data: chargeDate ? { charge_date: chargeDate } : {},
    })
  ).payments
}

export async function cancelPayment(id: string): Promise<GcPayment> {
  return (await request<{ payments: GcPayment }>('POST', `/payments/${encodeURIComponent(id)}/actions/cancel`, { data: {} })).payments
}

async function createOrFetch<T>(path: string, body: unknown, key: string, fetchPath: (id: string) => string): Promise<T> {
  try {
    return await request<T>('POST', path, body, key)
  } catch (err) {
    if (err instanceof GoCardlessError && err.status === 409 && err.conflictingId) {
      return request<T>('GET', fetchPath(encodeURIComponent(err.conflictingId)))
    }
    throw err
  }
}

// ── Webhooks ────────────────────────────────────────────────────────────────

/** Webhook-Signature is the hex HMAC-SHA256 of the raw body with the endpoint secret. */
export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signature.trim(), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
