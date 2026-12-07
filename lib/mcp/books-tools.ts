import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getOwnerUserId } from '@/lib/auth/owner'
import { BILL_STATUS_LABELS, billState, parseBillInput } from '@/lib/books/bills'
import { checkBillAccount, listBillPayments } from '@/lib/books/bills-data'
import { ledgerChecks } from '@/lib/books/checks'
import { londonToday } from '@/lib/books/data'
import { distributableReserves, loanSummary, s455Rate } from '@/lib/books/directors'
import { checkExplainAccount } from '@/lib/books/explain'
import { booksInsights } from '@/lib/books/insights'
import { insertJournal } from '@/lib/books/journal-write'
import { parseJournal } from '@/lib/books/journals'
import { accountStatement, balanceSheet, financialYear, ledgerProfitAndLoss, trialBalance } from '@/lib/books/ledger'
import { loadLedger, type LedgerContext } from '@/lib/books/ledger-data'
import { assetValue, parseAdjustmentInput, registerAgreement, taxComputation, taxDueDate } from '@/lib/books/year-end'
import { recordCoworkWrite } from '@/lib/cowork-audit'
import { listBankTransactions } from '@/lib/db/bank'
import { unmatchBankLine } from '@/lib/bank/release'
import { supabaseService } from '@/lib/supabase/service'
import type { BankReviewStatus } from '@/lib/types'
import { REPORTS, reportDef } from '@/lib/books/reports/catalogue'
import { DIMENSIONS, type Dimension, type DimensionFilter } from '@/lib/books/reports/dimensions'
import { loadDimensions } from '@/lib/books/reports/dimensions-data'
import { COMPARE_KINDS, PERIOD_KINDS, parsePeriodSpec, specParams } from '@/lib/books/reports/period'
import { parseGroupBy, parseLedgerFilter, runReport } from '@/lib/books/reports/run'
import { listSavedReports } from '@/lib/books/reports/saved'
import { REPORT_KEYS } from '@/lib/books/reports/types'
import { appOrigin } from '@/lib/site'
import type { McpTool } from './tools'

/**
 * Books tools for Claude: read the ledger and its reports, and do the safe
 * bookkeeping writes (code a bank line, pay a bill from a bank line, enter a
 * bill, post a journal or an accrual). Nothing here moves money: there is no
 * tool that pays anyone or talks to the bank. Every write goes in the Cowork
 * activity log and stays undoable in the app.
 */

const db = supabaseService as unknown as SupabaseClient
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')

function tool<S extends z.ZodTypeAny, O>(config: { name: string; description: string; inputSchema: S; handler: (input: z.infer<S>) => Promise<O> }): McpTool {
  return {
    name: config.name,
    description: config.description,
    inputSchema: config.inputSchema,
    handler: async (input: unknown) => config.handler(config.inputSchema.parse(input)),
  }
}

async function ledger(): Promise<LedgerContext> {
  const ctx = await loadLedger(db)
  if (!ctx.ready) throw new Error(`The ledger is not set up yet: ${ctx.error ?? 'run the ledger migration'}`)
  return ctx
}

const gbp = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// ── Reads ─────────────────────────────────────────────────

const overview = tool({
  name: 'books_overview',
  description:
    'Start here for Books. Financial year to date: income, costs, profit, cash, what is owed each way, the 13 week cash low point, unexplained bank lines, and the health checks (suspense, transfers, unmatched payments). All in GBP.',
  inputSchema: z.object({}),
  handler: async () => {
    const ctx = await ledger()
    const today = londonToday()
    const fy = financialYear(today, ctx.yearEnd)
    const pnl = ledgerProfitAndLoss(ctx.ledger, ctx.accounts, fy.start, today)
    const data = await booksInsights(db, ctx, today)
    return {
      today,
      financial_year: fy,
      books_start: ctx.booksStart,
      lock_date: ctx.lockDate,
      vat_registered: ctx.vatRegistered,
      income: pnl.income,
      costs: pnl.costs,
      profit: pnl.profit,
      cash_now: data.openingCash,
      owed_to_us: data.debtors.total,
      owed_by_us: data.creditors.total,
      cash_forecast_low: data.forecast.lowest,
      checks: ledgerChecks(ctx.ledger, ctx.accounts, today, ctx.yearEnd).map((c) => ({ ok: c.ok, title: c.title, detail: c.detail })),
    }
  },
})

