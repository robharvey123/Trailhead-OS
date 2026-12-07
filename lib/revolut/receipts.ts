// Receipts and expense details from Revolut's Expenses API, copied onto the
// bank feed. Server only, service role. Read only on the Revolut side.

import type { SupabaseClient } from '@supabase/supabase-js'
import { RevolutError, getExpenseReceipt, listExpenses, type RevolutExpense } from './client'

const BUCKET = 'receipts'
// Receipt downloads per sync, so a first sync with a long history stays inside the function time limit.
const MAX_DOWNLOADS = 20
const MAX_RECEIPT_BYTES = 15 * 1024 * 1024

// ── Pure helpers (tested) ───────────────────────────────────────────────────

/** Map a Revolut accounting category name onto a Books expense account. Null when nothing fits. */
export function mapRevolutCategory(name: string | null | undefined): string | null {
  const n = (name ?? '').toLowerCase()
  if (!n) return null
  if (/subscription/.test(n)) return '6110'
  if (/software|saas|\bit\b|cloud|hosting|licen[cs]e/.test(n)) return '6100'
  if (/entertain/.test(n)) return '6910'
  if (/meal|food|restaurant|subsistence|coffee|groceries/.test(n)) return '6010'
  if (/mileage/.test(n)) return '6020'
  if (/travel|transport|accommodation|hotel|fuel|flight|taxi|parking|vehicle/.test(n)) return '6000'
  if (/equipment|hardware|computer|furniture|tools/.test(n)) return '6200'
  if (/office|stationery|postage/.test(n)) return '6600'
  if (/phone|telephone|mobile|internet|broadband/.test(n)) return '6500'
  if (/advertis|marketing/.test(n)) return '6400'
  if (/insurance/.test(n)) return '6700'
  if (/accountan|bookkeep/.test(n)) return '6300'
  if (/legal|professional/.test(n)) return '6310'
  if (/bank|fee|charge/.test(n)) return '6800'
  if (/subcontract|contractor|freelanc/.test(n)) return '5100'
  return null
}

/** File extension from the content type, falling back to the file's first bytes. Null when it is not a file we keep. */
export function receiptExtension(contentType: string, bytes: Uint8Array): string | null {
  const byType: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heic',
    'image/gif': 'gif',
    'application/pdf': 'pdf',
  }
  if (byType[contentType]) return byType[contentType]
  const b = bytes
  if (b.length >= 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  return null
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  gif: 'image/gif',
  pdf: 'application/pdf',
}

export interface ExpenseDetails {
  revolut_expense_id: string
  revolut_expense_state: string | null
  revolut_category: string | null
  tax_rate_percent: number | null
  receipt_ids: string[]
}

/** The fields we keep from a Revolut expense. Category and tax rate come from the largest split. */
export function expenseDetails(expense: RevolutExpense): ExpenseDetails {
  const splits = [...(expense.splits ?? [])].sort((a, b) => Math.abs(b.amount?.amount ?? 0) - Math.abs(a.amount?.amount ?? 0))
  const main = splits[0]
  const pct = main?.tax_rate?.percentage
  return {
    revolut_expense_id: expense.id,
    revolut_expense_state: expense.state ?? null,
    revolut_category: main?.category?.name?.trim() || null,
    tax_rate_percent: typeof pct === 'number' && Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : null,
    receipt_ids: (expense.receipt_ids ?? []).filter((id) => typeof id === 'string' && id.length > 0),
  }
}

// ── Sync ────────────────────────────────────────────────────────────────────

export interface ReceiptSyncResult {
  expenses: number
  receipts: number
  /** Set when the Expenses API could not be read, e.g. the key lacks the permission. */
  note: string | null
}

type TxRow = {
  id: string
  review_status: string
  expense_id: string | null
  receipt_path: string | null
  receipt_ids: string[] | null
  suggested_account_code: string | null
}

/**
 * Copy Revolut expense details and receipts onto the bank feed for [from, to).
 * Never throws: a missing permission or disabled Expenses feature becomes a note.
 */
export async function syncRevolutReceipts(admin: SupabaseClient, from: Date, to: Date): Promise<ReceiptSyncResult> {
  let expenses: RevolutExpense[]
  try {
    expenses = await listExpenses(from, to)
  } catch (err) {
    if (err instanceof RevolutError && err.status === 403) {
      return { expenses: 0, receipts: 0, note: 'Receipts are off: the Revolut API key needs the Expenses read permission.' }
    }
    if (err instanceof RevolutError && err.status === 422) {
      return { expenses: 0, receipts: 0, note: 'Receipts are off: the Expenses feature is not enabled on this Revolut account.' }
    }
    return { expenses: 0, receipts: 0, note: err instanceof Error ? err.message.slice(0, 300) : 'Could not read Revolut expenses.' }
  }

  let linked = 0
  let downloaded = 0
  let failures = 0

  for (const expense of expenses) {
    if (!expense.transaction_id) continue
    const details = expenseDetails(expense)

    const { data: rows, error } = await admin
      .from('bank_transactions')
      .select('id, review_status, expense_id, receipt_path, receipt_ids, suggested_account_code')
      .eq('provider', 'revolut')
      .eq('external_id', expense.transaction_id)
      .eq('direction', 'out')
      .eq('internal', false)
    // The migration has not been run yet: nothing to do.
    if (error) return { expenses: 0, receipts: 0, note: 'Receipts are off: run the receipts migration in Supabase.' }
    const tx = ((rows ?? []) as TxRow[])[0]
    if (!tx) continue
    linked += 1

    const update: Record<string, unknown> = { ...details }
    const mapped = mapRevolutCategory(details.revolut_category)
    // A category chosen in Revolut beats the guess from the merchant, until the line is reviewed here.
    if (mapped && tx.review_status === 'new' && mapped !== tx.suggested_account_code) update.suggested_account_code = mapped

    let receiptPath = tx.receipt_path
    const receiptId = details.receipt_ids[0]
    if (!receiptPath && receiptId && downloaded < MAX_DOWNLOADS) {
      try {
        const file = await getExpenseReceipt(expense.id, receiptId)
        const ext = receiptExtension(file.contentType, file.bytes)
        if (ext && file.bytes.length > 0 && file.bytes.length <= MAX_RECEIPT_BYTES) {
          const path = `bank/${tx.id}/${receiptId.replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`
          const { error: upErr } = await admin.storage.from(BUCKET).upload(path, file.bytes, { contentType: MIME[ext], upsert: true })
          if (upErr) throw new Error(upErr.message)
          receiptPath = path
          update.receipt_path = path
          update.receipt_synced_at = new Date().toISOString()
          downloaded += 1
        } else {
          failures += 1
        }
      } catch {
        failures += 1
      }
    }

    await admin.from('bank_transactions').update(update).eq('id', tx.id)

    // Already turned into an expense without a receipt: attach this one.
    if (receiptPath && tx.expense_id) {
      await admin.from('expenses').update({ receipt_url: receiptPath }).eq('id', tx.expense_id).is('receipt_url', null)
    }
  }

  return {
    expenses: linked,
    receipts: downloaded,
    note: failures > 0 ? `${failures} receipt${failures === 1 ? '' : 's'} could not be downloaded and will be retried on the next sync.` : null,
  }
}
