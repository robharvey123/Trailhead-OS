// Review many bank lines at once, and the saved rules that code future lines
// the same way. Rules live in bank_rules, added by a later migration, so every
// read of that table is allowed to fail.

import type { SupabaseClient } from '@supabase/supabase-js'
import { vatCodeFromRate, vatFromGross, type VatCode } from '@/lib/books/books'
import { groupKey, type GroupableTx } from '@/lib/bank/groups'
import { DEFAULT_EXPENSE_ACCOUNT, resolveExpenseAccount } from '@/lib/books/expense-accounts'

export interface BulkInput {
  ids: string[]
  action: 'expense' | 'ignore' | 'explain'
  /**
   * The ledger account: where an 'explain' sends the lines, or the account
   * new expenses are coded to (left out, each line's suggestion is used).
   */
  ledgerCode?: string | null
  /** Null leaves the VAT treatment to the rate entered in the Revolut app, if any. */
  vatCode?: VatCode | null
  billable?: boolean
  note?: string
  /** Rules only touch settled lines: a pending card amount can still change. */
  completedOnly?: boolean
}

export interface BulkResult {
  done: number
  skipped: number
}

export interface BankRule {
  id: string
  match_key: string
  direction: 'in' | 'out'
  action: 'expense' | 'ignore' | 'explain'
  /** Legacy category name on rules saved before accounts. ledger_account_code wins. */
  category?: string | null
  vat_code: VatCode | null
  billable: boolean
  ledger_account_code?: string | null
  created_by: string
  created_at: string
}

type Row = {
  id: string
  direction: 'in' | 'out'
  amount: number
  currency: string
  reference: string | null
  description: string | null
  merchant_name: string | null
  occurred_at: string
  completed_at: string | null
  state: string | null
  review_status: string
  internal: boolean
  suggested_category: string | null
  suggested_account_code?: string | null
}

const ROW_SELECT =
  'id, direction, amount, currency, reference, description, merchant_name, occurred_at, completed_at, state, review_status, internal, suggested_category, suggested_account_code'

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** Add lines as expenses, or dismiss them. Lines already reviewed are skipped, never changed. */
export async function bulkReview(supabase: SupabaseClient, userId: string, input: BulkInput): Promise<BulkResult> {
  const ids = [...new Set(input.ids)]
  if (ids.length === 0) return { done: 0, skipped: 0 }

  const rows: Row[] = []
  for (const part of chunks(ids, 200)) {
    const { data, error } = await supabase.from('bank_transactions').select(ROW_SELECT).in('id', part)
    if (error) throw new Error(error.message)
    rows.push(...((data ?? []) as Row[]))
  }
  const open = rows.filter(
    (r) =>
      r.review_status === 'new' &&
      !r.internal &&
      (!input.completedOnly || r.state === 'completed') &&
      (input.action === 'ignore' || r.direction === 'out')
  )
  const now = new Date().toISOString()
  const note = input.note ?? null

  if (input.action === 'explain') {
    if (!input.ledgerCode) return { done: 0, skipped: ids.length }
    let done = 0
    for (const part of chunks(open.map((r) => r.id), 200)) {
      const { data, error } = await supabase
        .from('bank_transactions')
        .update({ review_status: 'explained', ledger_account_code: input.ledgerCode, reviewed_at: now, ...(note ? { review_note: note } : {}) })
        .in('id', part)
        .eq('review_status', 'new')
        .select('id')
      if (error) throw new Error(error.message)
      done += data?.length ?? 0
    }
    return { done, skipped: ids.length - done }
  }

  if (input.action === 'ignore') {
    let done = 0
    for (const part of chunks(open.map((r) => r.id), 200)) {
      const { data, error } = await supabase
        .from('bank_transactions')
        .update({ review_status: 'ignored', reviewed_at: now, ...(note ? { review_note: note } : {}) })
        .in('id', part)
        .eq('review_status', 'new')
        .select('id')
      if (error) throw new Error(error.message)
      done += data?.length ?? 0
    }
    return { done, skipped: ids.length - done }
  }

  // Receipt and tax rate from the Revolut app. Columns from a later migration,
  // so a failed read just means none.
  const extras = new Map<string, { receipt_path: string | null; tax_rate_percent: number | null }>()
  for (const part of chunks(open.map((r) => r.id), 200)) {
    const { data } = await supabase.from('bank_transactions').select('id, receipt_path, tax_rate_percent').in('id', part)
    for (const e of (data ?? []) as Array<{ id: string; receipt_path: string | null; tax_rate_percent: number | null }>) extras.set(e.id, e)
  }

  let done = 0
  for (const part of chunks(open, 100)) {
    const payload = part.map((tx) => ({
      date: (tx.completed_at ?? tx.occurred_at).slice(0, 10),
      description: tx.merchant_name || tx.description || tx.reference || 'Bank payment',
      amount: Number(tx.amount),
      currency: tx.currency,
      ledger_account_code:
        input.ledgerCode ?? tx.suggested_account_code ?? resolveExpenseAccount(tx.suggested_category) ?? DEFAULT_EXPENSE_ACCOUNT,
      billable: Boolean(input.billable),
      billed: false,
      tax_deductible: true,
      source: 'bank',
      bank_transaction_id: tx.id,
      user_id: userId,
    }))
    let created: Array<{ id: string; bank_transaction_id: string }> = []
    const { data, error } = await supabase.from('expenses').insert(payload).select('id, bank_transaction_id')
    if (!error) created = (data ?? []) as typeof created
    else {
      // One line already linked to an expense fails the whole batch, so go one by one.
      for (const row of payload) {
        const single = await supabase.from('expenses').insert(row).select('id, bank_transaction_id').maybeSingle()
        if (single.data) created.push(single.data as (typeof created)[number])
      }
    }

    const byTx = new Map(part.map((tx) => [tx.id, tx]))
    for (const batch of chunks(created, 20)) {
      await Promise.all(
        batch.map(async (expense) => {
          const tx = byTx.get(expense.bank_transaction_id)
          if (!tx) return
          const extra = extras.get(tx.id)
          if (extra?.receipt_path) await supabase.from('expenses').update({ receipt_url: extra.receipt_path }).eq('id', expense.id)
          // VAT columns come from a later migration: their own update, allowed to fail.
          const code = input.vatCode ?? (tx.currency === 'GBP' ? vatCodeFromRate(extra?.tax_rate_percent == null ? null : Number(extra.tax_rate_percent)) : null)
          if (code) {
            await supabase
              .from('expenses')
              .update({ vat_code: code, vat_amount: tx.currency === 'GBP' ? vatFromGross(Number(tx.amount), code) : 0 })
              .eq('id', expense.id)
          }
          const { error: upErr } = await supabase
            .from('bank_transactions')
            .update({ review_status: 'expensed', expense_id: expense.id, reviewed_at: now, ...(note ? { review_note: note } : {}) })
            .eq('id', tx.id)
          if (!upErr) done += 1
        })
      )
    }
  }
  return { done, skipped: ids.length - done }
}