const profitAndLoss = tool({
  name: 'books_profit_and_loss',
  description: 'Profit and loss by nominal account for a period (accrual basis, from the ledger). Defaults to the financial year to date.',
  inputSchema: z.object({ from: isoDate.optional(), to: isoDate.optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    const today = londonToday()
    const to = input.to ?? today
    const from = input.from ?? financialYear(to, ctx.yearEnd).start
    return ledgerProfitAndLoss(ctx.ledger, ctx.accounts, from, to)
  },
})

const monthly = tool({
  name: 'books_monthly',
  description: 'Month by month for the last twelve months: income, costs, profit, month end cash, director loan balances; plus spend by account this financial year and ageing totals. The same data as the Books charts.',
  inputSchema: z.object({}),
  handler: async () => {
    const ctx = await ledger()
    const data = await booksInsights(db, ctx, londonToday())
    return { from: data.from, to: data.to, monthly: data.monthly, cash: data.cash, loans: data.loans, spend_this_year: data.spend, ageing: data.aged }
  },
})

const balanceSheetTool = tool({
  name: 'books_balance_sheet',
  description: 'Balance sheet at a date in the UK small company layout. Liabilities and equity are positive. difference is nil when the books balance.',
  inputSchema: z.object({ date: isoDate.optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    return balanceSheet(ctx.ledger, ctx.accounts, input.date ?? londonToday(), ctx.yearEnd)
  },
})

const trialBalanceTool = tool({
  name: 'books_trial_balance',
  description: 'Trial balance at a date. balance is positive for a debit, negative for a credit.',
  inputSchema: z.object({ date: isoDate.optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    return trialBalance(ctx.ledger, ctx.accounts, input.date ?? londonToday(), ctx.yearEnd).map((b) => ({ code: b.account.code, name: b.account.name, type: b.account.type, balance: b.balance }))
  },
})

const accountsTool = tool({
  name: 'books_accounts',
  description: 'The chart of accounts: nominal codes, names, types and groups. Use to pick a code before coding a bank line, a bill or a journal.',
  inputSchema: z.object({ include_archived: z.boolean().optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    return ctx.accounts
      .filter((a) => input.include_archived || !a.archived)
      .map((a) => ({ code: a.code, name: a.name, type: a.type, group: a.subtype, bank: Boolean(a.bankAccountId), archived: a.archived }))
  },
})

const statementTool = tool({
  name: 'books_account_statement',
  description: 'Every posting to one nominal account in a period with a running balance (positive is a debit). Defaults to the financial year to date. Use code 9999 to see what sits in suspense.',
  inputSchema: z.object({ code: z.string().min(1), from: isoDate.optional(), to: isoDate.optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    const account = ctx.accounts.find((a) => a.code === input.code)
    if (!account) throw new Error(`No account ${input.code}. Use books_accounts to list them.`)
    const to = input.to ?? londonToday()
    const from = input.from ?? financialYear(to, ctx.yearEnd).start
    const s = accountStatement(ctx.ledger, account, from, to, ctx.yearEnd)
    return { code: account.code, name: account.name, from, to, ...s, lines: s.lines.map((l) => ({ date: l.date, amount: l.amount, balance: l.balance, description: l.description, source: l.source })) }
  },
})

const bankLines = tool({
  name: 'books_bank_lines',
  description:
    'Bank feed lines. status "new" = not yet coded (these sit in suspense), "explained" = coded straight to an account, "expensed", "matched" (to an invoice), "ignored", or "all". Newest first. Returns ids for books_explain_bank_line and books_pay_bill.',
  inputSchema: z.object({ status: z.enum(['new', 'explained', 'expensed', 'matched', 'ignored', 'all']).optional(), limit: z.number().int().min(1).max(500).optional() }),
  handler: async (input) => {
    const rows = await listBankTransactions(db, { status: (input.status ?? 'new') as BankReviewStatus | 'all', limit: input.limit ?? 100 })
    return rows.map((t) => ({
      id: t.id,
      date: (t.completed_at ?? t.occurred_at).slice(0, 10),
      direction: t.direction,
      amount: t.amount,
      currency: t.currency,
      counterparty: t.merchant_name ?? t.description ?? t.reference,
      reference: t.reference,
      bank: t.provider,
      status: t.review_status,
      ledger_account_code: t.ledger_account_code ?? null,
      bill_id: t.bill_id ?? null,
      invoice_id: t.invoice_id,
      expense_id: t.expense_id,
      suggested_account_code: t.suggested_account_code ?? null,
    }))
  },
})

const billsTool = tool({
  name: 'books_bills',
  description: 'Supplier bills with what is still owed. status: open (default), paid, all.',
  inputSchema: z.object({ status: z.enum(['open', 'paid', 'all']).optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    const today = londonToday()
    const payments = await listBillPayments(db)
    const want = input.status ?? 'open'
    return ctx.bills
      .map((b) => billState(b, payments, today))
      .filter((s) => (want === 'all' ? true : want === 'paid' ? s.status === 'paid' : s.status !== 'paid' && s.status !== 'void'))
      .map((s) => ({
        id: s.bill.id,
        supplier: s.bill.supplier,
        reference: s.bill.reference,
        description: s.bill.description,
        issue_date: s.bill.issueDate,
        due_date: s.bill.dueDate,
        currency: s.bill.currency,
        total: s.total,
        outstanding: s.outstanding,
        outstanding_gbp: s.outstandingGbp,
        status: BILL_STATUS_LABELS[s.status],
        days_overdue: s.daysOverdue,
        account: s.bill.ledgerCode,
      }))
  },
})

const agedTool = tool({
  name: 'books_aged',
  description: 'Aged debtors (unpaid invoices) and aged creditors (unpaid bills) by customer or supplier, in buckets: current, 1-30, 31-60, 61-90, over 90 days past due. GBP.',
  inputSchema: z.object({}),
  handler: async () => {
    const ctx = await ledger()
    const data = await booksInsights(db, ctx, londonToday())
    const strip = (r: typeof data.debtors) => ({
      total: r.total,
      totals: r.totals,
      parties: r.parties.map((p) => ({ name: p.party, total: p.total, buckets: p.buckets, items: p.items.map((i) => ({ reference: i.reference, due: i.dueDate, outstanding_gbp: i.outstandingGbp, days_overdue: i.daysOverdue })) })),
    })
    return { as_at: data.to, debtors: strip(data.debtors), creditors: strip(data.creditors) }
  },
})

const forecastTool = tool({
  name: 'books_cash_forecast',
  description:
    '13 week cash forecast: today\'s bank cash, plus unpaid invoices on their due dates, less unpaid bills on theirs, less average weekly running costs (last 12 weeks). Overdue items land in week one. Excludes salary, dividends and tax.',
  inputSchema: z.object({}),
  handler: async () => {
    const ctx = await ledger()
    const data = await booksInsights(db, ctx, londonToday())
    const f = data.forecast
    return {
      opening_cash: f.openingCash,
      weekly_running_costs: f.weeklyRegular,
      lowest: f.lowest,
      weeks: f.weeks.map((w) => ({ week_of: w.start, opening: w.opening, invoices_in: w.receipts, bills_out: w.billsDue, running_costs: w.regular, closing: w.closing, items_in: w.receiptItems.map((i) => i.label), items_out: w.billItems.map((i) => i.label) })),
    }
  },
})

const directorsTool = tool({
  name: 'books_directors',
  description:
    'Director loan accounts (balance positive = director owes the company, overdrawn), s455 exposure and benefit in kind flags, plus distributable reserves (what is available for dividends after estimated corporation tax).',
  inputSchema: z.object({ date: isoDate.optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    const asAt = input.date ?? londonToday()
    const loans = ctx.accounts
      .filter((a) => a.subtype === 'director' && !a.archived)
      .map((a) => ({ name: a.name, ...loanSummary(ctx.ledger, a.code, asAt, ctx.yearEnd) }))
      .map((l) => ({ ...l, s455_rate: s455Rate(l.lastYearEnd) }))
    return { as_at: asAt, loans, reserves: distributableReserves(ctx.ledger, ctx.accounts, asAt, ctx.yearEnd) }
  },
})

const yearEndTool = tool({
  name: 'books_year_end',
  description: 'Year end figures for the financial year containing date (default today): corporation tax computation and due dates, fixed asset register with depreciation and net book value, accruals and prepayments, register agreement, and the lock date.',
  inputSchema: z.object({ date: isoDate.optional() }),
  handler: async (input) => {
    const ctx = await ledger()
    const today = londonToday()
    const fy = financialYear(input.date ?? today, ctx.yearEnd)
    const asAt = fy.end < today ? fy.end : today
    return {
      financial_year: fy,
      lock_date: ctx.lockDate,
      corporation_tax: { ...taxComputation({ ledger: ctx.ledger, accounts: ctx.accounts, assets: ctx.fixedAssets, yearEnd: ctx.yearEnd, date: fy.end }), payable_by: taxDueDate(fy.end) },
      fixed_assets: ctx.fixedAssets.map((a) => {
        const v = assetValue(a, asAt, fy.start)
        return { id: a.id, name: a.name, bought: a.purchaseDate, cost: a.cost, account: a.assetCode, charge_this_year: v.chargeInPeriod, depreciation_to_date: v.depreciationToDate, net_book_value: v.netBookValue, disposed_on: a.disposedOn }
      }),
      register_vs_ledger: registerAgreement(ctx.ledger, ctx.accounts, ctx.fixedAssets, asAt, ctx.yearEnd),
      adjustments: ctx.adjustments.filter((a) => a.date >= fy.start && a.date <= fy.end),
    }
  },
})

// ── Safe writes ───────────────────────────────────────────

const explainBankLine = tool({
  name: 'books_explain_bank_line',
  description:
    'Code an uncoded bank line (status "new") straight to a nominal account, e.g. 2501 a director\'s loan, 6300 accountancy, 2220 corporation tax paid. Takes it out of suspense. Not for invoice receipts (use the bank feed match) or bill payments (use books_pay_bill). Undo with books_reopen_bank_line.',
  inputSchema: z.object({ id: z.string().uuid(), ledger_account_code: z.string().min(1) }),
  handler: async (input) => {
    const { data: tx } = await db.from('bank_transactions').select('id, review_status, amount, currency, direction, merchant_name, description').eq('id', input.id).maybeSingle<{
      id: string
      review_status: string
      amount: number
      currency: string
      direction: string
      merchant_name: string | null
      description: string | null
    }>()
    if (!tx) throw new Error('Bank line not found')
    if (tx.review_status !== 'new') throw new Error(`This line is already ${tx.review_status}. Reopen it first.`)
    const problem = await checkExplainAccount(db, input.ledger_account_code)
    if (problem) throw new Error(problem)
    const { error } = await db
      .from('bank_transactions')
      .update({ review_status: 'explained', ledger_account_code: input.ledger_account_code, reviewed_at: new Date().toISOString() })
      .eq('id', input.id)
      .eq('review_status', 'new')
    if (error) throw new Error(error.message)
    const label = tx.merchant_name ?? tx.description ?? 'bank line'
    void recordCoworkWrite({
      action: 'update',
      entity: 'bank_transaction',
      entityId: tx.id,
      entityLabel: label,
      summary: `Coded ${tx.direction === 'in' ? 'money in' : 'money out'} ${Number(tx.amount).toFixed(2)} ${tx.currency}, ${label}, to ${input.ledger_account_code}`,
      payload: input,
    })
    return { ok: true, id: tx.id, ledger_account_code: input.ledger_account_code }
  },
})

const reopenBankLine = tool({
  name: 'books_reopen_bank_line',
  description:
    'Undo the coding of a bank line: back to "new" (suspense). An explained line comes off any bill it paid; a matched line has the invoice payment the match recorded deleted, so the invoice drops back to sent/overdue/part_paid.',
  inputSchema: z.object({ id: z.string().uuid() }),
  handler: async (input) => {
    const { data: tx } = await db.from('bank_transactions').select('id, review_status, ledger_account_code, invoice_id').eq('id', input.id).maybeSingle<{ id: string; review_status: string; ledger_account_code: string | null; invoice_id: string | null }>()
    if (!tx) throw new Error('Bank line not found')
    if (tx.review_status === 'matched') {
      const result = await unmatchBankLine(tx.id, db)
      void recordCoworkWrite({ action: 'update', entity: 'bank_transaction', entityId: tx.id, summary: `Unmatched a bank line from its invoice (${result.deleted_payments} payment${result.deleted_payments === 1 ? '' : 's'} deleted)`, before: tx })
      return { ok: true, ...result }
    }
    if (tx.review_status !== 'explained' && tx.review_status !== 'ignored') throw new Error('Only explained, dismissed or matched lines can be reopened here')
    const { error } = await db.from('bank_transactions').update({ review_status: 'new', reviewed_at: null, ledger_account_code: null, bill_id: null }).eq('id', input.id)
    if (error) throw new Error(error.message)
    void recordCoworkWrite({ action: 'update', entity: 'bank_transaction', entityId: tx.id, summary: `Reopened a bank line (was ${tx.review_status}${tx.ledger_account_code ? ` to ${tx.ledger_account_code}` : ''})`, before: tx })
    return { ok: true }
  },
})

const createBill = tool({
  name: 'books_create_bill',
  description:
    'Enter a supplier bill (what the company owes before paying). Posts Dr the cost account, Cr 2100 Trade creditors on issue_date. due_date defaults to 30 days. For a foreign bill give currency and fx_rate_to_gbp (pounds per unit).',
  inputSchema: z.object({
    supplier: z.string().min(1),
    reference: z.string().optional(),
    description: z.string().optional(),
    issue_date: isoDate,
    due_date: isoDate.optional(),
    currency: z.string().length(3).optional(),
    fx_rate_to_gbp: z.number().positive().optional(),
    net: z.number().nonnegative(),
    vat: z.number().nonnegative().optional(),
    ledger_account_code: z.string().min(1),
  }),
  handler: async (input) => {
    const parsed = parseBillInput(input as Record<string, unknown>)
    if (!parsed.ok) throw new Error(parsed.error)
    const problem = await checkBillAccount(db, parsed.bill.ledger_account_code)
    if (problem) throw new Error(problem)
    const { data, error } = await db.from('bills').insert({ ...parsed.bill, created_by: await getOwnerUserId(db) }).select('id').single<{ id: string }>()
    if (error) throw new Error(error.message)
    const total = parsed.bill.net + parsed.bill.vat
    void recordCoworkWrite({
      action: 'create',
      entity: 'bill',
      entityId: data.id,
      entityLabel: parsed.bill.reference ?? parsed.bill.supplier,
      summary: `Entered a bill from ${parsed.bill.supplier}, ${total.toFixed(2)} ${parsed.bill.currency}, due ${parsed.bill.due_date}, to ${parsed.bill.ledger_account_code}`,
      payload: input,
    })
    return { ok: true, id: data.id }
  },
})

const payBill = tool({
  name: 'books_pay_bill',
  description: 'Record that an uncoded money-out bank line paid a supplier bill. The line is coded to 2100 Trade creditors and linked to the bill. Moves no money.',
  inputSchema: z.object({ bank_line_id: z.string().uuid(), bill_id: z.string().uuid() }),
  handler: async (input) => {
    const { data: tx } = await db.from('bank_transactions').select('id, review_status, direction').eq('id', input.bank_line_id).maybeSingle<{ id: string; review_status: string; direction: string }>()
    if (!tx) throw new Error('Bank line not found')
    if (tx.direction !== 'out') throw new Error('Only money out can pay a bill')
    if (tx.review_status !== 'new') throw new Error(`This line is already ${tx.review_status}`)
    const { data: bill } = await db.from('bills').select('id, supplier, void, paid_personally_on').eq('id', input.bill_id).maybeSingle<{ id: string; supplier: string; void: boolean; paid_personally_on: string | null }>()
    if (!bill) throw new Error('Bill not found')
    if (bill.void || bill.paid_personally_on) throw new Error('That bill is void or already paid personally')
    const { error } = await db
      .from('bank_transactions')
      .update({ review_status: 'explained', ledger_account_code: '2100', bill_id: bill.id, reviewed_at: new Date().toISOString() })
      .eq('id', tx.id)
      .eq('review_status', 'new')
    if (error) throw new Error(error.message)
    void recordCoworkWrite({ action: 'update', entity: 'bank_transaction', entityId: tx.id, entityLabel: bill.supplier, summary: `Recorded a bank payment against the ${bill.supplier} bill`, payload: input })
    return { ok: true }
  },
})

const createJournal = tool({
  name: 'books_create_journal',
  description:
    'Post a manual journal. lines: [{accountCode, debit, credit, description?}], at least two, debits must equal credits. Use for adjustments the other tools do not cover. Refused on or before the lock date. Rob can delete it on /books/journals.',
  inputSchema: z.object({
    date: isoDate,
    description: z.string().min(1),
    reference: z.string().optional(),
    lines: z.array(z.object({ accountCode: z.string(), debit: z.number().nonnegative().optional(), credit: z.number().nonnegative().optional(), description: z.string().optional() })).min(2),
  }),
  handler: async (input) => {
    const ctx = await ledger()
    const parsed = parseJournal({ ...input, kind: 'manual' }, ctx.accounts)
    if (!parsed.ok) throw new Error(parsed.error)
    const id = await insertJournal(db, await getOwnerUserId(db), parsed.value)
    const total = parsed.value.lines.reduce((s, l) => s + l.debit, 0)
    void recordCoworkWrite({ action: 'create', entity: 'journal', entityId: id, entityLabel: parsed.value.reference ?? parsed.value.description, summary: `Posted a journal on ${parsed.value.date}, ${gbp(total)}, ${parsed.value.description}`, payload: input })
    return { ok: true, id }
  },
})

const addAdjustment = tool({
  name: 'books_add_adjustment',
  description:
    'Add a period end adjustment: kind accrual (cost incurred, not billed: Dr cost, Cr 2300), prepayment (paid for a later period: Dr 1150, Cr cost), deferred_income (Dr income, Cr 2310) or accrued_income (Dr 1170, Cr income). Reverses the next day unless reverse is false.',
  inputSchema: z.object({
    kind: z.enum(['accrual', 'prepayment', 'deferred_income', 'accrued_income']),
    date: isoDate,
    account_code: z.string().min(1),
    amount: z.number().positive(),
    description: z.string().min(1),
    reverse: z.boolean().optional(),
  }),
  handler: async (input) => {
    const { data: accounts, error: accErr } = await db.from('ledger_accounts').select('code, type, archived')
    if (accErr) throw new Error(accErr.message)
    const parsed = parseAdjustmentInput(input as Record<string, unknown>, (accounts ?? []) as Array<{ code: string; type: string; archived: boolean }>)
    if (!parsed.ok) throw new Error(parsed.error)
    const { data, error } = await db.from('period_adjustments').insert({ ...parsed.value, created_by: await getOwnerUserId(db) }).select('id').single<{ id: string }>()
    if (error) throw new Error(error.message)
    void recordCoworkWrite({ action: 'create', entity: 'period_adjustment', entityId: data.id, summary: `Added ${parsed.value.kind.replace('_', ' ')} of ${gbp(parsed.value.amount)} on ${parsed.value.date}, ${parsed.value.description}`, payload: input })
    return { ok: true, id: data.id }
  },
})

// ── Report engine ─────────────────────────────────────────

const reportsList = tool({
  name: 'books_reports_list',
  description: 'Lists the Books reports books_report can run, with what each shows, and the reports Rob has saved (name, report, settings, email schedule).',
  inputSchema: z.object({}),
  handler: async () => {
    const saved = await listSavedReports(db)
    return {
      reports: REPORTS.map((r) => ({ key: r.key, title: r.title, description: r.description, basis: r.basis, compares: r.compares, filters_by_client_engagement_project: !!r.dimensions })),
      saved: saved.reports.map((r) => ({ name: r.name, report: r.reportKey, params: r.params, pinned: r.pinned, schedule: r.schedule, recipients: r.recipients })),
      saved_ready: saved.ready,
    }
  },
})

/** Finds a client, engagement, project or workstream by id or by name. */
function resolveDimension(d: Dimension, value: string, lookups: Awaited<ReturnType<typeof loadDimensions>>['lookups']): string {
  if (value === 'none' || /^[0-9a-f-]{36}$/i.test(value)) return value
  const want = value.trim().toLowerCase()
  const names: Array<[string, string]> =
    d === 'client'
      ? [...lookups.clients]
      : d === 'workstream'
        ? [...lookups.workstreams]
        : d === 'engagement'
          ? [...lookups.engagements].map(([id, e]) => [id, e.name])
          : [...lookups.projects].map(([id, p]) => [id, p.name])
  const exact = names.find(([, n]) => n.toLowerCase() === want)
  const partial = names.filter(([, n]) => n.toLowerCase().includes(want))
  if (exact) return exact[0]
  if (partial.length === 1) return partial[0][0]
  throw new Error(partial.length > 1 ? `More than one ${d} matches "${value}": ${partial.map(([, n]) => n).join(', ')}` : `No ${d} called "${value}"`)
}

const reportTool = tool({
  name: 'books_report',
  description:
    'Runs any Books report from the ledger and returns its rows, with links to open it or download Excel and PDF. Reports: profit-and-loss, balance-sheet, cash-flow, trial-balance, income-by-client, spend-by-supplier, profitability (profit, margin and hours by client, engagement, project or workstream), general-ledger, vat, director-loans, aged. Periods: month, quarter, fy, ytd, custom (from/to); ref is any date in the period. compare: none, prior, year, months. P&L, income, spend, general ledger and profitability can be narrowed to a client, engagement, project or workstream by name or id ("none" for untagged). Or pass saved to run one of Rob\'s saved reports by name. All amounts GBP.',
  inputSchema: z.object({
    report: z.enum(REPORT_KEYS).optional(),
    saved: z.string().optional().describe('Name of a saved report, instead of report'),
    period: z.enum(PERIOD_KINDS).optional(),
    ref: isoDate.optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
    compare: z.enum(COMPARE_KINDS).optional(),
    client: z.string().optional(),
    engagement: z.string().optional(),
    project: z.string().optional(),
    workstream: z.string().optional(),
    by: z.enum(DIMENSIONS).optional().describe('profitability only: what to group by, default engagement'),
    account: z.string().optional().describe('general-ledger only: nominal code'),
    party: z.string().optional().describe('general-ledger only: customer, supplier or merchant'),
    q: z.string().optional().describe('general-ledger only: words to find'),
    max_rows: z.number().int().min(1).max(1000).optional(),
  }),
  handler: async (input) => {
    let key = input.report
    let params: Record<string, string> = {}
    if (input.saved) {
      const list = await listSavedReports(db)
      const want = input.saved.trim().toLowerCase()
      const hit = list.reports.find((r) => r.name.toLowerCase() === want) ?? list.reports.find((r) => r.name.toLowerCase().includes(want))
      if (!hit) throw new Error(`No saved report called "${input.saved}"`)
      key = hit.reportKey
      params = { ...hit.params }
      if (params.rolling === '1') delete params.ref
    }
    if (!key) throw new Error('Give report or saved')
    for (const k of ['period', 'ref', 'from', 'to', 'compare', 'by', 'account', 'party', 'q'] as const) {
      const v = input[k]
      if (v) params[k] = String(v)
    }
    const def = reportDef(key)
    const needsLookups = DIMENSIONS.some((d) => input[d])
    const lookups = needsLookups ? (await loadDimensions(db)).lookups : null
    const dims: DimensionFilter = {}
    for (const d of DIMENSIONS) {
      const v = input[d] ?? params[d]
      if (v) dims[d] = lookups && input[d] ? resolveDimension(d, v, lookups) : v
    }
    const spec = parsePeriodSpec(params, londonToday(), def.defaults)
    const result = await runReport(db, key, { spec, filter: parseLedgerFilter(params), dims, by: parseGroupBy(params.by) })
    if (!result.ok) throw new Error(result.error)
    const { table } = result
    const max = input.max_rows ?? 200
    const query = new URLSearchParams({ ...specParams(spec), ...Object.fromEntries(Object.entries({ ...dims, by: key === 'profitability' ? params.by : undefined, account: params.account, party: params.party, q: params.q }).filter(([, v]) => v) as Array<[string, string]>) }).toString()
    const base = appOrigin()
    return {
      title: table.title,
      period: table.subtitle,
      columns: table.columns.map((c) => c.label),
      rows: table.rows
        .filter((r) => r.kind !== 'spacer')
        .slice(0, max)
        .map((r) => ({ kind: r.kind, label: r.label, code: r.code, values: r.cells, as_percent: r.format === 'pct' || undefined })),
      truncated: table.rows.length > max,
      warnings: table.warnings,
      notes: table.notes,
      open_url: `${base}/books/reports/${key}?${query}`,
      excel_url: `${base}/api/books/reports/${key}?${query}&format=xlsx`,
      pdf_url: `${base}/api/books/reports/${key}?${query}&format=pdf`,
    }
  },
})

export const booksTools: McpTool[] = [
  reportsList,
  reportTool,
  overview,
  profitAndLoss,
  monthly,
  balanceSheetTool,
  trialBalanceTool,
  accountsTool,
  statementTool,
  bankLines,
  billsTool,
  agedTool,
  forecastTool,
  directorsTool,
  yearEndTool,
  explainBankLine,
  reopenBankLine,
  createBill,
  payBill,
  createJournal,
  addAdjustment,
]
