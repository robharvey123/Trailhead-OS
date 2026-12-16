import { createClient } from '@/lib/supabase/server'
import { londonToday } from '@/lib/books/data'
import {
  buildAccountMoney,
  type AccountMoney,
  type MoneyBillInput,
  type MoneyExpenseInput,
  type MoneyInvoiceInput,
  type MoneyPaymentInput,
} from '@/lib/crm/account-money'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

const UUID = /^[0-9a-f-]{36}$/i

/** PostgREST `or` filter: the account itself, or any of its engagements or projects. */
function scopeFilter(accountId: string, engagementIds: string[], projectIds: string[], opts: { projects: boolean }) {
  const parts = [`account_id.eq.${accountId}`]
  const engs = engagementIds.filter((id) => UUID.test(id))
  const prjs = projectIds.filter((id) => UUID.test(id))
  if (engs.length) parts.push(`engagement_id.in.(${engs.join(',')})`)
  if (opts.projects && prjs.length) parts.push(`project_id.in.(${prjs.join(',')})`)
  return parts.join(',')
}

/**
 * Invoices, income, costs and profit for one account. Invoices count when
 * they are on the account or one of its engagements; expenses and bills when
 * they are tagged to the account, one of its engagements or projects.
 */
export async function getAccountMoney(
  accountId: string,
  scope: { engagementIds: string[]; projectIds: string[] },
  supabase: SupabaseClient,
): Promise<AccountMoney> {
  const [invoiceRes, expenseRes, billRes] = await Promise.all([
    supabase
      .from('invoices')
      .select('id, invoice_number, status, issue_date, due_date, currency, fx_rate_to_gbp, line_items, vat_rate, revision')
      .is('deleted_at', null)
      .or(scopeFilter(accountId, scope.engagementIds, scope.projectIds, { projects: false }))
      .order('issue_date', { ascending: false })
      .limit(500),
    supabase
      .from('expenses')
      .select('id, date, amount, currency, vat_code, vat_amount')
      .or(scopeFilter(accountId, scope.engagementIds, scope.projectIds, { projects: true }))
      .limit(2000),
    // Bills are admin-only under RLS; anyone else simply sees no bill costs.
    supabase
      .from('bills')
      .select('id, issue_date, net, currency, fx_rate_to_gbp, void')
      .or(scopeFilter(accountId, scope.engagementIds, scope.projectIds, { projects: true }))
      .limit(2000),
  ])
  if (invoiceRes.error) throw new Error(invoiceRes.error.message)

  const invoices = (invoiceRes.data ?? []) as MoneyInvoiceInput[]
  let payments: MoneyPaymentInput[] = []
  if (invoices.length) {
    const { data } = await supabase
      .from('invoice_payments')
      .select('invoice_id, amount, paid_on')
      .in('invoice_id', invoices.map((i) => i.id))
    payments = (data ?? []) as MoneyPaymentInput[]
  }

  return buildAccountMoney({
    invoices,
    payments,
    expenses: expenseRes.error ? [] : ((expenseRes.data ?? []) as MoneyExpenseInput[]),
    bills: billRes.error ? [] : ((billRes.data ?? []) as MoneyBillInput[]),
    today: londonToday(),
  })
}
