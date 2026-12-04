// Writes a parsed statement into the bank feed and links it to what is
// already in the books. Runs as the signed-in admin, under RLS.

import { applyBankRules } from '@/lib/bank/bulk'
import type { SupabaseClient } from '@supabase/supabase-js'
import { planLinks, toBankRows, type LinkExpense, type LinkPayment, type LinkTx, type ParsedStatement } from './statement'

export interface ImportSummary {
  bank: string
  lines: number
  added: number
  alreadyThere: number
  from: string | null
  to: string | null
  matchedToInvoices: number
  matchedToExpenses: number
  internal: number
  toReviewIn: number
  toReviewOut: number
}

interface FeedRow {
  id: string
  external_id: string
  direction: 'in' | 'out'
  amount: number
  currency: string
  bill_amount: number | null
  bill_currency: string | null
  occurred_at: string
  description: string | null
  reference: string | null
}

export async function importStatement(supabase: SupabaseClient, statement: ParsedStatement): Promise<ImportSummary> {
  const rows = toBankRows(statement)
  if (rows.length === 0) throw new Error('No transactions found in this file.')
  const account = rows[0].account_external_id
  const dates = rows.map((r) => r.occurred_at.slice(0, 10)).sort()

  // A statement account has no live balance, so it is stored as inactive and
  // kept off the cash position.
  const { error: accountError } = await supabase.from('bank_accounts').upsert(
    {
      provider: statement.provider,
      external_id: account,
      name: `${statement.bankName} (statements)`,
      currency: statement.currency,
      balance: statement.closingBalance ?? 0,
      state: 'inactive',
      synced_at: new Date().toISOString(),
    },
    { onConflict: 'provider,external_id' }
  )
  if (accountError) throw new Error(`Could not save the account: ${accountError.message}`)

  // Rows already imported are left exactly as they are, review decisions included.
  let added = 0
  for (let i = 0; i < rows.length; i += 200) {
    const { data, error } = await supabase
      .from('bank_transactions')
      .upsert(rows.slice(i, i + 200), { onConflict: 'provider,external_id,leg_id', ignoreDuplicates: true })
      .select('id')
    if (error) throw new Error(`Could not save the transactions: ${error.message}`)
    added += data?.length ?? 0
  }

  const { data: feed, error: feedError } = await supabase
    .from('bank_transactions')
    .select('id, external_id, direction, amount, currency, bill_amount, bill_currency, occurred_at, description, reference')
    .eq('provider', statement.provider)
    .eq('review_status', 'new')
    .eq('internal', false)
    .limit(5000)
  if (feedError) throw new Error(feedError.message)
  const open = (feed ?? []) as FeedRow[]

  const [{ data: payments }, { data: expenses }] = await Promise.all([
    supabase
      .from('invoice_payments')
      .select('id, invoice_id, paid_on, amount, currency, invoices(invoice_number)')
      .is('bank_transaction_id', null)
      .neq('method', 'card')
      .limit(5000),
    supabase.from('expenses').select('id, date, amount, currency, description').is('bank_transaction_id', null).limit(10000),
  ])

  const txs: LinkTx[] = open.map((r) => ({
    key: r.id,
    direction: r.direction,
    amount: Number(r.amount),
    currency: r.currency,
    bill_amount: r.bill_amount == null ? null : Number(r.bill_amount),
    bill_currency: r.bill_currency,
    date: r.occurred_at.slice(0, 10),
    text: `${r.reference ?? ''} ${r.description ?? ''}`,
  }))
  type PaymentRow = { id: string; invoice_id: string; paid_on: string; amount: number; currency: string; invoices: { invoice_number: string } | { invoice_number: string }[] | null }
  const linkPayments: LinkPayment[] = ((payments ?? []) as unknown as PaymentRow[]).map((p) => ({
    id: p.id,
    invoice_id: p.invoice_id,
    invoice_number: (Array.isArray(p.invoices) ? p.invoices[0] : p.invoices)?.invoice_number ?? '',
    paid_on: p.paid_on,
    amount: Number(p.amount),
    currency: p.currency,
  }))
  const linkExpenses: LinkExpense[] = ((expenses ?? []) as Array<LinkExpense & { amount: number | string }>).map((e) => ({
    ...e,
    amount: Number(e.amount),
  }))

  const plan = planLinks(txs, linkPayments, linkExpenses)
  const now = new Date().toISOString()
  for (const link of plan.payments) {
    const { error } = await supabase.from('invoice_payments').update({ bank_transaction_id: link.txKey }).eq('id', link.paymentId).is('bank_transaction_id', null)
    if (error) continue
    await supabase
      .from('bank_transactions')
      .update({ review_status: 'matched', invoice_id: link.invoiceId, review_note: `Linked to the payment already recorded on ${link.invoiceNumber}.`, reviewed_at: now })
      .eq('id', link.txKey)
  }
  for (const link of plan.expenses) {
    const { error } = await supabase.from('expenses').update({ bank_transaction_id: link.txKey }).eq('id', link.expenseId).is('bank_transaction_id', null)
    if (error) continue
    await supabase
      .from('bank_transactions')
      .update({ review_status: 'expensed', expense_id: link.expenseId, review_note: 'Linked to an expense already recorded.', reviewed_at: now })
      .eq('id', link.txKey)
  }

  // Saved rules code what they recognise among the rest.
  await applyBankRules(supabase)

  const linked = new Set([...plan.payments.map((p) => p.txKey), ...plan.expenses.map((e) => e.txKey)])
  const left = open.filter((r) => !linked.has(r.id))
  return {
    bank: statement.bankName,
    lines: rows.length,
    added,
    alreadyThere: rows.length - added,
    from: dates[0] ?? null,
    to: dates[dates.length - 1] ?? null,
    matchedToInvoices: plan.payments.length,
    matchedToExpenses: plan.expenses.length,
    internal: rows.filter((r) => r.internal).length,
    toReviewIn: left.filter((r) => r.direction === 'in').length,
    toReviewOut: left.filter((r) => r.direction === 'out').length,
  }
}
