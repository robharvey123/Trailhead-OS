import { NextResponse } from 'next/server'
import { sendInvoicePaidNotification } from '@/lib/stripe/notifications'
import { supabaseService } from '@/lib/supabase/service'
import { calculateTotals, type InvoiceStatus, type LineItem, type TaskPriority, type TouchpointType } from '@/lib/types'
import { SUPPORTED_CURRENCIES, isSupportedCurrency, quoteToRateToGbp, rateToGbpToQuote } from '@/lib/money'
import { DEFAULT_EXPENSE_ACCOUNT, expenseAccountLabel, expenseAccountOf, resolveExpenseAccount } from '@/lib/books/expense-accounts'

const TASK_PRIORITIES = new Set<TaskPriority>(['low', 'medium', 'high', 'urgent'])
const CONTACT_STATUSES = new Set(['lead', 'active', 'inactive', 'archived'])
// Same set as EnquiryStatus in lib/types.ts and the UI route /api/enquiries/[id].
const ENQUIRY_STATUSES = new Set([
  'new', 'reviewed', 'converted', 'received', 'under_review', 'quoted', 'closed',
])
const INVOICE_STATUSES = new Set<InvoiceStatus>(['draft', 'sent', 'part_paid', 'paid', 'overdue', 'cancelled'])
const PROJECT_STATUSES = new Set(['planning', 'active', 'on_hold', 'completed', 'cancelled'])
const ACCOUNT_STATUSES = new Set([
  'prospect', 'contacted', 'active', 'listed', 'declined', 'on_hold', 'inactive', 'archived',
])
const COWORK_COLUMNS = {
  backlog: 'Backlog',
  'in-progress': 'In progress',
  review: 'Review',
  done: 'Done',
} as const

type CoworkColumnKey = keyof typeof COWORK_COLUMNS
type RelationValue<T> = T | T[] | null

type WorkstreamShape = {
  id: string
  slug: string
  label: string
}

type NamedRelation = {
  id: string
  name: string
}

type TaskRow = {
  id: string
  title: string
  description: string | null
  priority: TaskPriority
  due_date: string | null
  start_date: string | null
  completed_at: string | null
  is_master_todo: boolean
  workstream_id: string | null
  project_id: string | null
  phase_id: string | null
  column_id: string | null
  contact_id: string | null
  account_id: string | null
  due_time: string | null
  estimated_hours: number | null
  actual_hours: number | null
  tags: string[] | null
  created_at: string
  updated_at: string
  workstreams?: RelationValue<WorkstreamShape>
  projects?: RelationValue<NamedRelation>
  board_columns?: RelationValue<{ label: string }>
  contacts?: RelationValue<NamedRelation>
  accounts?: RelationValue<NamedRelation>
}

type CalendarEventRow = {
  id: string
  title: string
  start_at: string
  end_at: string
  all_day: boolean
  location: string | null
  description: string | null
  colour: string | null
  workstream_id: string | null
  contact_id: string | null
  project_id: string | null
  engagement_id: string | null
  source: string | null
  read_only: boolean | null
  created_at: string
  updated_at: string
  workstreams?: RelationValue<WorkstreamShape>
  gcal_sync?: RelationValue<{ id: string }>
}

type ContactRow = {
  id: string
  name: string
  company: string | null
  email: string | null
  phone: string | null
  role: string | null
  workstream_id: string | null
  account_id: string | null
  status: string
  notes: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  postcode: string | null
  country: string | null
  channel: string | null
  website: string | null
  tags: string[] | null
  do_not_email: boolean | null
  do_not_call: boolean | null
  created_at: string
  updated_at: string
  workstreams?: RelationValue<WorkstreamShape>
  accounts?: RelationValue<NamedRelation>
}

type InvoiceRow = {
  id: string
  invoice_number: string
  account_id: string | null
  contact_id: string | null
  workstream_id: string | null
  engagement_id: string | null
  status: InvoiceStatus
  issue_date: string
  due_date: string | null
  line_items: LineItem[] | null
  vat_rate: number | string | null
  notes: string | null
  currency: string | null
  fx_rate_to_gbp: number | string | null
  fx_rate_quote: number | string | null
  fx_rate_date: string | null
  fx_rate_source: string | null
  stripe_payment_link: string | null
  paid_at: string | null
  created_at: string
  updated_at: string
  accounts?: RelationValue<NamedRelation>
  contacts?: RelationValue<NamedRelation>
  workstreams?: RelationValue<WorkstreamShape>
  engagements?: RelationValue<{ id: string; name: string; code: string | null }>
}

type AccountRow = {
  id: string
  name: string
  status: string
  industry: string | null
  channel: string | null
  source: string | null
  website: string | null
  country: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  postcode: string | null
  notes: string | null
  tags: string[] | null
  workstream_id: string | null
  default_hourly_rate: number | string | null
  hq_address: string | null
  size: string | null
  email_contact: string | null
  vat_number: string | null
  company_number: string | null
  billing_email: string | null
  payment_terms_days: number | null
  po_required: boolean | null
  created_at: string
  updated_at: string
  workstreams?: RelationValue<WorkstreamShape>
}

