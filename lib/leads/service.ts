import type { SupabaseClient } from '@supabase/supabase-js'
import { buildAutolinkMaps, emailDomain } from '@/lib/google/autolink'
import {
  classifyInboundEmail,
  companyFromDomain,
  guessProduct,
  isFreeMailDomain,
  isIgnored,
  normaliseLinkedInUrl,
  sizeBand,
  websiteFromDomain,
  type DetectContext,
  type InboundEmail,
  type ProductSlug,
} from './detect'
import { enrichLead, mergeEnrichment, type Enrichment } from './enrich'
import { notifyLeadEvent } from './notify'

/**
 * Lead inbox service. Runs with the service role (cron, and server actions
 * after they have checked the caller can see the row).
 */

type Db = SupabaseClient

export const LEAD_SELECT =
  'id, source, email, source_name, source_company, source_role, subject, snippet, product_slug, workstream_slug, enquiry_id, email_log_id, inbound_lead_id, message_count, first_seen_at, last_seen_at, name, job_title, linkedin_url, company_name, company_domain, company_website, company_size, company_industry, company_linkedin_url, location, is_free_mail, confidence, enrich_status, enrich_provider, enrich_error, enriched_at, existing_contact_id, existing_account_id, status, contact_id, account_id, decided_at, dismiss_reason, created_at, phone, enquiry_kind, enquiry_fields, assigned_to, assigned_at, follow_up_task_id'

export type LeadSource = 'enquiry' | 'form_email' | 'email' | 'engineer_os' | 'manual' | 'product_form'

export type LeadCandidate = {
  id: string
  source: LeadSource
  email: string
  source_name: string | null
  source_company: string | null
  source_role: string | null
  subject: string | null
  snippet: string | null
  product_slug: string | null
  workstream_slug: string | null
  enquiry_id: string | null
  email_log_id: string | null
  inbound_lead_id: string | null
  message_count: number
  first_seen_at: string
  last_seen_at: string
  name: string | null
  job_title: string | null
  linkedin_url: string | null
  company_name: string | null
  company_domain: string | null
  company_website: string | null
  company_size: string | null
  company_industry: string | null
  company_linkedin_url: string | null
  location: string | null
  is_free_mail: boolean
  confidence: 'high' | 'medium' | 'low' | null
  enrich_status: 'pending' | 'done' | 'no_match' | 'failed' | 'skipped'
  enrich_provider: string | null
  enrich_error: string | null
  enriched_at: string | null
  existing_contact_id: string | null
  existing_account_id: string | null
  status: 'pending' | 'approved' | 'dismissed'
  contact_id: string | null
  account_id: string | null
  decided_at: string | null
  dismiss_reason: string | null
  created_at: string
  phone: string | null
  enquiry_kind: string | null
  enquiry_fields: Record<string, string | number | boolean | null | string[]> | null
  assigned_to: string | null
  assigned_at: string | null
  follow_up_task_id: string | null
}

type NewCandidate = {
  source: LeadSource
  email: string
  name: string | null
  company: string | null
  role: string | null
  subject: string | null
  message: string | null
  product: string | null
  workstream: string | null
  enquiry_id?: string | null
  email_log_id?: string | null
  inbound_lead_id?: string | null
  existing_contact_id?: string | null
  existing_account_id?: string | null
  seen_at: string
}

const PRODUCT_WORKSTREAM: Record<string, string> = { 'mvp-cricket': 'mvp-cricket', 'engineer-os': 'app-dev', 'mvp-golf': 'app-dev' }
const DAY = 86_400_000

function lookbackStart(cursor: string | null): string {
  if (cursor) return cursor
  const days = Number(process.env.LEADS_LOOKBACK_DAYS ?? 30)
  return new Date(Date.now() - (Number.isFinite(days) ? days : 30) * DAY).toISOString()
}

async function loadContext(db: Db): Promise<DetectContext & { accountByDomain: Map<string, string> }> {
  const [tokens, people, contacts, ignore, accounts] = await Promise.all([
    db.from('google_tokens').select('email'),
    db.from('people').select('email'),
    db.from('contacts').select('email').not('email', 'is', null),
    db.from('lead_ignore').select('pattern'),
    db.from('accounts').select('id, website, email_contact').eq('record_type', 'sales'),
  ])
  if (ignore.error) throw new Error(`lead_ignore: ${ignore.error.message}. Has the lead inbox SQL been run?`)
  const lower = (rows: Array<{ email?: string | null }> | null) =>
    new Set((rows ?? []).map((r) => r.email?.trim().toLowerCase()).filter((e): e is string => !!e))
  const maps = buildAutolinkMaps([], (accounts.data ?? []) as Array<{ id: string; website: string | null; email_contact: string | null }>, [])
  return {
    selfEmails: new Set([...lower(tokens.data), ...lower(people.data)]),
    knownEmails: lower(contacts.data),
    ignore: new Set((ignore.data ?? []).map((r) => String(r.pattern))),
    accountByDomain: maps.accountByDomain,
  }
}

