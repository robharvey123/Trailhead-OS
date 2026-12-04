// Everything the Books charts and Claude's Books tools need, worked out once.
// Server only.

import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney } from '@/lib/types'
import { AGE_BUCKETS, agedReport, averageWeeklySpend, billLabel, billState, cashForecast, type AgedItem } from './bills'
import { listBillPayments, listOpenInvoiceItems } from './bills-data'
import { financialYear } from './ledger'
import type { LedgerContext } from './ledger-data'
import { monthlyCash, monthlyLoans, monthlyProfit, spendByAccount } from './series'

/** Unpaid bills and invoices, aged, and the 13 week cash forecast. */
export async function agedAndForecast(supabase: SupabaseClient, ctx: LedgerContext, today: string) {
  const [invoiceItems, payments] = await Promise.all([listOpenInvoiceItems(supabase), listBillPayments(supabase)])
  const openBills = ctx.bills.map((b) => billState(b, payments, today)).filter((s) => s.status !== 'paid' && s.status !== 'void')
  const billItems: AgedItem[] = openBills.map((s) => ({
    id: s.bill.id,
    party: s.bill.supplier,
    reference: s.bill.reference || s.bill.issueDate,
    dueDate: s.bill.dueDate,
    currency: s.bill.currency,
    outstanding: s.outstanding,
    outstandingGbp: s.outstandingGbp,
    href: `/books/bills#${s.bill.id}`,
  }))
  const debtors = agedReport(invoiceItems, today)
  const creditors = agedReport(billItems, today)

  // Opening cash: what the bank reports for pound accounts; for currency
  // accounts, their pound value in the ledger.
  const byCode = new Map(ctx.accounts.map((a) => [a.code, a]))
  const bankBook = new Map<string, number>()
  for (const p of ctx.ledger.postings) {
    if (p.date > today) continue
    const a = byCode.get(p.code)
    if (a?.bankAccountId) bankBook.set(a.bankAccountId, (bankBook.get(a.bankAccountId) ?? 0) + p.amount)
  }
  const openingCash = roundMoney(ctx.bankAccounts.reduce((s, b) => s + (b.currency === 'GBP' ? b.balance : bankBook.get(b.id) ?? 0), 0))

  // Running costs paid in the last 12 weeks: expenses and bank lines coded to
  // cost accounts. Journals (salary, depreciation) and bill payments are left out.
  const costs = ctx.ledger.postings
    .filter((p) => (p.source.kind === 'expense' || p.source.kind === 'bank') && byCode.get(p.code)?.type === 'expense' && p.amount > 0)
    .map((p) => ({ date: p.date, amountGbp: p.amount }))
  const weeklyRegular = averageWeeklySpend(costs, today)

  const forecast = cashForecast({
    asAt: today,
    openingCash,
    receipts: invoiceItems.map((i) => ({ date: i.dueDate, label: `${i.reference} ${i.party}`.trim(), amountGbp: i.outstandingGbp, href: i.href })),
    bills: openBills.map((s) => ({ date: s.bill.dueDate, label: billLabel(s.bill), amountGbp: s.outstandingGbp, href: `/books/bills#${s.bill.id}` })),
    weeklyRegular,
  })
  return { invoiceItems, openBills, debtors, creditors, openingCash, weeklyRegular, forecast }
}

/** The chart data: twelve months back from today, plus ageing and the forecast. */
export async function booksInsights(supabase: SupabaseClient, ctx: LedgerContext, today: string) {
  const fy = financialYear(today, ctx.yearEnd)
  const start = new Date(`${today.slice(0, 7)}-01T00:00:00Z`)
  start.setUTCMonth(start.getUTCMonth() - 11)
  let from = start.toISOString().slice(0, 10)
  if (ctx.booksStart && ctx.booksStart > from) from = `${ctx.booksStart.slice(0, 7)}-01`
  const aged = await agedAndForecast(supabase, ctx, today)
  return {
    from,
    to: today,
    financialYear: fy,
    monthly: monthlyProfit(ctx.ledger, ctx.accounts, from, today),
    cash: monthlyCash(ctx.ledger, ctx.accounts, from, today),
    spend: spendByAccount(ctx.ledger, ctx.accounts, fy.start, today),
    loans: monthlyLoans(ctx.ledger, ctx.accounts, from, today),
    aged: AGE_BUCKETS.map((b) => ({ bucket: b.label, debtors: aged.debtors.totals[b.key], creditors: aged.creditors.totals[b.key] })),
    debtors: aged.debtors,
    creditors: aged.creditors,
    forecast: aged.forecast,
    openingCash: aged.openingCash,
    weeklyRegular: aged.weeklyRegular,
  }
}
