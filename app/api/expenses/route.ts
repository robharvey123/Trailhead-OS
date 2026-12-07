import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  getExpenses,
  createExpense,
  type ExpenseFilters,
} from '@/lib/db/expenses'
import { isVatCode, vatFromGross } from '@/lib/books/books'
import { checkExpenseAccount } from '@/lib/books/expense-accounts-db'
import { resolveExpenseAccount } from '@/lib/books/expense-accounts'
import type { SupabaseClient } from '@supabase/supabase-js'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const filters: ExpenseFilters = {}

    const workstreamId = searchParams.get('workstream_id')
    if (workstreamId) filters.workstream_id = workstreamId

    const accountId = searchParams.get('account_id')
    if (accountId) filters.account_id = accountId

    const projectId = searchParams.get('project_id')
    if (projectId) filters.project_id = projectId

    const engagementId = searchParams.get('engagement_id')
    if (engagementId) filters.engagement_id = engagementId

    // account (a code) or the old category name.
    const account = resolveExpenseAccount(searchParams.get('account') ?? searchParams.get('category'))
    if (account) filters.ledger_account_code = account

    const billable = searchParams.get('billable')
    if (billable === 'true') filters.billable = true
    if (billable === 'false') filters.billable = false

    const billed = searchParams.get('billed')
    if (billed === 'true') filters.billed = true
    if (billed === 'false') filters.billed = false

    const dateFrom = searchParams.get('date_from')
    if (dateFrom) filters.date_from = dateFrom

    const dateTo = searchParams.get('date_to')
    if (dateTo) filters.date_to = dateTo

    const supabase = await createClient()
    const expenses = await getExpenses(filters, supabase)

    return NextResponse.json({ expenses })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load expenses' },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()

    if (!body.description?.trim()) {
      return NextResponse.json(
        { error: 'Description is required' },
        { status: 400 }
      )
    }

    if (body.amount == null || !Number.isFinite(Number(body.amount)) || Number(body.amount) < 0) {
      return NextResponse.json(
        { error: 'A valid amount is required' },
        { status: 400 }
      )
    }

    // An account code, or an old category name for older clients.
    const account = await checkExpenseAccount(
      supabase as unknown as SupabaseClient,
      body.ledger_account_code ?? body.category ?? '6900'
    )
    if (!account.ok) return NextResponse.json({ error: account.error }, { status: 400 })

    // Only sent when a VAT treatment is chosen, so saving works before the
    // VAT columns exist.
    const vatCode = isVatCode(body.vat_code) ? body.vat_code : null
    const vatAmount = Number(body.vat_amount)
    const vat = vatCode
      ? {
          vat_code: vatCode,
          vat_amount:
            Number.isFinite(vatAmount) && body.vat_amount !== null && body.vat_amount !== '' && vatAmount >= 0 && vatAmount <= Number(body.amount)
              ? vatAmount
              : vatFromGross(Number(body.amount), vatCode),
        }
      : {}

    const payload = {
      ...vat,
      date: body.date || new Date().toISOString().slice(0, 10),
      description: body.description.trim(),
      amount: Number(body.amount),
      currency: body.currency || 'GBP',
      ledger_account_code: account.code,
      receipt_url: body.receipt_url || null,
      workstream_id: body.workstream_id || null,
      account_id: body.account_id || null,
      project_id: body.project_id || null,
      engagement_id: body.engagement_id || null,
      billable: Boolean(body.billable),
      billed: false,
      invoice_id: null,
      tax_deductible: body.tax_deductible !== false,
      notes: body.notes?.trim() || null,
      source: 'os' as const,
      user_id: user.id,
    }

    const expense = await createExpense(payload, supabase)

    return NextResponse.json({ expense }, { status: 201 })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create expense' },
      { status: 500 }
    )
  }
}