/** Insert new candidates, or bump the ones we already have. Returns how many were new. */
type AddedLead = { id: string; email: string; name: string | null; company: string | null; product: string | null; source: LeadSource; subject: string | null; message: string | null; assigned_to: string | null }

async function upsertCandidates(
  db: Db,
  items: NewCandidate[],
  accountByDomain: Map<string, string>,
  owners: Map<string, string> = new Map()
): Promise<{ added: number; bumped: number; addedRows: AddedLead[] }> {
  if (items.length === 0) return { added: 0, bumped: 0, addedRows: [] }
  // Collapse repeats inside the batch: keep the first sighting, count the rest.
  const byEmail = new Map<string, { item: NewCandidate; count: number; last: string }>()
  for (const it of items) {
    const cur = byEmail.get(it.email)
    if (cur) {
      cur.count++
      if (it.seen_at > cur.last) cur.last = it.seen_at
      // A form or enquiry carries better detail than a plain email: prefer it.
      if (cur.item.source === 'email' && it.source !== 'email') cur.item = { ...it, seen_at: cur.item.seen_at }
    } else byEmail.set(it.email, { item: it, count: 1, last: it.seen_at })
  }
  const emails = [...byEmail.keys()]
  const { data: existing, error } = await db
    .from('lead_candidates')
    .select('id, email, status, message_count, product_slug, enquiry_id, source_name, source_company, last_seen_at')
    .in('email', emails)
  if (error) throw new Error(`lead_candidates: ${error.message}`)
  const have = new Map((existing ?? []).map((r) => [r.email as string, r]))

  let added = 0
  let bumped = 0
  const addedRows: AddedLead[] = []
  for (const [email, { item, count, last }] of byEmail) {
    const prev = have.get(email)
    if (prev) {
      if (prev.status !== 'pending') continue
      const patch: Record<string, unknown> = {
        message_count: (prev.message_count as number) + count,
        last_seen_at: last > String(prev.last_seen_at) ? last : prev.last_seen_at,
      }
      if (!prev.product_slug && item.product) patch.product_slug = item.product
      if (!prev.enquiry_id && item.enquiry_id) patch.enquiry_id = item.enquiry_id
      if (!prev.source_name && item.name) patch.source_name = item.name
      if (!prev.source_company && item.company) patch.source_company = item.company
      await db.from('lead_candidates').update(patch).eq('id', prev.id)
      bumped++
      continue
    }
    const domain = emailDomain(email)
    const free = isFreeMailDomain(domain)
    const company = item.company ?? companyFromDomain(domain)
    const row = {
      source: item.source,
      email,
      source_name: item.name,
      source_company: item.company,
      source_role: item.role,
      subject: item.subject?.slice(0, 300) ?? null,
      snippet: item.message?.slice(0, 1000) ?? null,
      product_slug: item.product,
      workstream_slug: item.workstream ?? (item.product ? PRODUCT_WORKSTREAM[item.product] ?? null : null),
      enquiry_id: item.enquiry_id ?? null,
      email_log_id: item.email_log_id ?? null,
      inbound_lead_id: item.inbound_lead_id ?? null,
      message_count: count,
      first_seen_at: item.seen_at,
      last_seen_at: last,
      name: item.name,
      job_title: item.role,
      company_name: company,
      company_domain: free ? null : domain,
      company_website: websiteFromDomain(domain),
      is_free_mail: free,
      existing_contact_id: item.existing_contact_id ?? null,
      existing_account_id: item.existing_account_id ?? (domain && !free ? accountByDomain.get(domain) ?? null : null),
      ...(item.product && owners.get(item.product) ? { assigned_to: owners.get(item.product), assigned_at: new Date().toISOString() } : {}),
    }
    const { data: ins, error: insErr } = await db.from('lead_candidates').insert(row).select('id').maybeSingle()
    if (insErr) {
      // A concurrent run got there first: fine.
      if (insErr.code !== '23505') console.error('[leads] insert failed', { code: insErr.code, message: insErr.message })
      continue
    }
    added++
    if (ins?.id) {
      addedRows.push({
        id: ins.id as string,
        email,
        name: item.name,
        company: item.company,
        product: item.product,
        source: item.source,
        subject: item.subject,
        message: item.message,
        assigned_to: (row as { assigned_to?: string }).assigned_to ?? null,
      })
    }
  }
  return { added, bumped, addedRows }
}

/** Default lead owner per product (team_products.lead_owner_id). Empty if the column is not there yet. */
async function loadLeadOwners(db: Db): Promise<Map<string, string>> {
  const { data, error } = await db.from('team_products').select('slug, lead_owner_id')
  if (error) return new Map()
  return new Map((data ?? []).filter((r) => r.lead_owner_id).map((r) => [r.slug as string, r.lead_owner_id as string]))
}

