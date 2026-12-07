// Loads everything the ledger is built from. Server only; RLS limits it all to
// owner/admin.
//
// Returns ready: false until the ledger migration has been run, so the pages
// can say so instead of failing.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getCompanySettings } from '@/lib/company-settings'
import type { Bill } from './bills'
import { listBillLinks, listBills } from './bills-data'
import type { FixedAsset, PeriodAdjustment } from './year-end'
import { listAdjustments, listFixedAssets, loadLockDate } from './year-end-data'
import { loadBooks } from './data'
import {
  buildLedger,
  type AccountType,
  type Ledger,
  type LedgerAccount,
  type LedgerBankAccount,
  type LedgerBankLine,
  type LedgerExpense,
  type LedgerGoCardlessFee,
  type LedgerJournal,
  type LedgerPayment,
  type YearEnd,
} from './ledger'

export interface LedgerContext {
  ready: boolean
  error?: string
  accounts: LedgerAccount[]
  bankAccounts: LedgerBankAccount[]
  ledger: Ledger
  yearEnd: YearEnd
  booksStart: string | null
  vatRegistered: boolean
  /** Supplier bills. Empty before the bills migration. */
  bills: Bill[]
  /** The fixed asset register. Empty before the year end migration. */
  fixedAssets: FixedAsset[]
  adjustments: PeriodAdjustment[]
  /** Nothing on or before this date can change. */
  lockDate: string | null
}

const PAGE = 1000

