import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseService } from '@/lib/supabase/service'
import { appOrigin } from '@/lib/site'
import { calculateTotals, type InvoiceTotals, type QuoteLineItem, type Retainer, type RetainerLine } from '@/lib/types'
import { resolveRetainerLinks } from './links'
import { firstBillingDate } from './schedule'

/**
 * Retainer reads and writes. Writes use the service client: OS routes check
 * the session first, the cron and webhook have no session.
 */

export const RETAINER_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export interface RetainerWithLines extends Retainer {
  lines: RetainerLine[]
}

function num(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export function mapRetainer(row: Record<string, unknown>): Retainer {
  return { ...(row as unknown as Retainer), vat_rate: num(row.vat_rate), billing_day: num(row.billing_day) || 1 }
}

export function mapLine(row: Record<string, unknown>): RetainerLine {
  return { ...(row as unknown as RetainerLine), qty: num(row.qty), unit_price: num(row.unit_price) }
}

export function monthlyTotals(lines: Pick<RetainerLine, 'id' | 'description' | 'qty' | 'unit_price'>[], vatRate: number): InvoiceTotals {
  return calculateTotals(
    lines.map((l) => ({ id: l.id, description: l.description, qty: l.qty, unit_price: l.unit_price })),
    vatRate
  )
}

export async function loadRetainer(id: string, client: SupabaseClient = supabaseService): Promise<RetainerWithLines | null> {
  const { data, error } = await client.from('retainers').select('*, retainer_lines(*)').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  const row = data as Record<string, unknown> & { retainer_lines?: Record<string, unknown>[] }
  const lines = (row.retainer_lines ?? []).map(mapLine).sort((a, b) => a.sort_order - b.sort_order)
  const rest: Record<string, unknown> = { ...row }
  delete rest.retainer_lines
  return { ...mapRetainer(rest), lines }
}

export async function loadRetainerByToken(token: string): Promise<RetainerWithLines | null> {
  if (!RETAINER_TOKEN_RE.test(token)) return null
  const { data, error } = await supabaseService.from('retainers').select('id, public_token, status').eq('public_token', token).maybeSingle()
  if (error || !data || data.public_token !== token || data.status === 'cancelled') return null
  return loadRetainer(data.id as string)
}

export function directDebitUrl(token: string): string {
  return `${appOrigin()}/direct-debit/${token}`
}

/** The client's Direct Debit setup link. Idempotent. */
export async function ensureRetainerToken(id: string): Promise<string> {
  const { data, error } = await supabaseService.from('retainers').select('public_token').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('Retainer not found.')
  if (data.public_token) return data.public_token as string
  const token = randomBytes(32).toString('base64url')
  const { error: upErr } = await supabaseService.from('retainers').update({ public_token: token }).eq('id', id).is('public_token', null)
  if (upErr) throw new Error(upErr.message)
  const { data: again } = await supabaseService.from('retainers').select('public_token').eq('id', id).maybeSingle()
  return (again?.public_token as string | undefined) ?? token
}

export interface RetainerLineInput {
  package_id?: string | null
  description: string
  qty: number
  unit_price: number
}

export async function replaceRetainerLines(retainerId: string, lines: RetainerLineInput[]): Promise<void> {
  const { error: delErr } = await supabaseService.from('retainer_lines').delete().eq('retainer_id', retainerId)
  if (delErr) throw new Error(delErr.message)
  if (lines.length === 0) return
  const { error } = await supabaseService.from('retainer_lines').insert(
    lines.map((l, i) => ({
      retainer_id: retainerId,
      package_id: l.package_id ?? null,
      description: l.description,
      qty: l.qty,
      unit_price: l.unit_price,
      sort_order: i,
    }))
  )
  if (error) throw new Error(error.message)
}

/** The monthly lines a client chose on an accepted quote. */
export function monthlyLinesFromQuote(lineItems: QuoteLineItem[], countedIds: readonly string[]): RetainerLineInput[] {
  const counted = new Set(countedIds)
  return lineItems
    .filter((item) => item.billing === 'monthly' && counted.has(item.id) && Number(item.qty) * Number(item.unit_price) > 0)
    .map((item) => ({
      package_id: item.package_id ?? null,
      description: item.description.trim(),
      qty: Number(item.qty) || 1,
      unit_price: Number(item.unit_price) || 0,
    }))
}

/**
 * After a quote is accepted: one retainer for its monthly lines. Idempotent on
 * quote_id. Returns null when the accepted selection has no monthly lines.
 *
 * The retainer starts active, billing monthly from the day of acceptance (day
 * capped at the 28th). The first invoice is raised by the next morning's run,
 * so Rob can pause or edit it before anything goes to the client.
 */
export async function createRetainerFromQuote(input: {
  quoteId: string
  countedIds: readonly string[]
  signer: { name: string; email: string } | null
  today: string
}): Promise<{ id: string; token: string; created: boolean } | null> {
  const { data: existing } = await supabaseService.from('retainers').select('id').eq('quote_id', input.quoteId).maybeSingle()
  if (existing) return { id: existing.id as string, token: await ensureRetainerToken(existing.id as string), created: false }

  const { data: quote, error } = await supabaseService
    .from('quotes')
    // '*' so this still works before the engagement link SQL adds quotes.engagement_id.
    .select('*')
    .eq('id', input.quoteId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!quote) return null
  const lines = monthlyLinesFromQuote((quote.line_items as QuoteLineItem[] | null) ?? [], input.countedIds)
  if (lines.length === 0) return null

  const billingDay = Math.min(Number(input.today.slice(8, 10)) || 1, 28)
  // The proposal's engagement and project travel to the retainer, so all three link up.
  const links = await resolveRetainerLinks(supabaseService, {
    engagement_id: (quote.engagement_id as string | null | undefined) ?? null,
    project_id: (quote.project_id as string | null | undefined) ?? null,
  })
  const token = randomBytes(32).toString('base64url')
  const { data: created, error: insErr } = await supabaseService
    .from('retainers')
    .insert({
      title: (quote.title as string | null)?.trim() || `Retainer from ${quote.quote_number as string}`,
      account_id: quote.account_id ?? null,
      contact_id: quote.contact_id ?? null,
      workstream_id: quote.workstream_id ?? null,
      quote_id: quote.id,
      ...(links.engagement_id ? { engagement_id: links.engagement_id } : {}),
      ...(links.project_id ? { project_id: links.project_id } : {}),
      status: 'active',
      collection_method: 'direct_debit',
      vat_rate: Number(quote.vat_rate) || 0,
      billing_day: billingDay,
      start_date: input.today,
      next_invoice_date: firstBillingDate(input.today, billingDay),
      public_token: token,
      signer_name: input.signer?.name ?? null,
      signer_email: input.signer?.email ?? null,
    })
    .select('id')
    .single()
  if (insErr) {
    // 23505: a parallel accept made it first.
    if (insErr.code === '23505') {
      const { data: again } = await supabaseService.from('retainers').select('id').eq('quote_id', input.quoteId).maybeSingle()
      if (again) return { id: again.id as string, token: await ensureRetainerToken(again.id as string), created: false }
    }
    throw new Error(insErr.message)
  }
  await replaceRetainerLines(created.id as string, lines)
  return { id: created.id as string, token, created: true }
}

/** Retainer id for a quote, if one was made. Tolerant of the migration not being run. */
export async function retainerForQuote(quoteId: string): Promise<{ id: string; public_token: string | null; mandate_status: string | null } | null> {
  const { data, error } = await supabaseService.from('retainers').select('id, public_token, mandate_status').eq('quote_id', quoteId).maybeSingle()
  if (error || !data) return null
  return data as { id: string; public_token: string | null; mandate_status: string | null }
}

/** Mandate states GoCardless can collect against (submitted mandates collect once active). */
export const MANDATE_USABLE = new Set(['pending_submission', 'submitted', 'active'])

export const MANDATE_LABEL: Record<string, string> = {
  pending_customer_approval: 'Waiting for the client',
  pending_submission: 'Being set up',
  submitted: 'Being set up',
  active: 'Active',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  consumed: 'Used up',
  blocked: 'Blocked',
  suspended_by_payer: 'Suspended by the client',
}