/** Form notification emails for an enquiry the site already posted to the intake are not counted twice. */
async function alreadyPostedByIntake(db: Db, email: string, at: string): Promise<boolean> {
  const t = Date.parse(at)
  if (Number.isNaN(t)) return false
  const { data, error } = await db
    .from('product_enquiries')
    .select('id')
    .eq('email', email)
    .gte('received_at', new Date(t - 2 * 3_600_000).toISOString())
    .lte('received_at', new Date(t + 2 * 3_600_000).toISOString())
    .limit(1)
  return !error && (data?.length ?? 0) > 0
}

export type ScanResult = { enquiries: number; emails: number; engineerOs: number; added: number; bumped: number; skipped: Record<string, number> }

/** Find new people in enquiries, inbound mail and Engineer OS webhook leads. */
export async function scanForLeads(db: Db): Promise<ScanResult> {
  const { data: state } = await db.from('lead_scan_state').select('*').eq('id', 1).maybeSingle()
  const ctx = await loadContext(db)
  const skipped: Record<string, number> = {}
  const skip = (reason: string) => (skipped[reason] = (skipped[reason] ?? 0) + 1)
  const found: NewCandidate[] = []
  const cursors: Record<string, string> = {}

  // 1. Enquiries (Trailhead contact form, discovery form).
  const enqFrom = lookbackStart(state?.enquiries_scanned_to ?? null)
  const { data: enquiries } = await db
    .from('enquiries')
    .select('id, created_at, contact_email, contact_name, biz_name, project_type, pain_points, extra, workstream, converted_contact_id')
    .gt('created_at', enqFrom)
    .order('created_at', { ascending: true })
    .limit(200)
  for (const e of enquiries ?? []) {
    cursors.enquiries = e.created_at as string
    const email = (e.contact_email as string | null)?.trim().toLowerCase()
    if (!email || !email.includes('@')) { skip('enquiry without email'); continue }
    if (e.converted_contact_id) { skip('enquiry already converted'); continue }
    if (ctx.selfEmails.has(email)) { skip('team member'); continue }
    if (ctx.knownEmails.has(email)) { skip('existing contact'); continue }
    if (isIgnored(email, ctx.ignore)) { skip('ignored'); continue }
    const text = [e.project_type, e.pain_points, e.extra].filter(Boolean).join('\n')
    const biz = (e.biz_name as string | null)?.trim() || null
    found.push({
      source: 'enquiry',
      email,
      name: (e.contact_name as string | null)?.trim() || null,
      company: biz && biz !== e.contact_name ? biz : null,
      role: null,
      subject: (e.project_type as string | null) ?? 'Website enquiry',
      message: text || null,
      product: guessProduct({ subject: e.project_type as string | null, body_text: text }),
      workstream: (e.workstream as string | null) ?? null,
      enquiry_id: e.id as string,
      seen_at: e.created_at as string,
    })
  }

  // 2. Inbound mail from people not in the CRM, plus product form notifications.
  const mailFrom = lookbackStart(state?.emails_scanned_to ?? null)
  const { data: mails } = await db
    .from('email_logs')
    .select('id, created_at, received_at, from_address, from_name, to_addresses, cc_addresses, subject, snippet, body_text, labels, account_id')
    .eq('direction', 'inbound')
    .is('contact_id', null)
    .gt('created_at', mailFrom)
    .order('created_at', { ascending: true })
    .limit(500)
  for (const m of mails ?? []) {
    cursors.emails = m.created_at as string
    const r = classifyInboundEmail(m as unknown as InboundEmail, ctx)
    if ('skip' in r) { skip(r.skip); continue }
    if (r.lead.source === 'form_email' && (await alreadyPostedByIntake(db, r.lead.email, (m.received_at as string | null) ?? (m.created_at as string)))) {
      skip('form already received via intake')
      continue
    }
    found.push({
      source: r.lead.source,
      email: r.lead.email,
      name: r.lead.name,
      company: r.lead.company,
      role: r.lead.role,
      subject: m.subject as string | null,
      message: r.lead.message,
      product: r.lead.product,
      workstream: null,
      email_log_id: m.id as string,
      existing_account_id: r.lead.source === 'email' ? (m.account_id as string | null) : null,
      seen_at: (m.received_at as string | null) ?? (m.created_at as string),
    })
  }

  // 3. Engineer OS webhook leads: the contact exists; queue it for enrichment and an account.
  const inbFrom = lookbackStart(state?.inbound_scanned_to ?? null)
  const { data: inbound } = await db
    .from('inbound_leads')
    .select('id, received_at, kind, payload, contact:contacts(id, name, email, company, role, account_id, linkedin_url)')
    .gt('received_at', inbFrom)
    .order('received_at', { ascending: true })
    .limit(200)
  for (const l of inbound ?? []) {
    cursors.inbound = l.received_at as string
    const c = (Array.isArray(l.contact) ? l.contact[0] : l.contact) as
      | { id: string; name: string | null; email: string | null; company: string | null; role: string | null; account_id: string | null; linkedin_url?: string | null }
      | null
    const email = c?.email?.trim().toLowerCase()
    if (!c || !email) { skip('engineer os lead without email'); continue }
    if (c.account_id && c.linkedin_url) { skip('already enriched'); continue }
    if (isIgnored(email, ctx.ignore)) { skip('ignored'); continue }
    const p = (l.payload ?? {}) as { note?: string; account?: { name?: string } }
    found.push({
      source: 'engineer_os',
      email,
      name: c.name,
      company: c.company ?? p.account?.name ?? null,
      role: c.role,
      subject: l.kind === 'trial_signup' ? 'Engineer OS trial signup' : 'Engineer OS call request',
      message: p.note ?? null,
      product: 'engineer-os',
      workstream: 'app-dev',
      inbound_lead_id: l.id as string,
      existing_contact_id: c.id,
      existing_account_id: c.account_id,
      seen_at: l.received_at as string,
    })
  }

  const owners = await loadLeadOwners(db)
  const { added, bumped, addedRows } = await upsertCandidates(db, found, ctx.accountByDomain, owners)
  // Tell the team about real enquiries (forms, enquiries, signups). Plain emails from strangers stay quiet.
  for (const l of addedRows.filter((r) => r.source !== 'email')) {
    const q = `?${l.product ? `product=${encodeURIComponent(l.product)}&` : ''}lead=${l.id}`
    await notifyLeadEvent(db, {
      product: l.product,
      title: `New lead: ${l.name ?? l.email}${l.company ? ` (${l.company})` : ''}`,
      body: [l.subject, l.message].filter(Boolean).join(' · ').slice(0, 180) || 'Waiting in Leads.',
      osPath: `/crm/leads${q}`,
      seatPath: `/sales/leads${q}`,
      tag: `lead:${l.id}`,
      extraUserIds: [l.assigned_to],
    })
  }
  const result: ScanResult = {
    enquiries: enquiries?.length ?? 0,
    emails: mails?.length ?? 0,
    engineerOs: inbound?.length ?? 0,
    added,
    bumped,
    skipped,
  }
  await db
    .from('lead_scan_state')
    .update({
      enquiries_scanned_to: cursors.enquiries ?? state?.enquiries_scanned_to ?? enqFrom,
      emails_scanned_to: cursors.emails ?? state?.emails_scanned_to ?? mailFrom,
      inbound_scanned_to: cursors.inbound ?? state?.inbound_scanned_to ?? inbFrom,
      last_run_at: new Date().toISOString(),
      last_result: result,
    })
    .eq('id', 1)
  return result
}

