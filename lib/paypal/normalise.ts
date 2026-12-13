// Pure mapping from PayPal Transaction Search rows to bank_transactions rows.
// No IO.
//
// A PayPal balance is a bank account in Books, one per currency. The ledger
// already handles the rest:
//   - Money received: the gross goes in, PayPal's fee is the line's fee, which
//     posts Dr 6800 Bank charges, Cr the PayPal account.
//   - Withdrawals to the bank, money added from the bank and currency
//     conversions are internal: they post through 1290 Transfers between own
//     accounts, never income or cost.

import { suggestAccount } from '@/lib/revolut/normalise'
import type { PayPalTransactionDetail } from './client'

export const PAYPAL_PROVIDER = 'paypal'

export interface PayPalBankRow {
  provider: 'paypal'
  external_id: string
  leg_id: string
  account_external_id: string
  type: string
  state: string
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  bill_amount: null
  bill_currency: null
  description: string | null
  reference: string | null
  merchant_name: string | null
  merchant_category_code: string | null
  counterparty_type: string | null
  internal: boolean
  occurred_at: string
  completed_at: string | null
  suggested_account_code: string | null
  raw: PayPalTransactionDetail
}

/** bank_accounts.external_id for a PayPal currency balance. */
export function paypalAccountId(currency: string): string {
  return `paypal:${currency.toUpperCase()}`
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * PayPal event codes, by family (first three characters).
 * https://developer.paypal.com/docs/transaction-search/transaction-event-codes/
 */
export function classifyEvent(code: string | undefined): { type: string; internal: boolean } {
  const family = (code ?? '').slice(0, 3)
  switch (family) {
    case 'T00':
      return { type: 'payment', internal: false }
    case 'T01':
      return { type: 'fee', internal: false }
    case 'T02':
      return { type: 'exchange', internal: true }
    case 'T03':
      return { type: 'bank_deposit', internal: true }
    case 'T04':
      return { type: 'withdrawal', internal: true }
    case 'T05':
    case 'T06':
      return { type: 'card_payment', internal: false }
    case 'T11':
      return { type: 'refund', internal: false }
    case 'T12':
      return { type: 'adjustment', internal: false }
    case 'T22':
      // Transfers between the PayPal balance and a PayPal savings or own account.
      return { type: 'transfer', internal: true }
    default:
      return { type: 'other', internal: false }
  }
}

/** PayPal status letter to the states the feed and ledger use. */
export function mapStatus(status: string | undefined): string {
  switch ((status ?? '').toUpperCase()) {
    case 'S':
    case 'F': // partially refunded: the payment itself completed
      return 'completed'
    case 'P':
      return 'pending'
    case 'V':
      return 'reverted'
    case 'D':
      return 'declined'
    default:
      return 'pending'
  }
}

function payerName(tx: PayPalTransactionDetail): string | null {
  const n = tx.payer_info?.payer_name
  const full = n?.alternate_full_name?.trim() || [n?.given_name, n?.surname].filter(Boolean).join(' ').trim()
  return full || tx.shipping_info?.name?.trim() || null
}

/** One bank_transactions row, or null for rows that carry no money. */
export function normalisePayPalTransaction(tx: PayPalTransactionDetail): PayPalBankRow | null {
  const info = tx.transaction_info
  const value = Number(info.transaction_amount?.value ?? NaN)
  const currency = info.transaction_amount?.currency_code?.toUpperCase()
  if (!info.transaction_id || !currency || !Number.isFinite(value) || value === 0) return null

  const { type, internal } = classifyEvent(info.transaction_event_code)
  const direction: 'in' | 'out' = value >= 0 ? 'in' : 'out'
  // A standalone fee row carries its amount as the transaction, not as a fee.
  const fee = type === 'fee' ? 0 : round2(Math.abs(Number(info.fee_amount?.value ?? 0)) || 0)
  const name = payerName(tx)
  const item = tx.cart_info?.item_details?.[0]?.item_name?.trim() || null
  const subject = info.transaction_subject?.trim() || info.transaction_note?.trim() || item
  const description =
    type === 'withdrawal'
      ? 'Withdrawal from PayPal to bank'
      : type === 'bank_deposit'
        ? 'Money added to PayPal from bank'
        : type === 'exchange'
          ? 'PayPal currency conversion'
          : type === 'fee'
            ? subject || 'PayPal fee'
            : subject || name || 'PayPal payment'
  const occurred = info.transaction_initiation_date ?? info.transaction_updated_date ?? new Date().toISOString()
  const state = mapStatus(info.transaction_status)

  return {
    provider: PAYPAL_PROVIDER,
    external_id: info.transaction_id,
    leg_id: 'paypal',
    account_external_id: paypalAccountId(currency),
    type,
    state,
    direction,
    amount: round2(Math.abs(value)),
    fee,
    currency,
    bill_amount: null,
    bill_currency: null,
    description,
    reference: info.invoice_id?.trim() || info.custom_field?.trim() || null,
    merchant_name: internal ? null : name,
    merchant_category_code: null,
    counterparty_type: tx.payer_info?.email_address ? 'paypal' : null,
    internal,
    occurred_at: new Date(occurred).toISOString(),
    completed_at: state === 'completed' ? new Date(info.transaction_updated_date ?? occurred).toISOString() : null,
    suggested_account_code: direction === 'out' && !internal ? (type === 'fee' ? '6800' : suggestAccount(null, `${name ?? ''} ${subject ?? ''}`, type)) : null,
    raw: tx,
  }
}

/**
 * The bank line on the other side of a move between PayPal and the bank:
 * same amount and currency, opposite direction, mentions PayPal, within a
 * week after the PayPal side. Returns the candidate's id or null.
 */
export function findTransferPair<T extends { id: string; direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string; text: string }>(
  paypalLine: { direction: 'in' | 'out'; amount: number; currency: string; occurred_at: string },
  candidates: T[],
  taken: Set<string> = new Set()
): string | null {
  const start = new Date(paypalLine.occurred_at).getTime() - 86400000
  const end = start + 8 * 86400000
  const want = paypalLine.direction === 'out' ? 'in' : 'out'
  const match = candidates
    .filter(
      (c) =>
        !taken.has(c.id) &&
        c.direction === want &&
        c.currency === paypalLine.currency &&
        Math.abs(c.amount - paypalLine.amount) < 0.005 &&
        /pay\s?pal/i.test(c.text) &&
        new Date(c.occurred_at).getTime() >= start &&
        new Date(c.occurred_at).getTime() <= end
    )
    .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))[0]
  return match?.id ?? null
}
