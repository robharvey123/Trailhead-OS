// Supplier payments queued as Revolut payment drafts. Server only.
//
// Nothing here sends money. A draft sits in the Revolut app until the owner
// approves it there; this module creates drafts, reads their state back, and
// deletes drafts that have not been sent.

import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { roundMoney, type Payee, type SupplierPayment, type SupplierPaymentStatus } from '@/lib/types'
import {
  RevolutError,
  createCounterparty,
  createPaymentDraft,
  deletePaymentDraft,
  getPaymentDraft,
  listCounterparties,
  type NewCounterparty,
  type RevolutCounterparty,
  type RevolutPaymentDraft,
} from './client'

const SELECT =
  'id, payee_name, counterparty_id, counterparty_account_id, source_account_id, amount, currency, reference, note, scheduled_for, draft_id, status, status_detail, status_checked_at, created_at'

const OPEN_STATUSES: SupplierPaymentStatus[] = ['awaiting_approval', 'processing']

function mapRow(row: SupplierPayment): SupplierPayment {
  return { ...row, amount: Number(row.amount) }
}

// ── Pure helpers (tested) ───────────────────────────────────────────────────

function lastFour(value: string | undefined): string | null {
  const digits = (value ?? '').replace(/\s+/g, '')
  return digits.length >= 4 ? `ending ${digits.slice(-4)}` : null
}

/** Flatten counterparties to one row per payable account. Full account numbers never leave the server. */
export function toPayees(counterparties: RevolutCounterparty[]): Payee[] {
  const out: Payee[] = []
  for (const c of counterparties) {
    const name = c.name?.trim() || 'Unnamed payee'
    const accounts = c.accounts ?? []
    if (accounts.length === 0) {
      // Revolut-to-Revolut payees have no external account.
      out.push({ counterparty_id: c.id, account_id: null, name, currency: null, hint: 'Revolut account' })
      continue
    }
    for (const a of accounts) {
      out.push({
        counterparty_id: c.id,
        account_id: a.id,
        name,
        currency: a.currency ? a.currency.toUpperCase() : null,
        hint: a.type === 'revolut' ? 'Revolut account' : lastFour(a.account_no ?? a.iban),
      })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** Map a Revolut draft payment state to ours. Unknown states stay awaiting approval. */
export function draftStatus(state: string | undefined): SupplierPaymentStatus {
  switch ((state ?? '').toUpperCase()) {
    case 'PENDING':
      return 'processing'
    case 'COMPLETED':
      return 'paid'
    case 'FAILED':
    case 'DECLINED':
    case 'REVERTED':
      return 'failed'
    case 'CANCELLED':
    case 'DELETED':
      return 'cancelled'
    default:
      return 'awaiting_approval'
  }
}

export type NewPayeeInput = {
  kind: 'company' | 'individual'
  name: string
  currency: string
  sort_code?: string
  account_no?: string
  iban?: string
  bic?: string
}

/** Validate and shape a new payee for the Revolut API. Throws with a message fit for the UI. */
export function buildCounterparty(input: NewPayeeInput): NewCounterparty {
  const name = input.name.trim().replace(/\s+/g, ' ')
  if (name.length < 2) throw new Error('Enter the payee name.')
  const currency = input.currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Choose a currency.')

  const identity: Pick<NewCounterparty, 'company_name' | 'individual_name'> = {}
  if (input.kind === 'individual') {
    const parts = name.split(' ')
    if (parts.length < 2) throw new Error('Enter the first and last name of the person.')
    identity.individual_name = { first_name: parts.slice(0, -1).join(' '), last_name: parts[parts.length - 1] }
  } else {
    identity.company_name = name
  }

  const iban = (input.iban ?? '').replace(/\s+/g, '').toUpperCase()
  if (iban) {
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) throw new Error('That IBAN does not look right.')
    const bic = (input.bic ?? '').replace(/\s+/g, '').toUpperCase()
    if (bic && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(bic)) throw new Error('That BIC does not look right.')
    return { ...identity, bank_country: iban.slice(0, 2), currency, iban, ...(bic ? { bic } : {}) }
  }

  const sortCode = (input.sort_code ?? '').replace(/[^0-9]/g, '')
  const accountNo = (input.account_no ?? '').replace(/[^0-9]/g, '')
  if (currency !== 'GBP') throw new Error('Enter an IBAN for payees outside GBP.')
  if (sortCode.length !== 6) throw new Error('The sort code needs 6 digits.')
  if (accountNo.length !== 8) throw new Error('The account number needs 8 digits.')
  return { ...identity, bank_country: 'GB', currency, sort_code: sortCode, account_no: accountNo }
}

export type NewPaymentInput = {
  counterparty_id: string
  counterparty_account_id?: string | null
  payee_name: string
  amount: number
  currency: string
  reference: string
  note?: string | null
  scheduled_for?: string | null
}

/** Validate a payment before anything is sent to Revolut. `today` is YYYY-MM-DD. */
export function validatePayment(input: NewPaymentInput, today: string): NewPaymentInput {
  const amount = roundMoney(Number(input.amount))
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount above zero.')
  const currency = (input.currency ?? '').trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Choose a currency.')
  const reference = (input.reference ?? '').trim()
  if (!reference) throw new Error('Enter a payment reference.')
  if (reference.length > 100) throw new Error('Keep the reference under 100 characters.')
  if (!input.counterparty_id) throw new Error('Choose who to pay.')
  const payeeName = (input.payee_name ?? '').trim()
  if (!payeeName) throw new Error('Choose who to pay.')
  const scheduled = input.scheduled_for?.trim() || null
  if (scheduled) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduled)) throw new Error('The payment date is not valid.')
    if (scheduled <= today) throw new Error('A scheduled date has to be in the future. Leave it blank to pay on approval.')
  }
  return {
    counterparty_id: input.counterparty_id,
    counterparty_account_id: input.counterparty_account_id || null,
    payee_name: payeeName,
    amount,
    currency,
    reference,
    note: input.note?.trim() || null,
    scheduled_for: scheduled,
  }
}

