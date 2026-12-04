// Revolut Business API client. Server only.
//
// Auth is an API key from the Revolut API Console (Authorization: Bearer) plus
// an Ed25519 request signature. Production requires the signature; the sandbox
// accepts requests without it but validates it when sent, so we always sign
// when a signing key is configured.
//
// Signed message, no separators: timestamp(ms) + METHOD + path from /api +
// query (no "?") + minified JSON body. Signature is the raw 64 bytes, base64.

import { createPrivateKey, sign as cryptoSign, type KeyObject } from 'crypto'

const DEFAULT_BASE = 'https://b2b.revolut.com'

export function revolutBaseUrl(): string {
  return (process.env.REVOLUT_BASE_URL ?? DEFAULT_BASE).replace(/\/+$/, '').replace(/\/api(\/\d\.\d)?$/, '')
}

export function revolutIsSandbox(): boolean {
  return revolutBaseUrl().includes('sandbox')
}

export function revolutConfigured(): boolean {
  return Boolean(process.env.REVOLUT_API_KEY)
}

const keyCache = new Map<string, KeyObject>()

/** Parse an Ed25519 private key PEM from an env var value. Exported for the Merchant client. */
export function parseSigningKey(raw: string | undefined): KeyObject | null {
  if (!raw) return null
  // Vercel env vars often hold the PEM with literal "\n" sequences.
  const pem = raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw
  const cached = keyCache.get(pem)
  if (cached) return cached
  const key = createPrivateKey(pem)
  keyCache.set(pem, key)
  return key
}

function signingKey(): KeyObject | null {
  return parseSigningKey(process.env.REVOLUT_SIGNING_PRIVATE_KEY)
}

/** Build the string Revolut expects to be signed. Exported for tests. */
export function signingMessage(timestamp: string, method: string, pathFromApi: string, query: string, body: string): string {
  return `${timestamp}${method.toUpperCase()}${pathFromApi}${query}${body}`
}

export function signRequest(key: KeyObject, message: string): string {
  return cryptoSign(null, Buffer.from(message, 'utf8'), key).toString('base64')
}

export class RevolutError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/**
 * Call the Business API and return the raw response. `path` starts at /api,
 * e.g. /api/1.0/accounts. `query` values are URL-encoded once and signed in
 * that encoded form. Throws RevolutError on a non-2xx status.
 */
export async function revolutRequest(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  opts: { query?: Record<string, string | number | undefined>; body?: unknown; accept?: string } = {}
): Promise<Response> {
  const apiKey = process.env.REVOLUT_API_KEY
  if (!apiKey) throw new RevolutError(0, 'Revolut is not configured. Set REVOLUT_API_KEY.')

  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== '') params.set(k, String(v))
  }
  const query = params.toString()
  const body = opts.body === undefined ? '' : JSON.stringify(opts.body)
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: opts.accept ?? 'application/json' }
  if (body) headers['Content-Type'] = 'application/json'

  const key = signingKey()
  if (key) {
    const timestamp = String(Date.now())
    headers['Revolut-Api-Timestamp'] = timestamp
    headers['Revolut-Api-Signature'] = signRequest(key, signingMessage(timestamp, method, path, query, body))
  } else if (!revolutIsSandbox()) {
    throw new RevolutError(0, 'Revolut signing key missing. Set REVOLUT_SIGNING_PRIVATE_KEY.')
  }

  const res = await fetch(`${revolutBaseUrl()}${path}${query ? `?${query}` : ''}`, {
    method,
    headers,
    body: body || undefined,
    cache: 'no-store',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new RevolutError(res.status, `Revolut ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`)
  }
  return res
}

/** Call the Business API and parse the JSON response. */
export async function revolutFetch<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  opts: { query?: Record<string, string | number | undefined>; body?: unknown } = {}
): Promise<T> {
  const res = await revolutRequest(method, path, opts)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

// ── API shapes (only the fields we read) ────────────────────────────────────

export interface RevolutAccount {
  id: string
  name?: string
  balance: number
  currency: string
  state?: string
  public?: boolean
}

export interface RevolutLeg {
  leg_id: string
  account_id: string
  amount: number
  fee?: number
  currency: string
  bill_amount?: number
  bill_currency?: string
  description?: string
  balance?: number
  counterparty?: { id?: string; account_id?: string; account_type?: string }
}

export interface RevolutTransaction {
  id: string
  type: string
  state: string
  request_id?: string
  reason_code?: string
  created_at: string
  updated_at?: string
  completed_at?: string
  reference?: string
  merchant?: { name?: string; city?: string; category_code?: string; country?: string }
  legs: RevolutLeg[]
}

export function listAccounts(): Promise<RevolutAccount[]> {
  return revolutFetch<RevolutAccount[]>('GET', '/api/1.0/accounts')
}

const PAGE_SIZE = 500
const MAX_PAGES = 10

/**
 * All transactions created in [from, to), newest first. The API pages by
 * moving `to` back to the oldest created_at seen.
 */
export async function listTransactions(from: Date, to: Date = new Date()): Promise<RevolutTransaction[]> {
  const seen = new Map<string, RevolutTransaction>()
  let cursor = to
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await revolutFetch<RevolutTransaction[]>('GET', '/api/1.0/transactions', {
      query: { from: from.toISOString(), to: cursor.toISOString(), count: PAGE_SIZE },
    })
    for (const tx of batch) seen.set(tx.id, tx)
    if (batch.length < PAGE_SIZE) break
    const oldest = batch.reduce((min, tx) => (tx.created_at < min ? tx.created_at : min), batch[0].created_at)
    const next = new Date(oldest)
    if (!(next < cursor)) break
    cursor = next
  }
  return [...seen.values()]
}