type TouchpointRow = {
  id: string
  type: TouchpointType
  subject: string
  body: string | null
  occurred_at: string
  created_at: string
  account?: RelationValue<NamedRelation>
  contact?: RelationValue<NamedRelation>
  engagement?: RelationValue<{ id: string; code: string | null; name: string }>
}

type TimeEntryRow = {
  id: string
  entry_date: string
  duration_minutes: number
  description: string | null
  billable: boolean
  rate_snapshot: number | string | null
  currency_snapshot: string
  source: string
  engagement_id: string | null
  project_id: string | null
  task_id: string | null
  account_id: string | null
  created_at: string
  engagements?: RelationValue<{ id: string; name: string; code: string | null }>
  projects?: RelationValue<NamedRelation>
  accounts?: RelationValue<NamedRelation>
  task?: RelationValue<{ id: string; title: string }>
}

type EnquiryRow = {
  id: string
  biz_name: string
  contact_name: string
  contact_email: string | null
  contact_phone: string | null
  biz_type: string | null
  project_type: string | null
  top_features: string[] | null
  pain_points: string | null
  timeline: string | null
  budget: string | null
  status: string
  internal_notes?: string | null
  internal_notes_updated_at?: string | null
  converted_contact_id?: string | null
  account_id?: string | null
  project_id?: string | null
  created_at: string
}

type ProjectRow = {
  id: string
  name: string
  description: string | null
  brief: string | null
  status: string
  workstream_id: string
  account_id: string | null
  engagement_id: string | null
  pricing_tier_id: string | null
  start_date: string | null
  end_date: string | null
  estimated_end_date: string | null
  ai_planned: boolean
  created_at: string
  updated_at: string
  workstreams?: RelationValue<WorkstreamShape>
  accounts?: RelationValue<NamedRelation>
  engagements?: RelationValue<{ id: string; code: string | null; name: string }>
  pricing_tiers?: RelationValue<{ id: string; slug: string; name: string }>
}

export const TASK_SELECT = `
  id,
  title,
  description,
  priority,
  due_date,
  start_date,
  completed_at,
  is_master_todo,
  workstream_id,
  project_id,
  phase_id,
  column_id,
  contact_id,
  account_id,
  due_time,
  estimated_hours,
  actual_hours,
  tags,
  created_at,
  updated_at,
  workstreams(id, slug, label),
  projects(id, name),
  board_columns(label),
  contacts(id, name),
  accounts(id, name)
`

export const CALENDAR_EVENT_SELECT = `
  id,
  title,
  start_at,
  end_at,
  all_day,
  location,
  description,
  colour,
  workstream_id,
  contact_id,
  project_id,
  engagement_id,
  source,
  read_only,
  created_at,
  updated_at,
  workstreams(id, slug, label),
  gcal_sync(id)
`

export const CONTACT_SELECT = `
  id,
  name,
  company,
  email,
  phone,
  role,
  workstream_id,
  account_id,
  status,
  notes,
  address_line1,
  address_line2,
  city,
  postcode,
  country,
  channel,
  website,
  tags,
  do_not_email,
  do_not_call,
  created_at,
  updated_at,
  workstreams(id, slug, label),
  accounts!account_id(id, name)
`

export const INVOICE_SELECT = `
  id,
  invoice_number,
  account_id,
  contact_id,
  workstream_id,
  engagement_id,
  status,
  issue_date,
  due_date,
  line_items,
  vat_rate,
  notes,
  currency,
  fx_rate_to_gbp,
  fx_rate_quote,
  fx_rate_date,
  fx_rate_source,
  stripe_payment_link,
  paid_at,
  created_at,
  updated_at,
  accounts(id, name),
  contacts(id, name),
  workstreams(id, slug, label),
  engagements(id, name, code)
`

export const ACCOUNT_SELECT = `
  id,
  name,
  status,
  industry,
  channel,
  source,
  website,
  country,
  address_line1,
  address_line2,
  city,
  postcode,
  notes,
  tags,
  workstream_id,
  default_hourly_rate,
  hq_address,
  size,
  email_contact,
  vat_number,
  company_number,
  billing_email,
  payment_terms_days,
  po_required,
  created_at,
  updated_at,
  workstreams(id, slug, label)
`

export const TOUCHPOINT_SELECT = `
  id, type, subject, body, occurred_at, created_at,
  account:accounts(id,name),
  contact:contacts(id,name),
  engagement:engagements(id,code,name)
`

export const TIME_ENTRY_SELECT = `
  id,
  entry_date,
  duration_minutes,
  description,
  client_description,
  billable,
  billed,
  invoice_id,
  rate_snapshot,
  currency_snapshot,
  source,
  engagement_id,
  project_id,
  task_id,
  account_id,
  created_at,
  engagements(id, name, code),
  projects(id, name),
  accounts(id, name),
  task:engagement_tasks(id, title)
`