// ── Revolut calls ───────────────────────────────────────────────────────────

export async function listPayees(): Promise<Payee[]> {
  return toPayees(await listCounterparties())
}

export async function addPayee(input: NewPayeeInput): Promise<Payee[]> {
  const created = await createCounterparty(buildCounterparty(input))
  return toPayees([created])
}

export async function listSupplierPayments(supabase: SupabaseClient, limit = 100): Promise<SupplierPayment[]> {
  const { data, error } = await supabase
    .from('supplier_payments')
    .select(SELECT)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(error.message || 'Failed to load payments')
  return ((data ?? []) as SupplierPayment[]).map(mapRow)
}

/**
 * Create the draft in Revolut, then record it. The source account is the
 * synced Revolut account in the payment currency with the largest balance.
 */
export async function queueSupplierPayment(raw: NewPaymentInput, userId: string | null): Promise<SupplierPayment> {
  const input = validatePayment(raw, new Date().toISOString().slice(0, 10))
  const admin = createAdminClient()

  const { data: accounts, error: accErr } = await admin
    .from('bank_accounts')
    .select('external_id, balance, state')
    .eq('provider', 'revolut')
    .eq('currency', input.currency)
    .order('balance', { ascending: false })
  if (accErr) throw new Error(accErr.message)
  const source = ((accounts ?? []) as Array<{ external_id: string; state: string | null }>).find(
    (a) => !a.state || a.state === 'active'
  )
  if (!source) throw new Error(`No Revolut ${input.currency} account found. Run a sync from Settings first.`)

  const draft = await createPaymentDraft({
    title: `${input.payee_name}: ${input.reference}`.slice(0, 100),
    ...(input.scheduled_for ? { schedule_for: input.scheduled_for } : {}),
    payments: [
      {
        account_id: source.external_id,
        receiver: {
          counterparty_id: input.counterparty_id,
          ...(input.counterparty_account_id ? { account_id: input.counterparty_account_id } : {}),
        },
        amount: input.amount,
        currency: input.currency,
        reference: input.reference,
      },
    ],
  })

  const { data, error } = await admin
    .from('supplier_payments')
    .insert({
      payee_name: input.payee_name,
      counterparty_id: input.counterparty_id,
      counterparty_account_id: input.counterparty_account_id,
      source_account_id: source.external_id,
      amount: input.amount,
      currency: input.currency,
      reference: input.reference,
      note: input.note,
      scheduled_for: input.scheduled_for,
      draft_id: draft.id,
      created_by: userId,
    })
    .select(SELECT)
    .single<SupplierPayment>()
  if (error || !data) {
    // Do not leave a draft in Revolut that the OS has no record of.
    await deletePaymentDraft(draft.id).catch(() => undefined)
    throw new Error(error?.message || 'Failed to record the payment')
  }
  return mapRow(data)
}

