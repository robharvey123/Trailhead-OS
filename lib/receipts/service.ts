// Receipt inbox, server side: store, read, match, attach. Every function takes
// a service-role client. Callers check the person is owner/admin first.

import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { londonToday } from '@/lib/books/data'
import { vatCodeFromRate, vatFromGross } from '@/lib/books/books'
import { listExpenseAccountOptions } from '@/lib/books/expense-accounts-db'
import { receiptExtension } from '@/lib/revolut/receipts'
import { canRead, extractReceipt } from './extract'
import { candidateWindow, decideMatch, vatRateFromAmounts, type MatchCandidateLine, type ReceiptFacts, type ScoredCandidate } from './match'
import type { Receipt } from './types'

export const RECEIPTS_BUCKET = 'receipts'
export const MAX_RECEIPT_UPLOAD_BYTES = 20 * 1024 * 1024
const DEAD_STATES = ['declined', 'failed', 'reverted']

export const RECEIPT_SELECT =
  'id, source, file_path, file_name, mime_type, size_bytes, email_from, email_subject, email_received_at, status, supplier, receipt_date, total, currency, vat_amount, vat_rate_percent, account_code, description, extraction_confidence, extraction_error, extracted_at, bank_transaction_id, expense_id, match_score, match_reason, matched_by, matched_at, suggested_transaction_ids, rejected_transaction_ids, created_at'

export function mapReceipt(row: Record<string, unknown>): Receipt {
  const n = (v: unknown) => (v == null ? null : Number(v))
  return {
    ...(row as unknown as Receipt),
    total: n(row.total),
    vat_amount: n(row.vat_amount),
    vat_rate_percent: n(row.vat_rate_percent),
    match_score: n(row.match_score),
    suggested_transaction_ids: (row.suggested_transaction_ids as string[] | null) ?? [],
    rejected_transaction_ids: (row.rejected_transaction_ids as string[] | null) ?? [],
  }
}