function monthStart(): string {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString()
}

export function enrichmentConfigured(): { pdl: boolean; web: boolean } {
  return { pdl: !!process.env.PDL_API_KEY, web: !!process.env.ANTHROPIC_API_KEY && process.env.LEADS_WEB_SEARCH !== 'off' }
}

/** Apply an enrichment to a candidate: keep what the person told us, fill the rest. */
export function applyEnrichment(c: Pick<LeadCandidate, keyof Enrichment | 'company_domain'>, e: Enrichment): Enrichment {
  const current: Enrichment = {
    name: c.name,
    job_title: c.job_title,
    linkedin_url: c.linkedin_url,
    company_name: c.company_name,
    company_website: c.company_website,
    company_size: c.company_size,
    company_industry: c.company_industry,
    company_linkedin_url: c.company_linkedin_url,
    location: c.location,
    confidence: c.confidence,
  }
  // A company guessed from the domain ("Acme Plumbing") loses to the real name.
  if (c.company_domain && current.company_name === companyFromDomain(c.company_domain) && e.company_name) current.company_name = null
  const merged = mergeEnrichment(current, e)
  merged.confidence = e.confidence ?? current.confidence
  return merged
}

export type EnrichRunResult = { tried: number; done: number; noMatch: number; failed: number; skipped: number }