export const EXPENSE_SELECT = `
  id,
  date,
  description,
  amount,
  currency,
  category,
  ledger_account_code,
  billable,
  billed,
  tax_deductible,
  notes,
  receipt_url,
  source,
  engagement_id,
  project_id,
  account_id,
  invoice_id,
  created_at,
  updated_at,
  engagements(id, code, name),
  projects(id, name),
  accounts(id, name),
  invoices(id, invoice_number)
`

export const ENQUIRY_SELECT =
  'id, biz_name, contact_name, contact_email, contact_phone, biz_type, project_type, top_features, pain_points, timeline, budget, status, internal_notes, internal_notes_updated_at, converted_contact_id, account_id, project_id, created_at'

export const PROJECT_SELECT = `
  id,
  name,
  description,
  brief,
  status,
  workstream_id,
  account_id,
  engagement_id,
  pricing_tier_id,
  start_date,
  end_date,
  estimated_end_date,
  ai_planned,
  created_at,
  updated_at,
  workstreams(id, slug, label),
  accounts(id, name),
  engagements(id, code, name),
  pricing_tiers(id, slug, name)
`

export class CoworkApiError extends Error {
  status: number
  /** Extra keys merged into the JSON error body (e.g. supplied/accepted). */
  details?: Record<string, unknown>

  constructor(message: string, status = 400, details?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.details = details
  }
}

/**
 * The 400 for "body had keys but none were recognised". A bare
 * `No changes supplied` for both an empty body and a typo'd field name cost
 * twenty minutes of live probing (23 Aug) — name the accepted fields instead.
 * Callers keep `No changes supplied` for a genuinely empty body.
 */
export function noRecognisedFieldsError(
  body: Record<string, unknown>,
  accepted: string[]
) {
  return new CoworkApiError('No recognised fields', 400, {
    supplied: Object.keys(body),
    accepted,
  })
}

export function jsonError(error: unknown, fallbackMessage: string) {
  if (error instanceof CoworkApiError) {
    return NextResponse.json(
      { error: error.message, ...(error.details ?? {}) },
      { status: error.status }
    )
  }

  return NextResponse.json(
    { error: error instanceof Error ? error.message : fallbackMessage },
    { status: 500 }
  )
}

function firstRelation<T>(value: RelationValue<T> | undefined) {
  if (Array.isArray(value)) {
    return value[0] ?? null
  }

  return value ?? null
}

export function optionalString(value: unknown) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

export function requiredString(value: unknown, field: string) {
  const trimmed = optionalString(value)
  if (!trimmed) {
    throw new CoworkApiError(`${field} is required`, 400)
  }
  return trimmed
}

export function optionalDate(value: unknown, field: string) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new CoworkApiError(`${field} must be YYYY-MM-DD`, 400)
  }
  return value
}

export function parseDateParam(value: string | null, field: string) {
  if (!value) return null
  return optionalDate(value, field)
}

export function optionalIsoDatetime(value: unknown, field: string) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string') {
    throw new CoworkApiError(`${field} must be an ISO datetime`, 400)
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw new CoworkApiError(`${field} must be an ISO datetime`, 400)
  }

  return parsed.toISOString()
}

export function parsePriority(value: unknown, fallback: TaskPriority = 'medium') {
  if (value === null || value === undefined || value === '') {
    return fallback
  }
  if (typeof value !== 'string') {
    throw new CoworkApiError('priority must be low, medium, high, or urgent', 400)
  }
  const priority = value.toLowerCase() as TaskPriority
  if (!TASK_PRIORITIES.has(priority)) {
    throw new CoworkApiError('priority must be low, medium, high, or urgent', 400)
  }
  return priority
}

export function parseContactStatus(value: unknown, fallback = 'lead') {
  if (value === null || value === undefined || value === '') {
    return fallback
  }
  if (typeof value !== 'string' || !CONTACT_STATUSES.has(value)) {
    throw new CoworkApiError('status must be lead, active, inactive, or archived', 400)
  }
  return value
}

export function parseEnquiryStatus(value: string | null, fallback = 'new') {
  if (!value) return fallback
  if (!ENQUIRY_STATUSES.has(value)) {
    throw new CoworkApiError(`status must be one of ${[...ENQUIRY_STATUSES].join(', ')}`, 400)
  }
  return value
}

export function parseInvoiceStatus(value: unknown, fallback: InvoiceStatus = 'draft') {
  if (value === null || value === undefined || value === '') {
    return fallback
  }
  if (typeof value !== 'string' || !INVOICE_STATUSES.has(value as InvoiceStatus)) {
    throw new CoworkApiError('status must be draft, sent, part_paid, paid, overdue, or cancelled', 400)
  }
  return value as InvoiceStatus
}

export function parseInvoiceListStatus(value: string | null) {
  if (!value) return undefined
  if (!INVOICE_STATUSES.has(value as InvoiceStatus)) {
    throw new CoworkApiError('status must be draft, sent, part_paid, paid, overdue, or cancelled', 400)
  }
  return value as InvoiceStatus
}