/** The MIME type a file is stored and read as. HTML email bodies are kept as text/html. */
export function receiptMime(contentType: string, bytes: Uint8Array): string | null {
  if (contentType === 'text/html' || contentType === 'text/plain') return contentType
  const ext = receiptExtension(contentType, bytes)
  if (!ext) return null
  return { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', gif: 'image/gif', pdf: 'application/pdf' }[ext] ?? null
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'text/html': 'html',
  'text/plain': 'txt',
}

/** Store the file and create the inbox row. Returns the new receipt id. */
export async function createReceipt(
  db: SupabaseClient,
  input: {
    bytes: Uint8Array
    mime: string
    fileName: string | null
    source: 'upload' | 'email'
    sourceRef?: string | null
    uploadedBy?: string | null
    emailFrom?: string | null
    emailSubject?: string | null
    emailReceivedAt?: string | null
  }
): Promise<string> {
  const now = new Date()
  const path = `inbox/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${EXT[input.mime] ?? 'bin'}`
  const { error: upErr } = await db.storage.from(RECEIPTS_BUCKET).upload(path, input.bytes, { contentType: input.mime, upsert: false })
  if (upErr) throw new Error(`Could not store the receipt: ${upErr.message}`)
  const { data, error } = await db
    .from('receipts')
    .insert({
      source: input.source,
      source_ref: input.sourceRef ?? null,
      uploaded_by: input.uploadedBy ?? null,
      file_path: path,
      file_name: input.fileName,
      mime_type: input.mime,
      size_bytes: input.bytes.byteLength,
      email_from: input.emailFrom ?? null,
      email_subject: input.emailSubject ?? null,
      email_received_at: input.emailReceivedAt ?? null,
      status: 'processing',
    })
    .select('id')
    .single<{ id: string }>()
  if (error) {
    await db.storage.from(RECEIPTS_BUCKET).remove([path])
    throw new Error(error.code === '23505' ? 'That receipt is already in the inbox' : error.message)
  }
  return data.id
}

async function loadReceipt(db: SupabaseClient, id: string): Promise<Receipt> {
  const { data, error } = await db.from('receipts').select(RECEIPT_SELECT).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Receipt not found')
  return mapReceipt(data as Record<string, unknown>)
}

/** Read the receipt with Claude, then try to match it. Never throws for a bad file: the row records the problem. */
export async function processReceipt(db: SupabaseClient, id: string): Promise<Receipt> {
  const receipt = await loadReceipt(db, id)
  const mime = receipt.mime_type ?? 'application/octet-stream'
  const readable = canRead(mime, receipt.size_bytes ?? 0)
  if (!readable.ok) {
    await db.from('receipts').update({ status: 'failed', extraction_error: readable.reason }).eq('id', id)
    return loadReceipt(db, id)
  }
  try {
    const { data: blob, error: dlErr } = await db.storage.from(RECEIPTS_BUCKET).download(receipt.file_path)
    if (dlErr || !blob) throw new Error(dlErr?.message || 'Could not open the stored file')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const accounts = await listExpenseAccountOptions(db)
    const { extraction, raw } = await extractReceipt({ bytes, mime }, accounts, { emailSubject: receipt.email_subject, emailFrom: receipt.email_from })
    const vatRate = extraction.vat_rate_percent ?? vatRateFromAmounts(extraction.total, extraction.vat_amount)
    const update = {
      supplier: extraction.supplier,
      receipt_date: extraction.receipt_date,
      total: extraction.total,
      currency: extraction.currency ?? 'GBP',
      vat_amount: extraction.vat_amount,
      vat_rate_percent: vatRate,
      account_code: extraction.account_code,
      description: extraction.description,
      extraction_confidence: extraction.confidence,
      extraction_raw: raw as object,
      extraction_error: extraction.is_receipt ? (extraction.total == null ? 'No total could be read. Enter it to match.' : null) : 'This does not look like a receipt.',
      extracted_at: new Date().toISOString(),
      status: extraction.is_receipt ? 'unmatched' : 'failed',
    }
    const { error } = await db.from('receipts').update(update).eq('id', id)
    if (error) throw new Error(error.message)
  } catch (err) {
    await db
      .from('receipts')
      .update({ status: 'failed', extraction_error: err instanceof Error ? err.message.slice(0, 500) : 'Could not read the receipt' })
      .eq('id', id)
    return loadReceipt(db, id)
  }
  const fresh = await loadReceipt(db, id)
  if (fresh.status === 'unmatched') return matchReceipt(db, id)
  return fresh
}

type LineRow = {
  id: string
  amount: number
  currency: string
  bill_amount: number | null
  bill_currency: string | null
  merchant_name: string | null
  description: string | null
  reference: string | null
  occurred_at: string
  completed_at: string | null
  receipt_path: string | null
  review_status: string
}

/** Money-out bank lines in the receipt's window that no other receipt has claimed. */
export async function loadCandidateLines(db: SupabaseClient, facts: ReceiptFacts, excludeReceiptId?: string): Promise<MatchCandidateLine[]> {
  const win = candidateWindow(facts.receipt_date, londonToday())
  const { data, error } = await db
    .from('bank_transactions')
    .select('id, amount, currency, bill_amount, bill_currency, merchant_name, description, reference, occurred_at, completed_at, receipt_path, review_status')
    .eq('direction', 'out')
    .eq('internal', false)
    .not('state', 'in', `(${DEAD_STATES.join(',')})`)
    .neq('review_status', 'ignored')
    .gte('occurred_at', `${win.from}T00:00:00Z`)
    .lt('occurred_at', `${win.to}T00:00:00Z`)
    .limit(1000)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as LineRow[]
  if (rows.length === 0) return []
  let claimedQuery = db.from('receipts').select('id, bank_transaction_id').in('bank_transaction_id', rows.map((r) => r.id))
  if (excludeReceiptId) claimedQuery = claimedQuery.neq('id', excludeReceiptId)
  const { data: claimed } = await claimedQuery
  const taken = new Set(((claimed ?? []) as Array<{ bank_transaction_id: string }>).map((c) => c.bank_transaction_id))
  return rows
    .filter((r) => !taken.has(r.id))
    .map((r) => ({
      id: r.id,
      amount: Number(r.amount),
      currency: r.currency,
      bill_amount: r.bill_amount == null ? null : Number(r.bill_amount),
      bill_currency: r.bill_currency,
      merchant_name: r.merchant_name,
      description: r.description,
      reference: r.reference,
      occurred_at: r.occurred_at,
      completed_at: r.completed_at,
      has_receipt: Boolean(r.receipt_path),
    }))
}

/** Find the bank line. Attaches on a confident match, otherwise stores suggestions. */
export async function matchReceipt(db: SupabaseClient, id: string): Promise<Receipt> {
  const receipt = await loadReceipt(db, id)
  if (receipt.status !== 'unmatched' && receipt.status !== 'suggested') return receipt
  const facts: ReceiptFacts = { supplier: receipt.supplier, receipt_date: receipt.receipt_date, total: receipt.total, currency: receipt.currency }
  const rejected = new Set(receipt.rejected_transaction_ids)
  const lines = (await loadCandidateLines(db, facts, id)).filter((l) => !rejected.has(l.id))
  const decision = decideMatch(facts, lines)
  const now = new Date().toISOString()
  if (decision.kind === 'auto') {
    try {
      return await attachReceipt(db, id, decision.best.id, { by: 'auto', score: decision.best.score, reason: decision.best.reason })
    } catch {
      // Raced with another receipt for the same line: fall back to a suggestion.
    }
  }
  await db
    .from('receipts')
    .update({
      status: decision.candidates.length > 0 && decision.kind !== 'none' ? 'suggested' : 'unmatched',
      suggested_transaction_ids: decision.candidates.map((c) => c.id),
      match_score: decision.candidates[0]?.score ?? null,
      match_reason: decision.candidates[0]?.reason ?? null,
      last_matched_at: now,
    })
    .eq('id', id)
  return loadReceipt(db, id)
}

/** Score the lines a person might pick for a receipt, for the review inbox. Wider than the auto window when there is no date. */
export async function scoredCandidates(db: SupabaseClient, receipt: Receipt): Promise<ScoredCandidate[]> {
  const facts: ReceiptFacts = { supplier: receipt.supplier, receipt_date: receipt.receipt_date, total: receipt.total, currency: receipt.currency }
  const lines = await loadCandidateLines(db, facts, receipt.id)
  return decideMatch(facts, lines).candidates
}

/**
 * Attach a receipt to a bank line. The file goes onto the line (and its expense)
 * only where they have none, so a receipt from Revolut is never replaced. The
 * VAT rate and suggested account fill gaps the same way.
 */
export async function attachReceipt(
  db: SupabaseClient,
  receiptId: string,
  lineId: string,
  how: { by: 'auto' | 'manual'; score?: number | null; reason?: string | null }
): Promise<Receipt> {
  const receipt = await loadReceipt(db, receiptId)
  const { data: line, error } = await db
    .from('bank_transactions')
    .select('id, direction, currency, amount, review_status, expense_id, receipt_path, tax_rate_percent, suggested_account_code')
    .eq('id', lineId)
    .maybeSingle<{
      id: string
      direction: string
      currency: string
      amount: number
      review_status: string
      expense_id: string | null
      receipt_path: string | null
      tax_rate_percent: number | null
      suggested_account_code: string | null
    }>()
  if (error) throw new Error(error.message)
  if (!line) throw new Error('Bank line not found')
  if (line.direction !== 'out') throw new Error('A receipt can only go on money out')

  const now = new Date().toISOString()
  const { error: recErr } = await db
    .from('receipts')
    .update({
      status: 'matched',
      bank_transaction_id: line.id,
      expense_id: line.expense_id,
      matched_by: how.by,
      matched_at: now,
      match_score: how.score ?? null,
      match_reason: how.reason ?? (how.by === 'manual' ? 'Matched by hand' : null),
      last_matched_at: now,
    })
    .eq('id', receiptId)
  if (recErr) throw new Error(recErr.code === '23505' ? 'Another receipt is already on that bank line' : recErr.message)

  const lineUpdate: Record<string, unknown> = {}
  if (!line.receipt_path) lineUpdate.receipt_path = receipt.file_path
  if (line.tax_rate_percent == null && receipt.vat_rate_percent != null) lineUpdate.tax_rate_percent = receipt.vat_rate_percent
  if (line.review_status === 'new' && receipt.account_code && !line.suggested_account_code) lineUpdate.suggested_account_code = receipt.account_code
  if (Object.keys(lineUpdate).length > 0) {
    const { error: lineErr } = await db.from('bank_transactions').update(lineUpdate).eq('id', line.id)
    if (lineErr) throw new Error(lineErr.message)
  }

  if (line.expense_id) await fillExpense(db, line.expense_id, receipt, line.currency, Number(line.amount))
  return loadReceipt(db, receiptId)
}

/** Put the receipt and VAT on an expense that has none. */
async function fillExpense(db: SupabaseClient, expenseId: string, receipt: Receipt, currency: string, gross: number): Promise<void> {
  const { data: exp } = await db.from('expenses').select('id, receipt_url').eq('id', expenseId).maybeSingle<{ id: string; receipt_url: string | null }>()
  if (exp && !exp.receipt_url) await db.from('expenses').update({ receipt_url: receipt.file_path }).eq('id', expenseId)
  // VAT columns come with a later migration: read and write them apart.
  const { data: vat } = await db.from('expenses').select('vat_code').eq('id', expenseId).maybeSingle<{ vat_code: string | null }>()
  const code = currency === 'GBP' ? vatCodeFromRate(receipt.vat_rate_percent) : null
  if (vat && !vat.vat_code && code) {
    const vatAmount = receipt.vat_amount != null && receipt.total != null && Math.abs(receipt.total - gross) < 0.005 ? receipt.vat_amount : vatFromGross(gross, code)
    await db.from('expenses').update({ vat_code: code, vat_amount: vatAmount }).eq('id', expenseId)
  }
}

/** Take a receipt off its bank line. The line and expense keep a file only if it was someone else's. */
export async function detachReceipt(db: SupabaseClient, receiptId: string): Promise<Receipt> {
  const receipt = await loadReceipt(db, receiptId)
  if (receipt.bank_transaction_id) {
    await db.from('bank_transactions').update({ receipt_path: null }).eq('id', receipt.bank_transaction_id).eq('receipt_path', receipt.file_path)
  }
  if (receipt.expense_id) {
    await db.from('expenses').update({ receipt_url: null }).eq('id', receipt.expense_id).eq('receipt_url', receipt.file_path)
  }
  const { error } = await db
    .from('receipts')
    .update({
      status: 'unmatched',
      rejected_transaction_ids: receipt.bank_transaction_id ? [...new Set([...receipt.rejected_transaction_ids, receipt.bank_transaction_id])] : receipt.rejected_transaction_ids,
      bank_transaction_id: null, expense_id: null, matched_by: null, matched_at: null, match_score: null, match_reason: null })
    .eq('id', receiptId)
  if (error) throw new Error(error.message)
  return matchSuggestionsOnly(db, receiptId)
}

/** Refresh suggestions without attaching (after an unmatch, so it doesn't jump straight back). */
async function matchSuggestionsOnly(db: SupabaseClient, id: string): Promise<Receipt> {
  const receipt = await loadReceipt(db, id)
  const candidates = await scoredCandidates(db, receipt)
  await db
    .from('receipts')
    .update({
      status: candidates.length > 0 ? 'suggested' : 'unmatched',
      suggested_transaction_ids: candidates.map((c) => c.id),
      last_matched_at: new Date().toISOString(),
    })
    .eq('id', id)
  return loadReceipt(db, id)
}

/** No bank line because it was paid personally: record it as an expense (it credits the director's loan in Books). */
export async function expenseFromReceipt(db: SupabaseClient, receiptId: string, userId: string, accountCode: string): Promise<Receipt> {
  const receipt = await loadReceipt(db, receiptId)
  if (receipt.status === 'matched') throw new Error('This receipt is already matched')
  if (receipt.total == null || !receipt.receipt_date) throw new Error('Enter the date and total first')
  const { data: expense, error } = await db
    .from('expenses')
    .insert({
      date: receipt.receipt_date,
      description: receipt.description ? `${receipt.supplier ?? 'Receipt'}: ${receipt.description}` : receipt.supplier ?? 'Receipt',
      amount: receipt.total,
      currency: receipt.currency ?? 'GBP',
      ledger_account_code: accountCode,
      billable: false,
      billed: false,
      tax_deductible: true,
      source: 'os',
      receipt_url: receipt.file_path,
      user_id: userId,
    })
    .select('id')
    .single<{ id: string }>()
  if (error) throw new Error(error.message)
  await fillExpense(db, expense.id, { ...receipt, file_path: receipt.file_path }, receipt.currency ?? 'GBP', receipt.total)
  const now = new Date().toISOString()
  await db
    .from('receipts')
    .update({ status: 'matched', expense_id: expense.id, account_code: accountCode, matched_by: 'manual', matched_at: now, match_reason: 'Paid personally, added as an expense' })
    .eq('id', receiptId)
  return loadReceipt(db, receiptId)
}

/**
 * Try again for receipts still waiting: bank lines often arrive after the
 * receipt (card settlement, the hourly Revolut sync). Oldest checks first.
 */
export async function rematchWaiting(db: SupabaseClient, opts: { limit?: number; deadline?: number } = {}): Promise<{ checked: number; matched: number }> {
  const since = new Date(Date.now() - 120 * 86400000).toISOString()
  const { data } = await db
    .from('receipts')
    .select('id')
    .in('status', ['unmatched', 'suggested'])
    .not('total', 'is', null)
    .gte('created_at', since)
    .order('last_matched_at', { ascending: true, nullsFirst: true })
    .limit(opts.limit ?? 40)
  let checked = 0
  let matched = 0
  for (const row of (data ?? []) as Array<{ id: string }>) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const r = await matchReceipt(db, row.id)
    checked += 1
    if (r.status === 'matched') matched += 1
  }
  return { checked, matched }
}

/** Receipts stuck in processing (a timed-out request): read them again. */
export async function processStuck(db: SupabaseClient, opts: { limit?: number; deadline?: number } = {}): Promise<number> {
  const before = new Date(Date.now() - 5 * 60000).toISOString()
  const { data } = await db.from('receipts').select('id').eq('status', 'processing').lt('created_at', before).limit(opts.limit ?? 5)
  let n = 0
  for (const row of (data ?? []) as Array<{ id: string }>) {
    if (opts.deadline && Date.now() > opts.deadline) break
    await processReceipt(db, row.id)
    n += 1
  }
  return n
}