export interface RevolutWebhook {
  id: string
  url: string
  events?: string[]
  signing_secret?: string
}

export function createWebhook(url: string): Promise<RevolutWebhook> {
  return revolutFetch<RevolutWebhook>('POST', '/api/2.0/webhooks', {
    body: { url, events: ['TransactionCreated', 'TransactionStateChanged'] },
  })
}

export function deleteWebhook(id: string): Promise<void> {
  return revolutFetch<void>('DELETE', `/api/2.0/webhooks/${encodeURIComponent(id)}`)
}

// ── Counterparties and payment drafts ───────────────────────────────────────
// A payment draft moves no money. It appears in the Revolut app under
// Transfers > Drafts and is only sent when the account owner approves it there.

export interface RevolutCounterpartyAccount {
  id: string
  name?: string
  currency?: string
  type?: string
  bank_country?: string
  account_no?: string
  sort_code?: string
  iban?: string
  bic?: string
}

export interface RevolutCounterparty {
  id: string
  name?: string
  state?: string
  profile_type?: string
  created_at: string
  accounts?: RevolutCounterpartyAccount[]
}

const COUNTERPARTY_PAGE = 500
const COUNTERPARTY_MAX_PAGES = 6

/** All saved counterparties, newest first. Pages by moving created_before back. */
export async function listCounterparties(): Promise<RevolutCounterparty[]> {
  const seen = new Map<string, RevolutCounterparty>()
  let createdBefore: string | undefined
  for (let page = 0; page < COUNTERPARTY_MAX_PAGES; page++) {
    const batch = await revolutFetch<RevolutCounterparty[]>('GET', '/api/1.0/counterparties', {
      query: { limit: COUNTERPARTY_PAGE, created_before: createdBefore },
    })
    for (const c of batch) seen.set(c.id, c)
    if (batch.length < COUNTERPARTY_PAGE) break
    const oldest = batch.reduce((min, c) => (c.created_at < min ? c.created_at : min), batch[0].created_at)
    if (oldest === createdBefore) break
    createdBefore = oldest
  }
  return [...seen.values()].filter((c) => c.state !== 'deleted')
}

export type NewCounterparty = {
  company_name?: string
  individual_name?: { first_name: string; last_name: string }
  bank_country: string
  currency: string
  sort_code?: string
  account_no?: string
  iban?: string
  bic?: string
}

export function createCounterparty(body: NewCounterparty): Promise<RevolutCounterparty> {
  return revolutFetch<RevolutCounterparty>('POST', '/api/1.0/counterparty', { body })
}

export interface DraftPaymentInput {
  account_id: string
  receiver: { counterparty_id: string; account_id?: string }
  amount: number
  currency: string
  reference: string
}

export interface RevolutPaymentDraft {
  scheduled_for?: string
  title?: string
  payments?: Array<{
    id: string
    state?: string
    reason?: string
    error_message?: string
    reference?: string
  }>
}

export function createPaymentDraft(body: {
  title?: string
  schedule_for?: string
  payments: DraftPaymentInput[]
}): Promise<{ id: string }> {
  return revolutFetch<{ id: string }>('POST', '/api/1.0/payment-drafts', { body })
}

export function getPaymentDraft(id: string): Promise<RevolutPaymentDraft> {
  return revolutFetch<RevolutPaymentDraft>('GET', `/api/1.0/payment-drafts/${encodeURIComponent(id)}`)
}

/** Only drafts that have not been sent can be deleted. */
export function deletePaymentDraft(id: string): Promise<void> {
  return revolutFetch<void>('DELETE', `/api/1.0/payment-drafts/${encodeURIComponent(id)}`)
}

// ── Expenses and receipts ───────────────────────────────────────────────────
// Read only. Revolut keeps an expense beside each card payment, holding the
// receipt, category and tax rate entered in the Revolut app.

export interface RevolutExpense {
  id: string
  state?: string
  transaction_type?: string
  transaction_id?: string
  description?: string
  merchant?: string
  expense_date: string
  receipt_ids?: string[]
  spent_amount?: { amount: number; currency: string }
  splits?: Array<{
    amount?: { amount?: number; currency?: string }
    category?: { id?: string; name?: string; code?: string }
    tax_rate?: { id?: string; name?: string; percentage?: number }
  }>
}

const EXPENSE_PAGE = 500
const EXPENSE_MAX_PAGES = 6

/** Expenses dated in [from, to), newest first. Pages by moving `to` back. */
export async function listExpenses(from: Date, to: Date = new Date()): Promise<RevolutExpense[]> {
  const seen = new Map<string, RevolutExpense>()
  let cursor = to
  for (let page = 0; page < EXPENSE_MAX_PAGES; page++) {
    const batch = await revolutFetch<RevolutExpense[]>('GET', '/api/1.0/expenses', {
      query: { from: from.toISOString(), to: cursor.toISOString(), count: EXPENSE_PAGE },
    })
    for (const e of batch) seen.set(e.id, e)
    if (batch.length < EXPENSE_PAGE) break
    const oldest = batch.reduce((min, e) => (e.expense_date < min ? e.expense_date : min), batch[0].expense_date)
    const next = new Date(oldest)
    if (!(next < cursor)) break
    cursor = next
  }
  return [...seen.values()]
}

/** The receipt file itself. The format depends on what was uploaded in the Revolut app. */
export async function getExpenseReceipt(expenseId: string, receiptId: string): Promise<{ bytes: Buffer; contentType: string }> {
  const res = await revolutRequest(
    'GET',
    `/api/1.0/expenses/${encodeURIComponent(expenseId)}/receipts/${encodeURIComponent(receiptId)}/content`,
    { accept: '*/*' }
  )
  return {
    bytes: Buffer.from(await res.arrayBuffer()),
    contentType: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase(),
  }
}