export function parseTaskDueFilter(value: string | null) {
  const due = value ?? 'all'
  if (!['today', 'overdue', 'this_week', 'all'].includes(due)) {
    throw new CoworkApiError('due must be today, overdue, this_week, or all', 400)
  }
  return due as 'today' | 'overdue' | 'this_week' | 'all'
}

export function parseColumnKey(value: unknown) {
  if (typeof value !== 'string' || !(value in COWORK_COLUMNS)) {
    throw new CoworkApiError('column must be backlog, in-progress, review, or done', 400)
  }
  return value as CoworkColumnKey
}

export function parseProjectStatus(value: unknown, fallback = 'planning') {
  if (value === null || value === undefined || value === '') {
    return fallback
  }
  if (typeof value !== 'string' || !PROJECT_STATUSES.has(value)) {
    throw new CoworkApiError(
      'status must be planning, active, on_hold, completed, or cancelled',
      400
    )
  }
  return value
}

export function parseBooleanParam(value: string | null) {
  if (value === 'true') return true
  if (value === 'false') return false
  return undefined
}

export function parseLimit(
  value: string | null,
  fallback: number,
  max = 200
) {
  if (!value) {
    return fallback
  }

  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new CoworkApiError(`limit must be a positive integer up to ${max}`, 400)
  }

  return parsed
}

export function todayDate() {
  return new Date().toISOString().slice(0, 10)
}