/** Enrich pending candidates, a few per run. */
export async function enrichPending(db: Db, { limit = 6, deadline = Date.now() + 40_000, ids }: { limit?: number; deadline?: number; ids?: string[] } = {}): Promise<EnrichRunResult> {
  const out: EnrichRunResult = { tried: 0, done: 0, noMatch: 0, failed: 0, skipped: 0 }
  const cfg = enrichmentConfigured()
  let q = db.from('lead_candidates').select(LEAD_SELECT + ', enrich_attempts').eq('status', 'pending')
  q = ids?.length ? q.in('id', ids) : q.or('enrich_status.eq.pending,and(enrich_status.eq.failed,enrich_attempts.lt.3)')
  const { data, error } = await q.order('last_seen_at', { ascending: false }).limit(ids?.length ?? limit)
  if (error) throw new Error(`lead_candidates: ${error.message}`)
  const rows = (data ?? []) as unknown as Array<LeadCandidate & { enrich_attempts: number }>
  if (rows.length === 0) return out

  if (!cfg.pdl && !cfg.web) {
    await db.from('lead_candidates').update({ enrich_status: 'skipped', enrich_error: 'No enrichment provider configured' }).in('id', rows.map((r) => r.id))
    out.skipped = rows.length
    return out
  }

  const pdlLimit = Number(process.env.LEADS_PDL_MONTHLY_LIMIT ?? 95)
  let pdlUsed = 0
  if (cfg.pdl) {
    const { count } = await db
      .from('lead_candidates')
      .select('id', { count: 'exact', head: true })
      .like('enrich_provider', 'pdl%')
      .gte('enriched_at', monthStart())
    pdlUsed = count ?? 0
  }

  for (const c of rows) {
    if (Date.now() > deadline) break
    out.tried++
    const outcome = await enrichLead(
      {
        email: c.email,
        name: c.name ?? c.source_name,
        company: c.source_company ?? (c.is_free_mail ? null : c.company_name),
        domain: c.company_domain ?? emailDomain(c.email),
        isFreeMail: c.is_free_mail,
        role: c.source_role,
      },
      { pdlKey: process.env.PDL_API_KEY, pdlAllowed: pdlUsed < pdlLimit, webSearch: cfg.web }
    )
    const now = new Date().toISOString()
    if (outcome.provider.startsWith('pdl')) pdlUsed++
    if (outcome.status === 'done') {
      const merged = applyEnrichment(c, outcome.data)
      await db
        .from('lead_candidates')
        .update({
          ...merged,
          enrich_status: 'done',
          enrich_provider: outcome.provider,
          enrich_error: null,
          enriched_at: now,
          enrich_attempts: c.enrich_attempts + 1,
          enrichment: { provider: outcome.provider, at: now, data: outcome.data, raw: outcome.raw },
        })
        .eq('id', c.id)
      out.done++
    } else if (outcome.status === 'no_match') {
      await db
        .from('lead_candidates')
        .update({ enrich_status: 'no_match', enrich_provider: outcome.provider, enriched_at: now, enrich_error: null, enrich_attempts: c.enrich_attempts + 1 })
        .eq('id', c.id)
      out.noMatch++
    } else {
      await db
        .from('lead_candidates')
        .update({ enrich_status: 'failed', enrich_provider: outcome.provider, enrich_error: outcome.error, enrich_attempts: c.enrich_attempts + 1 })
        .eq('id', c.id)
      out.failed++
    }
  }
  return out
}

export type ApproveEdits = {
  name?: string | null
  job_title?: string | null
  linkedin_url?: string | null
  company_name?: string | null
  company_website?: string | null
  company_size?: string | null
  company_industry?: string | null
  product_slug?: string | null
  /** 'auto' (match or create), 'none', or an account id. */
  account?: string
  /** Office or mobile number (Add to CRM from Mail reads it off the signature). */
  phone?: string | null
  /** Postal address as one line; a UK postcode is split out. */
  address?: string | null
  /** Update this contact instead of matching by email or creating one. */
  contact_id?: string | null
  /** Link every message in this Gmail thread to the contact. */
  email_thread_id?: string | null
}

/** "Unit 4, Brook Street, Brentwood CM14 4AB" → line 1 and postcode. */
export function splitAddress(raw: string | null | undefined): { address_line1: string | null; postcode: string | null } {
  const s = raw?.replace(/\s+/g, ' ').trim()
  if (!s) return { address_line1: null, postcode: null }
  const m = s.match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i)
  if (!m) return { address_line1: s.slice(0, 200), postcode: null }
  const line = (s.slice(0, m.index) + s.slice((m.index ?? 0) + m[0].length)).replace(/[\s,]+$/, '').replace(/^[\s,]+/, '').trim()
  return { address_line1: line ? line.slice(0, 200) : null, postcode: `${m[1]} ${m[2]}`.toUpperCase() }
}

