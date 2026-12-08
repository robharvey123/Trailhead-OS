import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { checkExpenseAccount } from '@/lib/books/expense-accounts-db'
import { vatRateFromAmounts } from '@/lib/receipts/match'
import {
  RECEIPTS_BUCKET,
  RECEIPT_SELECT,
  attachReceipt,
  detachReceipt,
  expenseFromReceipt,
  mapReceipt,
  matchReceipt,
  processReceipt,
} from '@/lib/receipts/service'

export const runtime = 'nodejs'
export const maxDuration = 60

function money(v: unknown): number | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[£$€,\s]/g, ''))
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined
}

/**
 * Act on one receipt. Owner/admin only.
 *   { action: 'match', bank_transaction_id }  attach to a bank line
 *   { action: 'unmatch' }                     take it off its bank line (not offered again for that line)
 *   { action: 'update', supplier?, receipt_date?, total?, currency?, vat_amount?, account_code?, description? }
 *                                             correct what was read, then match again
 *   { action: 'expense', account_code }       paid personally: add as an expense with the receipt
 *   { action: 'retry' }                       read the file again
 *   { action: 'dismiss' } | { action: 'reopen' }
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''
  const db = createAdminClient() as unknown as SupabaseClient

  const { data: row, error } = await auth.supabase.from('receipts').select(RECEIPT_SELECT).eq('id', id).maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!row) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 })
  const receipt = mapReceipt(row as Record<string, unknown>)

  try {
    if (action === 'match') {
      const lineId = typeof body.bank_transaction_id === 'string' ? body.bank_transaction_id : ''
      if (!lineId) return NextResponse.json({ error: 'Pick a bank line' }, { status: 400 })
      if (receipt.status === 'matched') return NextResponse.json({ error: 'Unmatch it first' }, { status: 400 })
      return NextResponse.json({ receipt: await attachReceipt(db, id, lineId, { by: 'manual' }) })
    }

    if (action === 'unmatch') {
      if (receipt.status !== 'matched' || !receipt.bank_transaction_id) {
        return NextResponse.json({ error: 'Only a receipt on a bank line can be unmatched' }, { status: 400 })
      }
      return NextResponse.json({ receipt: await detachReceipt(db, id) })
    }

    if (action === 'update') {
      if (receipt.status === 'matched') return NextResponse.json({ error: 'Unmatch it before changing the details' }, { status: 400 })
      const patch: Record<string, unknown> = {}
      if (typeof body.supplier === 'string') patch.supplier = body.supplier.trim().slice(0, 120) || null
      if (typeof body.description === 'string') patch.description = body.description.trim().slice(0, 160) || null
      if (typeof body.receipt_date === 'string') {
        if (body.receipt_date && !/^\d{4}-\d{2}-\d{2}$/.test(body.receipt_date)) return NextResponse.json({ error: 'Date must be YYYY-MM-DD' }, { status: 400 })
        patch.receipt_date = body.receipt_date || null
      }
      if (typeof body.currency === 'string') {
        const c = body.currency.trim().toUpperCase()
        if (!/^[A-Z]{3}$/.test(c)) return NextResponse.json({ error: 'Currency must be a three letter code' }, { status: 400 })
        patch.currency = c
      }
      const total = money(body.total)
      const vat = money(body.vat_amount)
      if (total !== undefined) patch.total = total
      if (vat !== undefined) patch.vat_amount = vat
      if (total !== undefined || vat !== undefined) {
        patch.vat_rate_percent = vatRateFromAmounts(total === undefined ? receipt.total : total, vat === undefined ? receipt.vat_amount : vat)
      }
      if (typeof body.account_code === 'string') {
        const check = await checkExpenseAccount(db, body.account_code)
        if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 })
        patch.account_code = check.code
      }
      const nextTotal = 'total' in patch ? patch.total : receipt.total
      patch.status = nextTotal == null ? 'unmatched' : receipt.status === 'failed' || receipt.status === 'dismissed' ? 'unmatched' : receipt.status
      if (nextTotal != null) patch.extraction_error = null
      const { error: upErr } = await db.from('receipts').update(patch).eq('id', id)
      if (upErr) throw new Error(upErr.message)
      return NextResponse.json({ receipt: await matchReceipt(db, id) })
    }

    if (action === 'expense') {
      const check = await checkExpenseAccount(db, body.account_code ?? receipt.account_code ?? '6900')
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 })
      return NextResponse.json({ receipt: await expenseFromReceipt(db, id, auth.user.id, check.code) })
    }

    if (action === 'retry') {
      if (receipt.status === 'matched') return NextResponse.json({ error: 'Unmatch it first' }, { status: 400 })
      await db.from('receipts').update({ status: 'processing', extraction_error: null }).eq('id', id)
      return NextResponse.json({ receipt: await processReceipt(db, id) })
    }

    if (action === 'dismiss') {
      if (receipt.status === 'matched') return NextResponse.json({ error: 'Unmatch it first' }, { status: 400 })
      await db.from('receipts').update({ status: 'dismissed' }).eq('id', id)
      return NextResponse.json({ ok: true })
    }

    if (action === 'reopen') {
      if (receipt.status !== 'dismissed') return NextResponse.json({ error: 'Only a dismissed receipt can be reopened' }, { status: 400 })
      await db.from('receipts').update({ status: receipt.total == null ? 'failed' : 'unmatched' }).eq('id', id)
      return NextResponse.json({ receipt: receipt.total == null ? receipt : await matchReceipt(db, id) })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed' }, { status: 500 })
  }
}

/** Delete a receipt that is not on a bank line or expense, and its file. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const { data } = await auth.supabase
    .from('receipts')
    .select('id, status, file_path')
    .eq('id', id)
    .maybeSingle<{ id: string; status: string; file_path: string }>()
  if (!data) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 })
  if (data.status === 'matched') return NextResponse.json({ error: 'Unmatch it first' }, { status: 400 })
  const db = createAdminClient()
  const { error } = await db.from('receipts').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await db.storage.from(RECEIPTS_BUCKET).remove([data.file_path])
  return NextResponse.json({ ok: true })
}