/** Saved rules, or an empty list while the rules table does not exist yet. */
export async function listBankRules(supabase: SupabaseClient): Promise<BankRule[]> {
  const cols = 'id, match_key, direction, action, category, vat_code, billable, created_by, created_at'
  // ledger_account_code comes with the ledger migration: fall back without it.
  const withCode = await supabase.from('bank_rules').select(`${cols}, ledger_account_code`).order('match_key', { ascending: true })
  if (!withCode.error) return (withCode.data ?? []) as BankRule[]
  const { data, error } = await supabase.from('bank_rules').select(cols).order('match_key', { ascending: true })
  if (error) return []
  return (data ?? []) as BankRule[]
}

export async function saveBankRule(
  supabase: SupabaseClient,
  userId: string,
  rule: Pick<BankRule, 'match_key' | 'direction' | 'action' | 'vat_code' | 'billable' | 'ledger_account_code'>
): Promise<void> {
  const { error } = await supabase
    .from('bank_rules')
    .upsert({ ...rule, created_by: userId }, { onConflict: 'match_key,direction' })
  if (error) {
    throw new Error(
      /bank_rules|schema cache|does not exist/i.test(error.message)
        ? 'Rules need one database update first. Run bank-rules.sql in the Supabase SQL editor, then save the rule again.'
        : error.message
    )
  }
}

/**
 * Code unreviewed lines that match a saved rule. Called after every sync and
 * import. Never throws: a rule problem must not fail the feed.
 */
/**
 * Which new bank lines each saved rule claims. A rule matches on direction and
 * the line's group key (merchant/reference with numbers stripped). An expense
 * rule never claims money in, and an explain rule with no ledger account is
 * skipped rather than coding lines to nowhere. Pure.
 */
export function matchBankRules(
  rules: Pick<BankRule, 'id' | 'match_key' | 'direction' | 'action' | 'ledger_account_code'>[],
  rows: GroupableTx[]
): Map<string, string[]> {
  const byRule = new Map<string, string[]>()
  const index = new Map(rules.map((r) => [`${r.direction}|${r.match_key}`, r]))
  for (const row of rows) {
    const rule = index.get(`${row.direction}|${groupKey(row)}`)
    if (!rule) continue
    if (rule.action === 'expense' && row.direction !== 'out') continue
    if (rule.action === 'explain' && !rule.ledger_account_code) continue
    byRule.set(rule.id, [...(byRule.get(rule.id) ?? []), row.id])
  }
  return byRule
}

export async function applyBankRules(supabase: SupabaseClient): Promise<number> {
  try {
    const rules = await listBankRules(supabase)
    if (rules.length === 0) return 0
    const { data, error } = await supabase
      .from('bank_transactions')
      .select(ROW_SELECT)
      .eq('review_status', 'new')
      .eq('internal', false)
      .eq('state', 'completed')
      .limit(2000)
    if (error) return 0
    const byRule = matchBankRules(rules, (data ?? []) as Row[])
    let done = 0
    for (const rule of rules) {
      const ids = byRule.get(rule.id)
      if (!ids?.length) continue
      const result = await bulkReview(supabase, rule.created_by, {
        ids,
        action: rule.action,
        vatCode: rule.vat_code,
        billable: rule.billable,
        ledgerCode: rule.ledger_account_code ?? (rule.action === 'expense' ? resolveExpenseAccount(rule.category) : null),
        note: rule.action === 'ignore' ? 'Dismissed by a saved rule.' : 'Coded by a saved rule.',
        completedOnly: true,
      })
      done += result.done
    }
    return done
  } catch {
    return 0
  }
}