const blank = (v: unknown) => v == null || (typeof v === 'string' && v.trim() === '')
function fillBlanks<T extends Record<string, unknown>>(current: Record<string, unknown>, next: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(next)) if (!blank(v) && blank(current[k])) (out as Record<string, unknown>)[k] = v
  return out
}

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`)

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  const h = url.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]
  return h.includes('.') ? h : null
}

/** Create or update the contact and account, link the mail and the enquiry, mark approved. */
export async function approveLead(db: Db, id: string, edits: ApproveEdits, userId: string | null): Promise<{ contact_id: string; account_id: string | null }> {
  const { data: row, error } = await db.from('lead_candidates').select(LEAD_SELECT).eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!row) throw new Error('Lead not found')
  const c = row as unknown as LeadCandidate
  if (c.status === 'approved' && c.contact_id && !edits.email_thread_id && !edits.contact_id) return { contact_id: c.contact_id, account_id: c.account_id }

  const pick = <K extends keyof ApproveEdits>(k: K, fallback: string | null) => {
    const v = edits[k]
    if (v === undefined) return fallback
    return typeof v === 'string' ? v.trim() || null : null
  }
  const name = pick('name', c.name ?? c.source_name) ?? c.email.split('@')[0]
  const jobTitle = pick('job_title', c.job_title)
  const linkedin = normaliseLinkedInUrl(pick('linkedin_url', c.linkedin_url))
  const companyName = pick('company_name', c.company_name)
  const website = pick('company_website', c.company_website)
  const size = sizeBand(pick('company_size', c.company_size))
  const industry = pick('company_industry', c.company_industry)
  const product = pick('product_slug', c.product_slug)
  const phone = pick('phone', c.phone)
  const { address_line1, postcode } = splitAddress(pick('address', null))
  const manual = c.source === 'manual'

  const [{ data: productRow }, wsSlug] = await Promise.all([
    product ? db.from('team_products').select('slug, label, tag_prefix').eq('slug', product).maybeSingle() : Promise.resolve({ data: null }),
    Promise.resolve(c.workstream_slug ?? (product ? PRODUCT_WORKSTREAM[product] ?? null : null)),
  ])
  // Someone Rob picked out of Mail is not necessarily inbound: tag by product only.
  const tag = productRow ? `${(productRow as { tag_prefix: string }).tag_prefix} ${manual ? 'lead' : 'inbound'}` : manual ? null : 'Inbound'
  let workstreamId: string | null = null
  if (wsSlug) {
    const { data: ws } = await db.from('workstreams').select('id').eq('slug', wsSlug).maybeSingle()
    workstreamId = (ws?.id as string | undefined) ?? null
  }

  // ---- Account -------------------------------------------------------------
  let accountId: string | null = null
  const accountChoice = edits.account ?? 'auto'
  if (accountChoice !== 'none') {
    if (accountChoice !== 'auto') accountId = accountChoice
    else if (c.existing_account_id) accountId = c.existing_account_id
    else if (companyName) {
      const host = hostOf(website) ?? c.company_domain
      if (host) {
        const { data: byHost } = await db.from('accounts').select('id').eq('record_type', 'sales').ilike('website', `%${likeEscape(host)}%`).limit(2)
        if (byHost?.length === 1) accountId = byHost[0].id as string
      }
      if (!accountId) {
        const { data: byName } = await db.from('accounts').select('id').eq('record_type', 'sales').ilike('name', likeEscape(companyName)).limit(2)
        if (byName?.length === 1) accountId = byName[0].id as string
      }
      if (!accountId) {
        const { data: created, error: accErr } = await db
          .from('accounts')
          .insert({
            name: companyName,
            website,
            industry,
            size,
            linkedin_url: normaliseLinkedInUrl(c.company_linkedin_url, 'company'),
            status: 'prospect',
            record_type: 'sales',
            source: manual ? 'Email' : 'Inbound',
            tags: tag ? [tag] : [],
            workstream_id: workstreamId,
          })
          .select('id')
          .single()
        if (accErr) throw new Error(`Could not create the account: ${accErr.message}`)
        accountId = created.id as string
      }
    }
    if (accountId) {
      const { data: acc } = await db.from('accounts').select('id, website, industry, size, linkedin_url').eq('id', accountId).maybeSingle()
      if (!acc) throw new Error('Account not found')
      const patch = fillBlanks(acc, { website, industry, size, linkedin_url: normaliseLinkedInUrl(c.company_linkedin_url, 'company') })
      if (Object.keys(patch).length) await db.from('accounts').update(patch).eq('id', accountId)
    }
  }

  // ---- Contact -------------------------------------------------------------
  let contactId = edits.contact_id ?? c.existing_contact_id
  if (!contactId) {
    const { data: match } = await db.from('contacts').select('id').ilike('email', likeEscape(c.email)).is('merged_into', null).limit(1)
    contactId = (match?.[0]?.id as string | undefined) ?? null
  }
  const sourceLabel: Record<LeadSource, string> = {
    enquiry: 'website enquiry',
    form_email: 'website form',
    email: 'inbound email',
    engineer_os: 'Engineer OS',
    manual: 'manual add',
    product_form: 'product website form',
  }
  const note = manual
    ? `Added from Mail on ${new Date().toLocaleDateString('en-GB')}${c.subject ? ` (email: "${c.subject.slice(0, 200)}")` : ''}.`
    : `Inbound via ${sourceLabel[c.source]} on ${new Date(c.first_seen_at).toLocaleDateString('en-GB')}.${c.snippet ? ` They said: "${c.snippet.slice(0, 400)}"` : ''}`
  if (contactId) {
    const { data: cur } = await db.from('contacts').select('id, name, email, phone, address_line1, postcode, role, company, account_id, linkedin_url, website, workstream_id, tags, notes').eq('id', contactId).maybeSingle()
    if (!cur) throw new Error('Contact not found')
    const patch: Record<string, unknown> = fillBlanks(cur, {
      role: jobTitle,
      company: companyName,
      account_id: accountId,
      linkedin_url: linkedin,
      website,
      workstream_id: workstreamId,
      email: c.email,
      phone,
      address_line1,
      postcode,
    })
    const tags = (cur.tags as string[] | null) ?? []
    if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase())) patch.tags = [...tags, tag]
    if (Object.keys(patch).length) {
      const { error: upErr } = await db.from('contacts').update(patch).eq('id', contactId)
      if (upErr) throw new Error(`Could not update the contact: ${upErr.message}`)
    }
  } else {
    const { data: created, error: cErr } = await db
      .from('contacts')
      .insert({
        name,
        email: c.email,
        phone,
        address_line1,
        postcode,
        role: jobTitle,
        company: companyName,
        account_id: accountId,
        linkedin_url: linkedin,
        website,
        workstream_id: workstreamId,
        status: 'lead',
        pipeline_stage: 'conversation',
        tags: tag ? [tag] : [],
        notes: note,
      })
      .select('id')
      .single()
    if (cErr) throw new Error(`Could not create the contact: ${cErr.message}`)
    contactId = created.id as string
  }

  // ---- Links ---------------------------------------------------------------
  await Promise.all([
    c.enquiry_id
      ? db.from('enquiries').update({ converted_contact_id: contactId, ...(accountId ? { account_id: accountId } : {}) }).eq('id', c.enquiry_id).is('converted_contact_id', null)
      : null,
    db
      .from('email_logs')
      .update({ contact_id: contactId, account_id: accountId, match_method: 'contact_email' })
      .eq('from_address', c.email)
      .is('contact_id', null),
    c.email_log_id
      ? db.from('email_logs').update({ contact_id: contactId, account_id: accountId, match_method: 'manual' }).eq('id', c.email_log_id).is('contact_id', null)
      : null,
  ])
  if (edits.email_thread_id) {
    // The whole conversation, including Rob's own replies and other people on it.
    const thread = edits.email_thread_id
    const { error: linkErr } = await db.from('email_logs').update({ contact_id: contactId, match_method: 'manual' }).eq('gmail_thread_id', thread).is('contact_id', null)
    if (linkErr) throw new Error(`Saved, but the email could not be linked: ${linkErr.message}`)
    if (accountId) await db.from('email_logs').update({ account_id: accountId }).eq('gmail_thread_id', thread).is('account_id', null)
  }

  // ---- Hand-off: a "call them" task for whoever owns the lead ----------------
  let followUpTaskId = c.follow_up_task_id
  if (c.assigned_to && !followUpTaskId && !manual) {
    followUpTaskId = await createFollowUpTask(db, {
      assigneeUserId: c.assigned_to,
      byUserId: userId,
      name,
      company: companyName,
      phone: phone ?? c.phone,
      email: c.email,
      productLabel: (productRow as { label?: string } | null)?.label ?? null,
      product,
      summary: c.subject ? `${c.subject}${c.snippet ? `\n\n${c.snippet}` : ''}` : c.snippet,
      contactId,
      accountId,
    })
  }

  const { error: doneErr } = await db
    .from('lead_candidates')
    .update({
      status: 'approved',
      contact_id: contactId,
      account_id: accountId,
      decided_by: userId,
      decided_at: new Date().toISOString(),
      name,
      job_title: jobTitle,
      linkedin_url: linkedin,
      company_name: companyName,
      product_slug: product,
      ...(followUpTaskId ? { follow_up_task_id: followUpTaskId } : {}),
    })
    .eq('id', id)
  if (doneErr) throw new Error(doneErr.message)
  return { contact_id: contactId, account_id: accountId }
}

/** Today's date in London (tasks are date-only). */
export function londonToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** Title for the hand-off task: a call when we have a number (phone-led sales), else a reply. */
export function followUpTitle(input: { name: string; company: string | null; phone: string | null; productLabel: string | null }): string {
  const who = `${input.name}${input.company ? ` (${input.company})` : ''}`
  return `${input.phone ? 'Call' : 'Reply to'} ${who}${input.productLabel ? `: ${input.productLabel} enquiry` : ''}`.slice(0, 200)
}

async function createFollowUpTask(
  db: Db,
  t: {
    assigneeUserId: string
    byUserId: string | null
    name: string
    company: string | null
    phone: string | null
    email: string
    productLabel: string | null
    product: string | null
    summary: string | null
    contactId: string
    accountId: string | null
  }
): Promise<string | null> {
  const { data: prof } = await db.from('profiles').select('person_id').eq('id', t.assigneeUserId).maybeSingle()
  const personId = (prof?.person_id as string | null | undefined) ?? null
  if (!personId) {
    console.warn('[leads] assignee has no person record; no follow-up task made')
    return null
  }
  let reporter: string | null = null
  if (t.byUserId) {
    const { data: by } = await db.from('profiles').select('person_id').eq('id', t.byUserId).maybeSingle()
    reporter = (by?.person_id as string | null | undefined) ?? null
  }
  const description = [
    t.phone ? `Phone: ${t.phone}` : null,
    `Email: ${t.email}`,
    t.summary ? `What they said:\n${t.summary.slice(0, 1500)}` : null,
  ]
    .filter(Boolean)
    .join('\n')
  const { data, error } = await db
    .from('engagement_tasks')
    .insert({
      title: followUpTitle({ name: t.name, company: t.company, phone: t.phone, productLabel: t.productLabel }),
      description,
      status: 'backlog',
      priority: 'high',
      due_date: londonToday(),
      labels: ['lead', ...(t.product ? [t.product] : [])],
      contact_id: t.contactId,
      account_id: t.accountId,
      assignee_person_id: personId,
      reporter_person_id: reporter ?? personId,
      created_by: t.byUserId,
      position: 0,
    })
    .select('id')
    .single()
  if (error) {
    console.error('[leads] follow-up task failed', error.message)
    return null
  }
  if (t.byUserId !== t.assigneeUserId) {
    await notifyLeadEvent(db, {
      product: t.product,
      title: `New lead for you: ${t.name}`,
      body: `${t.phone ? `Call ${t.phone}` : `Reply to ${t.email}`}${t.productLabel ? ` · ${t.productLabel}` : ''}. It's on your tasks for today.`,
      osPath: `/crm/contacts/${t.contactId}`,
      seatPath: `/sales/contacts/${t.contactId}`,
      tag: `lead-task:${data.id}`,
      onlyUserIds: [t.assigneeUserId],
    })
  }
  return data.id as string
}

