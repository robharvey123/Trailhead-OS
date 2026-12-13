import { createClient } from '@/lib/supabase/server'
import {
  calculateTotals as calculateInvoiceTotals,
  type Account,
  type Contact,
  type Enquiry,
  type Invoice,
  type PricingTier,
  type InvoiceTotals,
  type ProjectStatus,
  type QuoteDraftContent,
  type Quote,
  type QuoteListItem,
  type QuoteLineItem,
  type QuoteStatus,
  type QuoteVersion,
} from '@/lib/types'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

type QuoteRow = Quote & {
  accounts: Account | null
  contacts: Contact | null
  enquiries: Enquiry | null
  pricing_tiers: PricingTier | null
  projects: { id: string; name: string; status: ProjectStatus } | null
  workstreams: { slug: string; label: string; colour: string } | null
}

async function getSupabase(client?: SupabaseClient) {
  return client ?? createClient()
}

function mapQuote(row: QuoteRow): QuoteListItem {
  return {
    ...row,
    account: row.accounts ?? undefined,
    account_name: row.accounts?.name ?? null,
    contact: row.contacts ?? undefined,
    contact_name: row.contacts?.name ?? null,
    contact_company: row.contacts?.company ?? null,
    pricing_tier: row.pricing_tiers ?? undefined,
    project: row.projects ?? undefined,
    workstream: row.workstreams ?? undefined,
    enquiry: row.enquiries ?? undefined,
    invoice: null,
    totals: calculateTotals(row.line_items ?? [], row.vat_rate),
  }
}

export function calculateTotals(
  line_items: QuoteLineItem[],
  vat_rate: number
): InvoiceTotals {
  return calculateInvoiceTotals(line_items, vat_rate)
}

export async function getQuotes(
  filters: {
    status?: QuoteStatus
    workstream_id?: string
    account_id?: string
    contact_id?: string
    project_id?: string
  } = {},
  client?: SupabaseClient
): Promise<QuoteListItem[]> {
  const supabase = await getSupabase(client)
  let query = supabase
    .from('quotes')
    .select('*, accounts(*), contacts(*), enquiries(*), pricing_tiers(*), projects(id, name, status), workstreams(slug, label, colour)')
    .is('deleted_at', null)
    .order('issue_date', { ascending: false })
    .order('created_at', { ascending: false })

  if (filters.status) {
    query = query.eq('status', filters.status)
  }

  if (filters.workstream_id) {
    query = query.eq('workstream_id', filters.workstream_id)
  }

  if (filters.account_id) {
    query = query.eq('account_id', filters.account_id)
  }

  if (filters.contact_id) {
    query = query.eq('contact_id', filters.contact_id)
  }

  if (filters.project_id) {
    query = query.eq('project_id', filters.project_id)
  }

  const { data, error } = await query

  if (error) {
    throw new Error(error.message || 'Failed to load quotes')
  }

  const rows = (data ?? []) as QuoteRow[]
  const invoiceIds = rows
    .map((row) => row.converted_invoice_id)
    .filter((value): value is string => Boolean(value))

  const invoicesById = new Map<string, Invoice>()

  if (invoiceIds.length > 0) {
    const { data: invoices, error: invoicesError } = await supabase
      .from('invoices')
      .select('*')
      .in('id', invoiceIds)

    if (invoicesError) {
      throw new Error(invoicesError.message || 'Failed to load converted invoices')
    }

    for (const invoice of invoices ?? []) {
      invoicesById.set(invoice.id, invoice as Invoice)
    }
  }

  return rows.map((row) => ({
    ...mapQuote(row),
    invoice: row.converted_invoice_id ? invoicesById.get(row.converted_invoice_id) ?? null : null,
  }))
}

