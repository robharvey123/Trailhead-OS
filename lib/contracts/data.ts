import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { COMPANY } from '@/lib/brand'
import { getCompanySettings } from '@/lib/company-settings'
import { supabaseService } from '@/lib/supabase/service'
import { canonicalContractText, mergeTerms } from './render'
import { defaultTemplate } from './templates'
import type {
  ContractClause,
  ContractEventType,
  ContractKind,
  ContractParty,
  ContractRecord,
  ContractSettings,
  ContractTemplate,
  ContractTemplateContent,
  RenderedContract,
} from './types'

/**
 * Server reads and writes for contracts. Public routes call these with the
 * service-role client after their own token checks; OS pages pass the
 * session client so RLS applies.
 */

if (typeof window !== 'undefined') {
  throw new Error('lib/contracts/data.ts is server-only')
}

export const CONTRACTS_BUCKET = 'contracts'

function clauses(value: unknown): ContractClause[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object')
    .map((v, i) => ({
      id: typeof v.id === 'string' && v.id ? v.id : `clause-${i + 1}`,
      heading: typeof v.heading === 'string' ? v.heading : '',
      body: typeof v.body === 'string' ? v.body : '',
    }))
}

export function templateContent(raw: unknown, slug?: string): ContractTemplateContent {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const fallback = slug ? defaultTemplate(slug) : null
  return {
    title: typeof c.title === 'string' && c.title.trim() ? c.title : (fallback?.title ?? 'Services Agreement'),
    intro: typeof c.intro === 'string' ? c.intro : (fallback?.intro ?? ''),
    clauses: clauses(c.clauses),
    schedules: clauses(c.schedules),
    defaults: mergeTerms(fallback?.defaults ?? null, (c.defaults as Record<string, unknown> | undefined) ?? null),
  }
}

export function mapTemplate(row: Record<string, unknown>): ContractTemplate {
  const slug = String(row.slug)
  return {
    id: String(row.id),
    slug,
    name: String(row.name ?? slug),
    kind: (row.kind as ContractKind) ?? 'custom',
    description: (row.description as string | null) ?? null,
    active: row.active !== false,
    sort_order: Number(row.sort_order) || 0,
    updated_at: String(row.updated_at ?? ''),
    ...templateContent(row.content, slug),
  }
}

const TEMPLATE_COLUMNS = 'id, slug, name, kind, description, content, active, sort_order, updated_at'

export async function listTemplates(client: SupabaseClient = supabaseService, { activeOnly = false } = {}): Promise<ContractTemplate[]> {
  let q = client.from('contract_templates').select(TEMPLATE_COLUMNS).order('sort_order').order('name')
  if (activeOnly) q = q.eq('active', true)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return (data ?? []).map((row) => mapTemplate(row as Record<string, unknown>))
}

export async function getTemplate(idOrSlug: string, client: SupabaseClient = supabaseService): Promise<ContractTemplate | null> {
  const column = /^[0-9a-f-]{36}$/i.test(idOrSlug) ? 'id' : 'slug'
  const { data, error } = await client.from('contract_templates').select(TEMPLATE_COLUMNS).eq(column, idOrSlug).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? mapTemplate(data as Record<string, unknown>) : null
}

export const DEFAULT_CONTRACT_SETTINGS: ContractSettings = {
  signatory_name: 'Rob Harvey',
  signatory_title: 'Director',
  signature_svg: null,
  signature_updated_at: null,
  solicitor_reviewed_at: null,
  solicitor_name: null,
}

export async function getContractSettings(client: SupabaseClient = supabaseService): Promise<ContractSettings> {
  const { data, error } = await client
    .from('contract_settings')
    .select('signatory_name, signatory_title, signature_svg, signature_updated_at, solicitor_reviewed_at, solicitor_name')
    .eq('key', 'default')
    .maybeSingle()
  if (error || !data) return DEFAULT_CONTRACT_SETTINGS
  return { ...DEFAULT_CONTRACT_SETTINGS, ...(data as Partial<ContractSettings>) }
}

/** Trailhead as a party: company settings for the address, contract settings for who signs. */
export async function providerParty(settings: ContractSettings, client: SupabaseClient = supabaseService): Promise<ContractParty> {
  const company = await getCompanySettings(client)
  const address = [company.address_line1, company.address_line2, company.city, company.postcode, company.country].filter(Boolean).join(', ')
  return {
    legal_name: company.company_name || COMPANY.name,
    company_number: company.company_number ?? COMPANY.number,
    address: address || null,
    email: COMPANY.email,
    signatory_name: settings.signatory_name,
    signatory_role: settings.signatory_title,
  }
}

export function hashContract(doc: RenderedContract): string {
  return createHash('sha256').update(canonicalContractText(doc), 'utf8').digest('hex')
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function logContractEvent(
  contractId: string,
  type: ContractEventType,
  meta: Record<string, unknown> = {},
  request?: { ip?: string | null; user_agent?: string | null }
): Promise<void> {
  const { error } = await supabaseService.from('contract_events').insert({
    contract_id: contractId,
    type,
    meta,
    ip: request?.ip ?? null,
    user_agent: request?.user_agent ?? null,
  })
  if (error) console.error('[contracts] event log failed', type, error.message)
}

export const CONTRACT_COLUMNS =
  'id, contract_number, status, title, template_id, template_slug, quote_id, retainer_id, engagement_id, account_id, contact_id, inputs, rendered, document_hash, public_token, issued_at, provider_signed_name, provider_signed_title, provider_signature_svg, provider_signed_at, client_signed_name, client_signed_email, client_signed_role, client_signature_svg, client_signed_at, client_ip, client_user_agent, signed_pdf_path, signed_pdf_sha256, drive_file_id, drive_web_url, voided_at, void_reason, created_at, updated_at'

export function mapContract(row: Record<string, unknown>): ContractRecord {
  return { ...(row as unknown as ContractRecord), inputs: (row.inputs as Record<string, unknown>) ?? {}, rendered: (row.rendered as RenderedContract | null) ?? null }
}

export async function loadContract(id: string, client: SupabaseClient = supabaseService): Promise<ContractRecord | null> {
  const { data, error } = await client.from('contracts').select(CONTRACT_COLUMNS).eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? mapContract(data as Record<string, unknown>) : null
}

export const CONTRACT_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export async function loadContractByToken(token: string): Promise<ContractRecord | null> {
  if (!CONTRACT_TOKEN_RE.test(token)) return null
  const { data, error } = await supabaseService.from('contracts').select(CONTRACT_COLUMNS).eq('public_token', token).is('deleted_at', null).maybeSingle()
  if (error) {
    console.error('[contracts] token lookup failed', error.message)
    return null
  }
  const row = data as Record<string, unknown> | null
  if (!row || row.public_token !== token) return null
  if (row.status === 'draft') return null
  return mapContract(row)
}

/** The live signed agreement for a proposal, if any. */
export async function signedContractForQuote(quoteId: string, client: SupabaseClient = supabaseService): Promise<ContractRecord | null> {
  const { data, error } = await client
    .from('contracts')
    .select(CONTRACT_COLUMNS)
    .eq('quote_id', quoteId)
    .eq('status', 'signed')
    .is('deleted_at', null)
    .order('client_signed_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('[contracts] signed contract lookup failed', error.message)
    return null
  }
  return data ? mapContract(data as Record<string, unknown>) : null
}

export function contractPdfFilename(c: Pick<ContractRecord, 'contract_number' | 'title'>): string {
  const title = c.title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  return `Trailhead-${title || 'Agreement'}-${c.contract_number.replace(/[^A-Za-z0-9_-]/g, '')}.pdf`
}