/**
 * Hand a lead to someone (or take it back with null). The new owner gets a
 * push; nothing is created in the CRM until the lead is approved.
 */
export async function assignLead(db: Db, id: string, assignee: string | null, byUserId: string | null): Promise<void> {
  const { data: row } = await db.from('lead_candidates').select('id, email, name, source_name, company_name, product_slug, phone, status, assigned_to').eq('id', id).maybeSingle()
  if (!row) throw new Error('Lead not found')
  if (row.assigned_to === assignee) return
  const { error } = await db
    .from('lead_candidates')
    .update({ assigned_to: assignee, assigned_at: assignee ? new Date().toISOString() : null })
    .eq('id', id)
  if (error) throw new Error(error.message)
  if (assignee && assignee !== byUserId && row.status === 'pending') {
    const who = (row.name as string | null) ?? (row.source_name as string | null) ?? (row.email as string)
    const product = row.product_slug as string | null
    const q = `?${product ? `product=${encodeURIComponent(product)}&` : ''}lead=${id}`
    await notifyLeadEvent(db, {
      product,
      title: `Lead handed to you: ${who}`,
      body: [row.company_name, row.phone ? `Phone ${row.phone}` : null].filter(Boolean).join(' · ') || 'Waiting in Leads.',
      osPath: `/crm/leads${q}`,
      seatPath: `/sales/leads${q}`,
      tag: `lead:${id}:assigned`,
      onlyUserIds: [assignee],
    })
  }
}