export function addDays(date: string, days: number) {
  const next = new Date(`${date}T00:00:00.000Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

export function startOfDayIso(date: string) {
  return `${date}T00:00:00.000Z`
}

export function endOfDayIso(date: string) {
  return `${date}T23:59:59.999Z`
}

export async function getWorkstreamBySlug(slug: string) {
  const { data, error } = await supabaseService
    .from('workstreams')
    .select('id, slug, label')
    .eq('slug', slug)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load workstream', 500)
  }

  if (!data) {
    throw new CoworkApiError(`Unknown workstream: ${slug}`, 400)
  }

  return data as WorkstreamShape
}

export async function maybeGetWorkstreamBySlug(slug: string | null) {
  if (!slug) {
    return null
  }

  return getWorkstreamBySlug(slug)
}

export async function getColumnIdForWorkstream(workstreamId: string, column: CoworkColumnKey) {
  const { data, error } = await supabaseService
    .from('board_columns')
    .select('id')
    .eq('workstream_id', workstreamId)
    .eq('label', COWORK_COLUMNS[column])
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load board column', 500)
  }

  if (!data) {
    throw new CoworkApiError(`Column ${column} not found for workstream`, 400)
  }

  return data.id as string
}

export async function getTaskById(id: string) {
  const { data, error } = await supabaseService
    .from('tasks')
    .select(TASK_SELECT)
    .eq('id', id)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load task', 500)
  }

  if (!data) {
    throw new CoworkApiError('Task not found', 404)
  }

  return data as TaskRow
}

export async function getCalendarEventById(id: string) {
  const { data, error } = await supabaseService
    .from('calendar_events')
    .select(CALENDAR_EVENT_SELECT)
    .eq('id', id)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load calendar event', 500)
  }

  if (!data) {
    throw new CoworkApiError('Calendar event not found', 404)
  }

  return data as CalendarEventRow
}

export async function getContactById(id: string) {
  const { data, error } = await supabaseService
    .from('contacts')
    .select(CONTACT_SELECT)
    .eq('id', id)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load contact', 500)
  }

  if (!data) {
    throw new CoworkApiError('Contact not found', 404)
  }

  return data as ContactRow
}

export async function getInvoiceById(id: string) {
  const { data, error } = await supabaseService
    .from('invoices')
    .select(INVOICE_SELECT)
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load invoice', 500)
  }

  if (!data) {
    throw new CoworkApiError('Invoice not found', 404)
  }

  return data as InvoiceRow
}

export async function getProjectById(id: string) {
  const { data, error } = await supabaseService
    .from('projects')
    .select(PROJECT_SELECT)
    .eq('id', id)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load project', 500)
  }

  if (!data) {
    throw new CoworkApiError('Project not found', 404)
  }

  return data as ProjectRow
}

export async function findAccountByName(name: string) {
  const { data, error } = await supabaseService
    .from('accounts')
    .select('id, name')
    .eq('record_type', 'sales')
    .ilike('name', name)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load account', 500)
  }

  return data as NamedRelation | null
}

export async function findContactByName(name: string) {
  const { data, error } = await supabaseService
    .from('contacts')
    .select('id, name, account_id')
    .ilike('name', name)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new CoworkApiError(error.message || 'Failed to load contact', 500)
  }

  return data as { id: string; name: string; account_id: string | null } | null
}


export function parseLineItems(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new CoworkApiError('line_items must contain at least one item', 400)
  }

  const lineItems = value.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new CoworkApiError('Each line item must be an object', 400)
    }

    const record = item as Record<string, unknown>
    const description = requiredString(record.description, 'line_items.description')
    const qty = Number(record.qty)
    const unitPrice = Number(record.unit_price)

    if (!Number.isFinite(qty) || qty <= 0) {
      throw new CoworkApiError('line_items.qty must be a positive number', 400)
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new CoworkApiError('line_items.unit_price must be zero or greater', 400)
    }

    return {
      id: typeof record.id === 'string' && record.id.trim() ? record.id : crypto.randomUUID(),
      description,
      qty,
      unit_price: unitPrice,
    }
  })

  const totals = calculateTotals(lineItems, 0)
  if (!Number.isFinite(totals.subtotal)) {
    throw new CoworkApiError('Invalid line items', 400)
  }

  return lineItems
}

export function parseVatRate(value: unknown, fallback = 20) {
  if (value === null || value === undefined || value === '') {
    return fallback
  }
  const vatRate = Number(value)
  if (!Number.isFinite(vatRate) || vatRate < 0) {
    throw new CoworkApiError('vat_rate must be a number greater than or equal to 0', 400)
  }
  return vatRate
}

export type InvoiceCurrencyFields = {
  currency: string
  fx_rate_to_gbp: number
  fx_rate_quote: number | null
  fx_rate_date: string | null
  fx_rate_source: string | null
}

/**
 * Validate + normalise the currency/FX fields for a create or patch. Rules:
 * currency must be a supported ISO code; GBP is always rate 1.0. A non-GBP
 * currency must supply a rate as EITHER fx_rate_quote (1 GBP = N foreign, e.g.
 * 1.3481 — preferred) OR fx_rate_to_gbp (the inverse); one is derived from the
 * other at full precision. Neither supplied is REJECTED (never silently 1.0).
 */
export function parseInvoiceCurrencyFields(body: Record<string, unknown>): InvoiceCurrencyFields {
  const currency = (optionalString(body.currency) ?? 'GBP').toUpperCase()
  if (!isSupportedCurrency(currency)) {
    throw new CoworkApiError(`Unsupported currency: ${currency}. Supported: ${SUPPORTED_CURRENCIES.join(', ')}`, 400)
  }
  if (currency === 'GBP') {
    return { currency, fx_rate_to_gbp: 1, fx_rate_quote: null, fx_rate_date: null, fx_rate_source: null }
  }

  const quoteRaw = body.fx_rate_quote
  const rateRaw = body.fx_rate_to_gbp
  let quote: number | null = null
  let rateToGbp: number

  if (quoteRaw !== undefined && quoteRaw !== null && quoteRaw !== '') {
    quote = Number(quoteRaw)
    if (!Number.isFinite(quote) || quote <= 0) throw new CoworkApiError('fx_rate_quote must be a positive number (1 GBP = N foreign)', 400)
    rateToGbp = quoteToRateToGbp(quote)
  } else if (rateRaw !== undefined && rateRaw !== null && rateRaw !== '') {
    rateToGbp = Number(rateRaw)
    if (!Number.isFinite(rateToGbp) || rateToGbp <= 0) throw new CoworkApiError('fx_rate_to_gbp must be a positive number', 400)
    quote = rateToGbpToQuote(rateToGbp)
  } else {
    throw new CoworkApiError(`A rate is required for ${currency} invoices: supply fx_rate_quote (1 GBP = N ${currency}) or fx_rate_to_gbp.`, 400)
  }

  // Sanity band. No supported pair is anywhere near these bounds (1 GBP is ~1.3
  // USD, ~1.15 EUR, ~14 SEK). A quote like 3500 means someone typed the amount
  // into the rate box, which would bill the client thousands of times over.
  if (quote < 0.02 || quote > 1000) {
    throw new CoworkApiError(`That exchange rate looks wrong: 1 GBP = ${quote} ${currency}. Enter the rate (e.g. ~1.3 for USD), not the amount.`, 400)
  }

  return {
    currency,
    fx_rate_to_gbp: rateToGbp,
    fx_rate_quote: quote,
    fx_rate_date: optionalDate(body.fx_rate_date, 'fx_rate_date'),
    fx_rate_source: optionalString(body.fx_rate_source),
  }
}

/** Optional numeric field: null when unset, else a finite number (>= 0 unless allowNegative). */
export function optionalNumber(value: unknown, field: string, { allowNegative = false } = {}) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  if (!Number.isFinite(num) || (!allowNegative && num < 0)) {
    throw new CoworkApiError(`${field} must be a ${allowNegative ? '' : 'non-negative '}number`, 400)
  }
  return num
}

/** Required positive integer (e.g. duration_minutes). */
export function requiredPositiveInt(value: unknown, field: string) {
  const num = Number(value)
  if (!Number.isInteger(num) || num <= 0) {
    throw new CoworkApiError(`${field} must be a positive integer`, 400)
  }
  return num
}

export function parseBooleanBody(value: unknown, field: string) {
  if (value === null || value === undefined) return undefined
  if (typeof value !== 'boolean') {
    throw new CoworkApiError(`${field} must be a boolean`, 400)
  }
  return value
}

/** Tags: an array of non-empty strings, or null to leave unset. */
export function parseTags(value: unknown) {
  if (value === null || value === undefined) return null
  if (!Array.isArray(value)) {
    throw new CoworkApiError('tags must be an array of strings', 400)
  }
  return value.map((t) => String(t).trim()).filter(Boolean)
}

export function parseAccountStatus(value: unknown, fallback = 'prospect') {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value !== 'string' || !ACCOUNT_STATUSES.has(value)) {
    throw new CoworkApiError(
      `status must be one of ${[...ACCOUNT_STATUSES].join(', ')}`,
      400
    )
  }
  return value
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function isUuid(value: string) {
  return UUID_RE.test(value)
}

/**
 * A nullable uuid link on a write (contact_id, project_id, engagement_id, …).
 * null / '' clears it; anything else must be a uuid of a row that exists in
 * `table`, or it is a 400 — a typo'd id must never be written as a dangling link.
 */
export async function optionalLinkedId(value: unknown, field: string, table: string) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !isUuid(value)) {
    throw new CoworkApiError(`${field} must be a uuid or null`, 400)
  }
  const { data, error } = await supabaseService.from(table).select('id').eq('id', value).maybeSingle()
  if (error) throw new CoworkApiError(error.message || `Failed to check ${field}`, 500)
  if (!data) throw new CoworkApiError(`${field} not found: ${value}`, 400)
  return value
}

export async function getAccountById(id: string) {
  const { data, error } = await supabaseService
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('id', id)
    .maybeSingle()
  if (error) throw new CoworkApiError(error.message || 'Failed to load account', 500)
  if (!data) throw new CoworkApiError('Account not found', 404)
  return data as unknown as AccountRow
}

/** Exact (case-insensitive) name match used for the create-account dedup. */
export async function findAccountByExactName(name: string) {
  const { data, error } = await supabaseService
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('record_type', 'sales')
    .ilike('name', name)
  if (error) throw new CoworkApiError(error.message || 'Failed to load account', 500)
  const lower = name.trim().toLowerCase()
  return ((data ?? []) as unknown as AccountRow[]).find((a) => a.name.trim().toLowerCase() === lower) ?? null
}

export function formatTask(row: TaskRow) {
  const workstream = firstRelation(row.workstreams)
  const project = firstRelation(row.projects)
  const column = firstRelation(row.board_columns)
  const contact = firstRelation(row.contacts)
  const account = firstRelation(row.accounts)

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    due_date: row.due_date,
    start_date: row.start_date,
    completed_at: row.completed_at,
    is_master_todo: row.is_master_todo,
    workstream: workstream ? { slug: workstream.slug, label: workstream.label } : null,
    project: project ? { id: project.id, name: project.name } : null,
    phase_id: row.phase_id ?? null,
    due_time: row.due_time ?? null,
    estimated_hours: row.estimated_hours ?? null,
    actual_hours: row.actual_hours ?? null,
    tags: row.tags ?? [],
    column: column?.label ?? 'Unassigned',
    contact: contact ? { id: contact.id, name: contact.name } : null,
    account: account ? { id: account.id, name: account.name } : null,
  }
}

export function formatCalendarEvent(row: CalendarEventRow) {
  const workstream = firstRelation(row.workstreams)
  const googleSync = firstRelation(row.gcal_sync)

  return {
    id: row.id,
    title: row.title,
    start_at: row.start_at,
    end_at: row.end_at,
    all_day: row.all_day,
    location: row.location,
    description: row.description,
    colour: row.colour,
    workstream: workstream ? { slug: workstream.slug, label: workstream.label } : null,
    contact_id: row.contact_id ?? null,
    project_id: row.project_id ?? null,
    engagement_id: row.engagement_id ?? null,
    source: row.source ?? 'manual',
    read_only: row.read_only === true,
    google_synced: Boolean(googleSync?.id),
  }
}

export function formatContact(row: ContactRow) {
  const account = firstRelation(row.accounts)
  const workstream = firstRelation(row.workstreams)

  return {
    id: row.id,
    name: row.name,
    company: row.company,
    email: row.email,
    phone: row.phone,
    role: row.role,
    status: row.status,
    notes: row.notes,
    address: {
      line1: row.address_line1 ?? null,
      line2: row.address_line2 ?? null,
      city: row.city ?? null,
      postcode: row.postcode ?? null,
      country: row.country ?? null,
    },
    channel: row.channel ?? null,
    website: row.website ?? null,
    tags: row.tags ?? [],
    do_not_email: row.do_not_email === true,
    do_not_call: row.do_not_call === true,
    workstream: workstream ? { slug: workstream.slug, label: workstream.label } : null,
    account: account ? { id: account.id, name: account.name } : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function invoiceTitleFromLineItems(lineItems: LineItem[] | null | undefined) {
  const items = lineItems ?? []
  if (items.length === 0) {
    return 'Untitled invoice'
  }

  if (items.length === 1) {
    return items[0].description
  }

  return `${items[0].description} +${items.length - 1} more`
}

export function formatInvoice(row: InvoiceRow) {
  const account = firstRelation(row.accounts)
  const contact = firstRelation(row.contacts)
  const workstream = firstRelation(row.workstreams)
  const engagement = firstRelation(row.engagements)
  const vatRate = Number(row.vat_rate ?? 0)
  const lineItems = row.line_items ?? []
  const totals = calculateTotals(lineItems, vatRate)
  const currency = row.currency ?? 'GBP'
  const fxRateToGbp = Number(row.fx_rate_to_gbp ?? 1)
  const totalGbp = Math.round(totals.total * fxRateToGbp * 100) / 100

  return {
    id: row.id,
    invoice_number: row.invoice_number,
    title: invoiceTitleFromLineItems(lineItems),
    account: account ? { id: account.id, name: account.name } : null,
    contact: contact ? { id: contact.id, name: contact.name } : null,
    workstream: workstream ? { slug: workstream.slug, label: workstream.label } : null,
    engagement: engagement ? { id: engagement.id, name: engagement.name, code: engagement.code } : null,
    status: row.status,
    issue_date: row.issue_date,
    due_date: row.due_date,
    paid_at: row.paid_at,
    line_items: lineItems,
    vat_rate: vatRate,
    notes: row.notes,
    subtotal: totals.subtotal,
    vat_amount: totals.vat_amount,
    total: totals.total,
    currency,
    fx_rate_to_gbp: fxRateToGbp,
    fx_rate_quote: row.fx_rate_quote != null ? Number(row.fx_rate_quote) : null,
    fx_rate_date: row.fx_rate_date,
    fx_rate_source: row.fx_rate_source,
    total_gbp: totalGbp,
    stripe_payment_link: row.stripe_payment_link,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function formatEnquiry(row: EnquiryRow) {
  return {
    id: row.id,
    biz_name: row.biz_name,
    contact_name: row.contact_name,
    contact_email: row.contact_email,
    contact_phone: row.contact_phone,
    biz_type: row.biz_type,
    project_type: row.project_type,
    top_features: row.top_features ?? [],
    pain_points: row.pain_points,
    timeline: row.timeline,
    budget: row.budget,
    status: row.status,
    internal_notes: row.internal_notes ?? null,
    internal_notes_updated_at: row.internal_notes_updated_at ?? null,
    converted_contact_id: row.converted_contact_id ?? null,
    account_id: row.account_id ?? null,
    project_id: row.project_id ?? null,
    created_at: row.created_at,
  }
}

export function formatAccount(row: AccountRow, counts: { contacts: number; open_tasks: number }) {
  const workstream = firstRelation(row.workstreams)
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    industry: row.industry,
    channel: row.channel,
    source: row.source,
    country: row.country,
    website: row.website,
    address: {
      line1: row.address_line1,
      line2: row.address_line2,
      city: row.city,
      postcode: row.postcode,
    },
    notes: row.notes,
    tags: row.tags ?? [],
    workstream: workstream ? { slug: workstream.slug, label: workstream.label } : null,
    default_hourly_rate: row.default_hourly_rate != null ? Number(row.default_hourly_rate) : null,
    hq_address: row.hq_address,
    size: row.size ?? null,
    email_contact: row.email_contact ?? null,
    vat_number: row.vat_number ?? null,
    company_number: row.company_number ?? null,
    billing_email: row.billing_email ?? null,
    payment_terms_days: row.payment_terms_days ?? null,
    po_required: row.po_required === true,
    contact_count: counts.contacts,
    open_task_count: counts.open_tasks,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

const TOUCHPOINT_TYPES = new Set<TouchpointType>(['call', 'email', 'message', 'meeting', 'note'])

/** Validate a touchpoint type — throws on an unknown value (no silent fallback). */
export function parseTouchpointType(value: unknown, fallback: TouchpointType = 'note'): TouchpointType {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value !== 'string' || !TOUCHPOINT_TYPES.has(value as TouchpointType)) {
    throw new CoworkApiError('type must be one of call, email, message, meeting, note', 400)
  }
  return value as TouchpointType
}

export function formatTouchpoint(row: TouchpointRow) {
  const account = firstRelation(row.account)
  const contact = firstRelation(row.contact)
  const engagement = firstRelation(row.engagement)
  return {
    id: row.id,
    type: row.type,
    subject: row.subject,
    body: row.body,
    occurred_at: row.occurred_at,
    account: account ? { id: account.id, name: account.name } : null,
    contact: contact ? { id: contact.id, name: contact.name } : null,
    engagement: engagement ? { id: engagement.id, code: engagement.code, name: engagement.name } : null,
    created_at: row.created_at,
  }
}


/**
 * The Books account a cost is coded to: a four digit code (e.g. 6300), or an
 * old category name (travel, software, equipment, meals, subscriptions, other)
 * which maps onto its account.
 */
export function parseExpenseAccount(value: unknown, fallback = DEFAULT_EXPENSE_ACCOUNT) {
  if (value === null || value === undefined || value === '') return fallback
  const code = resolveExpenseAccount(value)
  if (!code) {
    throw new CoworkApiError('ledger_account_code must be a four digit Books account code such as 6100 (or an old category name)', 400)
  }
  return code
}

type ExpenseRow = {
  id: string
  date: string
  description: string
  amount: number | string
  currency: string
  category: string | null
  ledger_account_code: string | null
  billable: boolean
  billed: boolean
  tax_deductible: boolean
  notes: string | null
  receipt_url: string | null
  source: string
  engagement_id: string | null
  project_id: string | null
  account_id: string | null
  invoice_id: string | null
  created_at: string
  updated_at: string
  engagements?: RelationValue<{ id: string; code: string | null; name: string }>
  projects?: RelationValue<NamedRelation>
  accounts?: RelationValue<NamedRelation>
  invoices?: RelationValue<{ id: string; invoice_number: string }>
}

export function formatExpense(row: ExpenseRow) {
  const engagement = firstRelation(row.engagements)
  const project = firstRelation(row.projects)
  const account = firstRelation(row.accounts)
  const invoice = firstRelation(row.invoices)
  return {
    id: row.id,
    date: row.date,
    description: row.description,
    amount: Number(row.amount),
    currency: row.currency,
    ledger_account_code: expenseAccountOf(row),
    category: `${expenseAccountOf(row)} ${expenseAccountLabel(expenseAccountOf(row))}`,
    billable: row.billable,
    billed: row.billed,
    tax_deductible: row.tax_deductible,
    notes: row.notes,
    receipt_url: row.receipt_url,
    source: row.source,
    engagement: engagement ? { id: engagement.id, code: engagement.code, name: engagement.name } : null,
    project: project ? { id: project.id, name: project.name } : null,
    account: account ? { id: account.id, name: account.name } : null,
    invoice: invoice ? { id: invoice.id, invoice_number: invoice.invoice_number } : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function formatTimeEntry(row: TimeEntryRow) {
  const engagement = firstRelation(row.engagements)
  const project = firstRelation(row.projects)
  const account = firstRelation(row.accounts)
  const task = firstRelation(row.task)
  const rate = row.rate_snapshot != null ? Number(row.rate_snapshot) : 0
  const hours = row.duration_minutes / 60
  return {
    id: row.id,
    entry_date: row.entry_date,
    duration_minutes: row.duration_minutes,
    hours: Math.round(hours * 100) / 100,
    description: row.description,
    client_description: (row as { client_description?: string | null }).client_description ?? null,
    billable: row.billable,
    rate_snapshot: rate,
    currency: row.currency_snapshot,
    amount: Math.round(hours * rate * 100) / 100,
    billed: Boolean((row as { billed?: boolean }).billed),
    invoice_id: (row as { invoice_id?: string | null }).invoice_id ?? null,
    source: row.source,
    engagement: engagement ? { id: engagement.id, name: engagement.name, code: engagement.code } : null,
    project: project ? { id: project.id, name: project.name } : null,
    account: account ? { id: account.id, name: account.name } : null,
    task_id: row.task_id,
    task: task ? { id: task.id, title: task.title } : null,
    created_at: row.created_at,
  }
}

/** Counts of contacts and open (incomplete) tasks for a set of account ids. */
export async function accountCounts(accountIds: string[]) {
  const empty = { contacts: new Map<string, number>(), openTasks: new Map<string, number>() }
  if (accountIds.length === 0) return empty
  const [contactsRes, tasksRes] = await Promise.all([
    supabaseService.from('contacts').select('account_id').in('account_id', accountIds),
    supabaseService.from('engagement_tasks').select('account_id').in('account_id', accountIds).not('status', 'in', '(done,cancelled)'),
  ])
  const tally = (rows: Array<{ account_id: string | null }> | null) => {
    const m = new Map<string, number>()
    for (const r of rows ?? []) if (r.account_id) m.set(r.account_id, (m.get(r.account_id) ?? 0) + 1)
    return m
  }
  return { contacts: tally(contactsRes.data), openTasks: tally(tasksRes.data) }
}

export async function sendCoworkTaskNotification(task: { id: string; title: string }) {
  const { data: members, error } = await supabaseService
    .from('workspace_members')
    .select('workspace_id, user_id')
    .limit(20)

  if (error || !members?.length) {
    return
  }

  await supabaseService.from('notifications').insert(
    members.map((member) => ({
      workspace_id: member.workspace_id,
      user_id: member.user_id,
      type: 'system',
      title: 'Task created via Cowork',
      body: task.title,
      link: `/tasks?task=${task.id}`,
    }))
  )
}

export async function sendCoworkInvoicePaidNotification(
  invoice: Pick<InvoiceRow, 'id' | 'invoice_number'>
) {
  await sendInvoicePaidNotification(invoice.id, invoice.invoice_number)
}