/** Reads every row of a query in pages, past PostgREST's row cap. */
async function all<T>(make: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < 50000; from += PAGE) {
    const { data, error } = await make(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

interface AccountRow {
  code: string
  name: string
  type: AccountType
  subtype: string
  bank_account_id: string | null
  system: boolean
  archived: boolean
}

export async function listLedgerAccounts(supabase: SupabaseClient): Promise<LedgerAccount[]> {
  const { data, error } = await supabase
    .from('ledger_accounts')
    .select('code, name, type, subtype, bank_account_id, system, archived')
    .order('code')
  if (error) throw new Error(error.message)
  return ((data ?? []) as AccountRow[]).map((r) => ({
    code: r.code,
    name: r.name,
    type: r.type,
    subtype: r.subtype,
    bankAccountId: r.bank_account_id,
    system: r.system,
    archived: r.archived,
  }))
}

export async function loadYearEnd(supabase: SupabaseClient): Promise<{ yearEnd: YearEnd; booksStart: string | null }> {
  const { data } = await supabase
    .from('os_company_settings')
    .select('year_end_month, year_end_day, books_start_date')
    .eq('key', 'default')
    .maybeSingle<{ year_end_month: number | null; year_end_day: number | null; books_start_date: string | null }>()
  return {
    yearEnd: { month: Number(data?.year_end_month) || 12, day: Number(data?.year_end_day) || 31 },
    booksStart: data?.books_start_date ?? null,
  }
}

const EMPTY_LEDGER: Ledger = { postings: [], issues: [], bankCodes: new Map() }

export async function loadLedger(supabase: SupabaseClient): Promise<LedgerContext> {
  let accounts: LedgerAccount[]
  try {
    accounts = await listLedgerAccounts(supabase)
  } catch (err) {
    return {
      ready: false,
      error: err instanceof Error ? err.message : 'Ledger tables missing',
      accounts: [],
      bankAccounts: [],
      ledger: EMPTY_LEDGER,
      yearEnd: { month: 12, day: 31 },
      booksStart: null,
      vatRegistered: false,
      bills: [],
      fixedAssets: [],
      adjustments: [],
      lockDate: null,
    }
  }

  const [books, settings, { yearEnd, booksStart }, bankAccountRows, paymentRows, expenseRows, lineRows, journalRows, journalLineRows, billList, billLinks, assetList, adjustments, lockDate] =
    await Promise.all([
      loadBooks(supabase as unknown as Parameters<typeof loadBooks>[0]),
      getCompanySettings(supabase),
      loadYearEnd(supabase),
      all<{ id: string; external_id: string; currency: string; balance: number; name: string | null; provider: string }>((f, t) =>
        supabase.from('bank_accounts').select('id, external_id, currency, balance, name, provider').order('id').range(f, t)
      ),
      all<{ id: string; invoice_id: string; paid_on: string; amount: number; currency: string | null; bank_transaction_id: string | null; method: string | null }>((f, t) =>
        supabase.from('invoice_payments').select('id, invoice_id, paid_on, amount, currency, bank_transaction_id, method').order('id').range(f, t)
      ),
      all<{
        id: string
        date: string
        description: string
        amount: number
        currency: string | null
        category: string | null
        ledger_account_code: string | null
        bank_transaction_id: string | null
      }>((f, t) =>
        supabase
          .from('expenses')
          .select('id, date, description, amount, currency, category, ledger_account_code, bank_transaction_id')
          .order('id')
          .range(f, t)
      ),
      all<{
        id: string
        account_external_id: string | null
        occurred_at: string
        completed_at: string | null
        direction: 'in' | 'out'
        amount: number
        fee: number
        currency: string
        bill_amount: number | null
        bill_currency: string | null
        internal: boolean
        state: string | null
        review_status: string
        ledger_account_code: string | null
        amount_gbp: number | null
        description: string | null
        merchant_name: string | null
        reference: string | null
      }>((f, t) =>
        supabase
          .from('bank_transactions')
          .select(
            'id, account_external_id, occurred_at, completed_at, direction, amount, fee, currency, bill_amount, bill_currency, internal, state, review_status, ledger_account_code, amount_gbp, description, merchant_name, reference'
          )
          .order('id')
          .range(f, t)
      ),
      all<{ id: string; date: string; kind: LedgerJournal['kind']; reference: string | null; description: string }>((f, t) =>
        supabase.from('journals').select('id, date, kind, reference, description').order('id').range(f, t)
      ),
      all<{ journal_id: string; account_code: string; debit: number; credit: number; description: string | null; sort_order: number }>((f, t) =>
        supabase.from('journal_lines').select('journal_id, account_code, debit, credit, description, sort_order').order('id').range(f, t)
      ),
      listBills(supabase),
      listBillLinks(supabase),
      listFixedAssets(supabase),
      listAdjustments(supabase),
      loadLockDate(supabase),
    ])

  const bankAccounts: LedgerBankAccount[] = bankAccountRows.map((b) => ({
    id: b.id,
    externalId: b.external_id,
    currency: b.currency,
    balance: Number(b.balance) || 0,
    name: b.name ?? b.provider,
  }))

  const payments: LedgerPayment[] = paymentRows.map((p) => ({
    id: p.id,
    invoiceId: p.invoice_id,
    date: p.paid_on,
    amount: Number(p.amount) || 0,
    currency: p.currency ?? 'GBP',
    bankTransactionId: p.bank_transaction_id,
    method: p.method,
  }))

  const purchaseVat = new Map(books.purchases.map((p) => [p.id, p.vatGbp]))
  const expenses: LedgerExpense[] = expenseRows.map((e) => {
    const currency = e.currency ?? 'GBP'
    return {
      id: e.id,
      date: e.date,
      description: e.description,
      amount: Number(e.amount) || 0,
      currency,
      category: e.category,
      vatGbp: purchaseVat.get(e.id) ?? 0,
      ledgerCode: e.ledger_account_code,
      bankTransactionId: e.bank_transaction_id,
    }
  })

  const bankLines: LedgerBankLine[] = lineRows.map((l) => ({
    id: l.id,
    accountExternalId: l.account_external_id,
    date: (l.completed_at ?? l.occurred_at).slice(0, 10),
    direction: l.direction,
    amount: Number(l.amount) || 0,
    fee: Number(l.fee) || 0,
    currency: l.currency,
    billAmount: l.bill_amount == null ? null : Number(l.bill_amount),
    billCurrency: l.bill_currency,
    internal: l.internal,
    state: l.state,
    reviewStatus: l.review_status,
    ledgerCode: l.ledger_account_code,
    amountGbp: l.amount_gbp == null ? null : Number(l.amount_gbp),
    description: l.merchant_name || l.description || l.reference || 'Bank line',
    billId: billLinks.get(l.id) ?? null,
  }))

  const linesByJournal = new Map<string, LedgerJournal['lines']>()
  for (const l of [...journalLineRows].sort((a, b) => a.sort_order - b.sort_order)) {
    const list = linesByJournal.get(l.journal_id) ?? []
    list.push({ accountCode: l.account_code, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description })
    linesByJournal.set(l.journal_id, list)
  }
  const journals: LedgerJournal[] = journalRows.map((j) => ({ ...j, lines: linesByJournal.get(j.id) ?? [] }))

  const ledger = buildLedger({
    accounts,
    bankAccounts,
    invoices: books.sales.map((s) => ({
      id: s.id,
      number: s.number,
      date: s.date,
      customer: s.customer,
      currency: s.currency,
      fxRateToGbp: s.fxRateToGbp,
      netGbp: s.netGbp,
      vatGbp: s.vatGbp,
    })),
    payments,
    expenses,
    bankLines,
    journals,
    bills: billList.bills,
    fixedAssets: assetList.assets,
    adjustments,
    gocardlessFees: await loadGoCardlessFees(supabase),
    vatRegistered: settings.vat_registered,
    booksStart,
  })

  return { ready: true, accounts, bankAccounts, ledger, yearEnd, booksStart, vatRegistered: settings.vat_registered,
    bills: billList.bills,
    fixedAssets: assetList.assets,
    adjustments,
    lockDate,
  }
}

/** GoCardless payout fees. Empty until the retainers migration is run. */
async function loadGoCardlessFees(supabase: SupabaseClient): Promise<LedgerGoCardlessFee[]> {
  const { data, error } = await supabase
    .from('gocardless_payouts')
    .select('id, arrival_date, deducted_fees, reference, created_at')
    .gt('deducted_fees', 0)
  if (error || !data) return []
  return data.map((r) => ({
    id: r.id as string,
    date: ((r.arrival_date as string | null) ?? (r.created_at as string)).slice(0, 10),
    amount: Number(r.deducted_fees) || 0,
    reference: (r.reference as string | null) ?? null,
  }))
}