function readDraft(draft: RevolutPaymentDraft): { status: SupplierPaymentStatus; detail: string | null; paymentId: string | null } {
  const payment = draft.payments?.[0]
  if (!payment) return { status: 'cancelled', detail: 'Removed from the draft in Revolut.', paymentId: null }
  return {
    status: draftStatus(payment.state),
    detail: payment.error_message || payment.reason || null,
    paymentId: payment.id,
  }
}

/** Read one payment's draft back from Revolut and store its state. */
export async function refreshSupplierPayment(id: string): Promise<SupplierPayment> {
  const admin = createAdminClient()
  const { data: row, error } = await admin.from('supplier_payments').select(SELECT).eq('id', id).maybeSingle<SupplierPayment>()
  if (error) throw new Error(error.message)
  if (!row) throw new Error('Payment not found')
  if (!OPEN_STATUSES.includes(row.status)) return mapRow(row)

  let next: ReturnType<typeof readDraft>
  try {
    next = readDraft(await getPaymentDraft(row.draft_id))
  } catch (err) {
    if (err instanceof RevolutError && err.status === 404) {
      next = { status: 'cancelled', detail: 'Draft deleted in Revolut.', paymentId: null }
    } else {
      throw err
    }
  }

  const { data: updated, error: upErr } = await admin
    .from('supplier_payments')
    .update({
      status: next.status,
      status_detail: next.detail,
      draft_payment_id: next.paymentId,
      status_checked_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select(SELECT)
    .single<SupplierPayment>()
  if (upErr || !updated) throw new Error(upErr?.message || 'Failed to update the payment')
  return mapRow(updated)
}

/** Refresh every payment still open. Called from the bank sync; one failure does not stop the rest. */
export async function refreshOpenSupplierPayments(): Promise<number> {
  const admin = createAdminClient()
  const { data, error } = await admin.from('supplier_payments').select('id, status').in('status', OPEN_STATUSES).limit(50)
  // The table may not exist yet if the migration has not been run.
  if (error) return 0
  let changed = 0
  for (const row of (data ?? []) as Array<{ id: string; status: SupplierPaymentStatus }>) {
    try {
      const updated = await refreshSupplierPayment(row.id)
      if (updated.status !== row.status) changed += 1
    } catch {
      // Left for the next sync.
    }
  }
  return changed
}

/** Delete a draft that has not been approved yet. */
export async function cancelSupplierPayment(id: string): Promise<SupplierPayment> {
  const current = await refreshSupplierPayment(id)
  if (current.status !== 'awaiting_approval') {
    if (current.status === 'cancelled') return current
    throw new Error('This payment has already been approved in Revolut and cannot be cancelled here.')
  }
  try {
    await deletePaymentDraft(current.draft_id)
  } catch (err) {
    if (!(err instanceof RevolutError && err.status === 404)) throw err
  }
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('supplier_payments')
    .update({ status: 'cancelled', status_detail: 'Cancelled from Trailhead OS.', status_checked_at: new Date().toISOString() })
    .eq('id', id)
    .select(SELECT)
    .single<SupplierPayment>()
  if (error || !data) throw new Error(error?.message || 'Failed to update the payment')
  return mapRow(data)
}