export async function getQuoteById(
  id: string,
  client?: SupabaseClient
): Promise<QuoteListItem | null> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('quotes')
    .select('*, accounts(*), contacts(*), enquiries(*), pricing_tiers(*), projects(id, name, status), workstreams(slug, label, colour)')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle()

  if (error) {
    throw new Error(error.message || 'Failed to load quote')
  }

  if (!data) {
    return null
  }

  let invoice: Invoice | null = null
  if (data.converted_invoice_id) {
    const { data: invoiceData, error: invoiceError } = await supabase
      .from('invoices')
      .select('*')
      .eq('id', data.converted_invoice_id)
      .maybeSingle()

    if (invoiceError) {
      throw new Error(invoiceError.message || 'Failed to load converted invoice')
    }

    invoice = (invoiceData as Invoice | null) ?? null
  }

  return {
    ...mapQuote(data as QuoteRow),
    invoice,
  }
}

type QuoteMutationInput = Omit<Quote, 'id' | 'quote_number' | 'created_at' | 'updated_at'> | Partial<Quote>

function sanitizeText(value: string | undefined) {
  return value?.trim() || null
}

/**
 * Foreign keys: an empty or blank string means "none". Forms send '' for an
 * unset select, and Postgres rejects '' for a uuid column with
 * 'invalid input syntax for type uuid: ""', so every quote write goes through here.
 */