export type DismissScope = 'sender' | 'domain'

/**
 * Dismiss: the address stays (so it is never suggested again) but what
 * enrichment found about them is cleared. 'domain' also ignores everyone at
 * that company domain.
 */
export async function dismissLead(db: Db, id: string, scope: DismissScope, reason: string | null, userId: string | null): Promise<void> {
  const { data: row } = await db.from('lead_candidates').select('id, email, is_free_mail').eq('id', id).maybeSingle()
  if (!row) throw new Error('Lead not found')
  const { error } = await db
    .from('lead_candidates')
    .update({
      status: 'dismissed',
      dismiss_reason: reason,
      decided_by: userId,
      decided_at: new Date().toISOString(),
      enrichment: null,
      linkedin_url: null,
      job_title: null,
      location: null,
      snippet: null,
    })
    .eq('id', id)
  if (error) throw new Error(error.message)
  const domain = emailDomain(row.email as string)
  if (scope === 'domain' && domain && !row.is_free_mail) {
    await db.from('lead_ignore').upsert({ pattern: domain, reason: reason ?? 'Dismissed from Leads', created_by: userId }, { onConflict: 'pattern' })
  }
}

/** Put a sender back in the queue (undo a dismiss). */
export async function restoreLead(db: Db, id: string): Promise<void> {
  const { error } = await db
    .from('lead_candidates')
    .update({ status: 'pending', decided_at: null, decided_by: null, dismiss_reason: null, enrich_status: 'pending', enrich_attempts: 0 })
    .eq('id', id)
    .eq('status', 'dismissed')
  if (error) throw new Error(error.message)
}

export type ProductOption = { slug: ProductSlug | string; label: string }
