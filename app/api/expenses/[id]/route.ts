import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  getExpenseById,
  updateExpense,
  deleteExpense,
} from '@/lib/db/expenses'
import { isVatCode } from '@/lib/books/books'
import { checkExpenseAccount } from '@/lib/books/expense-accounts-db'
import type { SupabaseClient } from '@supabase/supabase-js'


export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const expense = await getExpenseById(id, supabase)

    if (!expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 })
    }

    return NextResponse.json({ expense })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load expense' },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const body = await request.json()

    const patch: Record<string, unknown> = {}

    if ('date' in body) patch.date = body.date
    if ('description' in body) patch.description = body.description?.trim()
    if ('amount' in body) {
      const amount = Number(body.amount)
      if (!Number.isFinite(amount) || amount < 0) {
        return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
      }
      patch.amount = amount
    }
    if ('currency' in body) patch.currency = body.currency
    if ('ledger_account_code' in body || 'category' in body) {
      const account = await checkExpenseAccount(supabase as unknown as SupabaseClient, body.ledger_account_code ?? body.category)
      if (!account.ok) return NextResponse.json({ error: account.error }, { status: 400 })
      patch.ledger_account_code = account.code
    }
    if ('receipt_url' in body) patch.receipt_url = body.receipt_url || null
    if ('workstream_id' in body) patch.workstream_id = body.workstream_id || null
    if ('account_id' in body) patch.account_id = body.account_id || null
    if ('project_id' in body) patch.project_id = body.project_id || null
    if ('engagement_id' in body) patch.engagement_id = body.engagement_id || null
    if ('billable' in body) patch.billable = Boolean(body.billable)
    if ('billed' in body) patch.billed = Boolean(body.billed)
    if ('invoice_id' in body) patch.invoice_id = body.invoice_id || null
    if ('tax_deductible' in body) patch.tax_deductible = Boolean(body.tax_deductible)
    if ('notes' in body) patch.notes = body.notes?.trim() || null
    if ('vat_code' in body) {
      if (body.vat_code !== null && !isVatCode(body.vat_code)) {
        return NextResponse.json({ error: 'Invalid VAT code' }, { status: 400 })
      }
      patch.vat_code = body.vat_code
      if (body.vat_code === null) patch.vat_amount = null
    }
    if ('vat_amount' in body && body.vat_amount !== null && body.vat_code !== null) {
      const vatAmount = Number(body.vat_amount)
      if (!Number.isFinite(vatAmount) || vatAmount < 0) {
        return NextResponse.json({ error: 'Invalid VAT amount' }, { status: 400 })
      }
      patch.vat_amount = vatAmount
    }

    const expense = await updateExpense(id, patch, supabase)

    return NextResponse.json({ expense })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update expense' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    await deleteExpense(id, supabase)

    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to delete expense' },
      { status: 500 }
    )
  }
}