function idOrNull(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function sanitizeQuotePayload(data: QuoteMutationInput) {
  const payload: Record<string, unknown> = {}

  if ('account_id' in data) payload.account_id = idOrNull(data.account_id)
  if ('contact_id' in data) payload.contact_id = idOrNull(data.contact_id)
  if ('workstream_id' in data) payload.workstream_id = idOrNull(data.workstream_id)
  if ('enquiry_id' in data) payload.enquiry_id = idOrNull(data.enquiry_id)
  if ('project_id' in data) payload.project_id = idOrNull(data.project_id)
  if ('engagement_id' in data) payload.engagement_id = idOrNull(data.engagement_id)
  if ('pricing_tier_id' in data) payload.pricing_tier_id = idOrNull(data.pricing_tier_id)
  if ('status' in data) payload.status = data.status
  if ('pricing_type' in data) payload.pricing_type = data.pricing_type
  if ('title' in data) payload.title = typeof data.title === 'string' ? data.title.trim() : data.title
  if ('summary' in data) payload.summary = sanitizeText(data.summary)
  if ('estimated_hours' in data) payload.estimated_hours = data.estimated_hours ?? null
  if ('estimated_timeline' in data) payload.estimated_timeline = sanitizeText(data.estimated_timeline)
  if ('draft_content' in data) payload.draft_content = data.draft_content ?? null
  if ('final_content' in data) payload.final_content = data.final_content ?? null
  if ('version' in data) payload.version = data.version ?? 1
  if ('generated_at' in data) payload.generated_at = data.generated_at ?? null
  if ('sent_at' in data) payload.sent_at = data.sent_at ?? null
  if ('created_by_id' in data) payload.created_by_id = data.created_by_id ?? null
  if ('scope' in data) payload.scope = data.scope ?? []
  if ('line_items' in data) payload.line_items = data.line_items ?? []
  if ('vat_rate' in data) payload.vat_rate = data.vat_rate ?? 20
  if ('valid_until' in data) payload.valid_until = data.valid_until ?? null
  if ('payment_terms' in data) {
    payload.payment_terms =
      sanitizeText(data.payment_terms) ??
      'Payment terms: 50% deposit on acceptance, 50% on completion.'
  }
  if ('notes' in data) payload.notes = sanitizeText(data.notes)
  if ('internal_notes' in data) payload.internal_notes = sanitizeText(data.internal_notes ?? undefined)
  // public_token, published_at, first_viewed_at, last_viewed_at and view_count are
  // deliberately absent: only the publish, revoke and view paths write them.
  if ('complexity_breakdown' in data) {
    payload.complexity_breakdown = data.complexity_breakdown ?? null
  }
  if ('converted_invoice_id' in data) payload.converted_invoice_id = idOrNull(data.converted_invoice_id)
  if ('ai_generated' in data) payload.ai_generated = data.ai_generated ?? false
  if ('ai_generated_at' in data) payload.ai_generated_at = data.ai_generated_at ?? null
  if ('issue_date' in data) payload.issue_date = data.issue_date

  return payload
}

/**
 * A quote on a project under an engagement takes that engagement when it has
 * none, so its proposal shows on the engagement and an accepted retainer links
 * to both. Skipped before the link SQL is run (the row has no engagement_id key).
 */
async function inheritProjectEngagement(supabase: SupabaseClient, row: QuoteRow): Promise<QuoteRow> {
  const record = row as unknown as Record<string, unknown>
  if (!('engagement_id' in record) || record.engagement_id || !record.project_id) return row
  const { data: project } = await supabase.from('projects').select('engagement_id').eq('id', record.project_id as string).maybeSingle()
  const engagementId = (project?.engagement_id as string | null | undefined) ?? null
  if (!engagementId) return row
  const { error } = await supabase.from('quotes').update({ engagement_id: engagementId }).eq('id', record.id as string)
  return error ? row : ({ ...record, engagement_id: engagementId } as unknown as QuoteRow)
}

export async function createQuote(
  data: Omit<Quote, 'id' | 'quote_number' | 'created_at' | 'updated_at'>,
  client?: SupabaseClient
): Promise<QuoteListItem> {
  const supabase = await getSupabase(client)
  const payload = sanitizeQuotePayload(data) as Record<string, unknown>

  if (!payload.title) {
    throw new Error('title is required')
  }

  const { data: quote, error } = await supabase
    .from('quotes')
    .insert(payload)
    .select('*, accounts(*), contacts(*), enquiries(*), pricing_tiers(*), projects(id, name, status), workstreams(slug, label, colour)')
    .single()

  if (error) {
    throw new Error(error.message || 'Failed to create quote')
  }

  return mapQuote(await inheritProjectEngagement(supabase, quote as QuoteRow))
}

export async function updateQuote(
  id: string,
  data: Partial<Quote>,
  client?: SupabaseClient
): Promise<QuoteListItem> {
  const supabase = await getSupabase(client)
  const patch = sanitizeQuotePayload(data) as Record<string, unknown>

  if (patch.title !== undefined && !patch.title) {
    throw new Error('title is required')
  }

  const { data: quote, error } = await supabase
    .from('quotes')
    .update(patch)
    .eq('id', id)
    .select('*, accounts(*), contacts(*), enquiries(*), pricing_tiers(*), projects(id, name, status), workstreams(slug, label, colour)')
    .single()

  if (error) {
    throw new Error(error.message || 'Failed to update quote')
  }

  return mapQuote(await inheritProjectEngagement(supabase, quote as QuoteRow))
}

/** Soft-delete: stamp deleted_at. Never hard-deletes (matches softDeleteInvoice).
 *  Every reader filters `deleted_at is null`; restore by setting it back to null. */
export async function softDeleteQuote(id: string, client?: SupabaseClient): Promise<void> {
  const supabase = await getSupabase(client)
  const { error } = await supabase
    .from('quotes')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', id)
    .is('deleted_at', null)
  if (error) throw new Error(error.message || 'Failed to delete quote')
}

export async function getLatestDraftQuoteByEnquiryId(
  enquiryId: string,
  client?: SupabaseClient
): Promise<QuoteListItem | null> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('quotes')
    .select('id')
    .eq('enquiry_id', enquiryId)
    .is('deleted_at', null)
    .in('status', ['draft', 'review'])
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new Error(error.message || 'Failed to load draft quote')
  }

  if (!data?.id) {
    return null
  }

  return getQuoteById(data.id, supabase)
}

export async function createQuoteVersion(
  quoteId: string,
  version: number,
  content: QuoteDraftContent,
  client?: SupabaseClient
): Promise<QuoteVersion> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('quote_versions')
    .insert({
      quote_id: quoteId,
      version,
      content,
      generated_at: new Date().toISOString(),
    })
    .select('*')
    .single()

  if (error) {
    throw new Error(error.message || 'Failed to create quote version')
  }

  return data as QuoteVersion
}

export async function getQuoteVersions(
  quoteId: string,
  client?: SupabaseClient
): Promise<QuoteVersion[]> {
  const supabase = await getSupabase(client)
  const { data, error } = await supabase
    .from('quote_versions')
    .select('*')
    .eq('quote_id', quoteId)
    .order('version', { ascending: false })

  if (error) {
    throw new Error(error.message || 'Failed to load quote versions')
  }

  return (data ?? []) as QuoteVersion[]
}
