import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { anthropic, ANTHROPIC_MODELS } from '@/lib/anthropic/client'
import { emailDomain } from '@/lib/google/autolink'
import { companyFromDomain, guessProduct, isFreeMailDomain, websiteFromDomain } from '@/lib/leads/detect'
import { jsonFromText } from '@/lib/leads/enrich'
import { approveLead, enrichmentConfigured, enrichPending, LEAD_SELECT, type ApproveEdits, type LeadCandidate } from '@/lib/leads/service'
import { mergeSignature, parseEmailContact, signatureBlock, threadParticipants, type Participant, type SignatureFields, type ThreadMessage } from './email-signature'

/**
 * Add to CRM from Mail. Three steps, each a server action:
 *
 *   1. prepare: read the sender's signature (rules, then Claude Haiku on the
 *      signature block only), check the CRM for the person and their company,
 *      and pick up anything the Leads inbox already found about them.
 *   2. look up: the Leads enrichment (People Data Labs, then web search) for
 *      job title, LinkedIn and company facts. Runs through the person's
 *      lead_candidates row so the monthly PDL allowance is counted once.
 *   3. save: the Leads approve path (approveLead), which matches the account
 *      and contact before creating either, then links this whole thread.
 */

type Db = SupabaseClient


export type { Participant }

export type ContactMatch = { id: string; name: string; email: string | null; company: string | null; account_id: string | null; reason: 'email' | 'name' }
export type AccountMatch = { id: string; name: string; reason: 'thread' | 'domain' | 'name' }

export type ContactDraft = {
  email: string
  name: string | null
  role: string | null
  company: string | null
  phone: string | null
  mobile: string | null
  website: string | null
  linkedin_url: string | null
  address: string | null
  location: string | null
  company_size: string | null
  company_industry: string | null
  product_slug: string | null
}

export type PrepareResult = {
  threadId: string
  subject: string | null
  participants: Participant[]
  draft: ContactDraft
  /** Which fields came from where, for the little source hints in the form. */
  sources: Partial<Record<keyof ContactDraft, 'signature' | 'ai' | 'leads' | 'header' | 'domain'>>
  isFreeMail: boolean
  existingContact: ContactMatch | null
  similarContacts: ContactMatch[]
  accountMatch: AccountMatch | null
  products: Array<{ slug: string; label: string }>
  lookup: { available: boolean; done: boolean }
  aiRead: boolean
}

type MsgRow = ThreadMessage & {
  id: string
  subject: string | null
  body_text: string | null
  account_id: string | null
}

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`)
const lower = (v: string | null | undefined) => (v ?? '').trim().toLowerCase()

async function selfEmails(db: Db, extra: string[]): Promise<Set<string>> {
  const [tokens, people] = await Promise.all([db.from('google_tokens').select('email'), db.from('people').select('email')])
  const all = [...(tokens.data ?? []), ...(people.data ?? [])].map((r) => lower(r.email as string | null)).filter(Boolean)
  return new Set([...all, ...extra.map(lower)])
}

const SIG_SYSTEM = `You read the signature block of a business email and return the sender's contact details as JSON.
Only report what is written in the text. Never guess or invent a value; use null when it is not there.
- role is their job title, company is their employer or organisation (a club or society counts).
- phone is an office/landline number, mobile is a mobile number, written as in the text.
- address is their postal address on one line.
Reply with one JSON object only:
{"name":null,"role":null,"company":null,"phone":null,"mobile":null,"website":null,"linkedin_url":null,"address":null}`

/** Claude Haiku on the signature lines only. Null when not configured or unsure. */
export async function aiReadSignature(block: string[], fromName: string | null, fromEmail: string): Promise<Partial<SignatureFields> | null> {
  if (!process.env.ANTHROPIC_API_KEY || block.length === 0) return null
  try {
    const res = await anthropic.messages.create({
      model: ANTHROPIC_MODELS.HAIKU,
      max_tokens: 400,
      system: SIG_SYSTEM,
      messages: [{ role: 'user', content: `From: ${fromName ? `${fromName} ` : ''}<${fromEmail}>\n\nSignature:\n${block.join('\n').slice(0, 1500)}` }],
    })
    const text = res.content.filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n')
    const j = jsonFromText(text)
    if (!j) return null
    const s = (v: unknown) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'null' ? v.trim().slice(0, 200) : null)
    return { name: s(j.name), role: s(j.role), company: s(j.company), phone: s(j.phone), mobile: s(j.mobile), website: s(j.website), linkedin_url: s(j.linkedin_url), address: s(j.address) }
  } catch (err) {
    console.error('[contact-from-email] signature read failed', err instanceof Error ? err.message : err)
    return null
  }
}

async function findContacts(db: Db, email: string, name: string | null): Promise<{ exact: ContactMatch | null; similar: ContactMatch[] }> {
  const cols = 'id, name, email, company, account_id'
  const { data: byEmail } = await db.from('contacts').select(cols).ilike('email', likeEscape(email)).is('merged_into', null).limit(1)
  const exact = byEmail?.[0] ? ({ ...(byEmail[0] as Omit<ContactMatch, 'reason'>), reason: 'email' } as ContactMatch) : null
  let similar: ContactMatch[] = []
  if (!exact && name && name.trim().split(/\s+/).length >= 2) {
    const { data } = await db.from('contacts').select(cols).ilike('name', likeEscape(name.trim())).is('merged_into', null).limit(3)
    similar = (data ?? []).map((r) => ({ ...(r as Omit<ContactMatch, 'reason'>), reason: 'name' as const }))
  }
  return { exact, similar }
}

async function findAccount(db: Db, threadAccountId: string | null, domain: string | null, isFree: boolean, company: string | null): Promise<AccountMatch | null> {
  if (threadAccountId) {
    const { data } = await db.from('accounts').select('id, name').eq('id', threadAccountId).maybeSingle()
    if (data) return { id: data.id as string, name: data.name as string, reason: 'thread' }
  }
  if (domain && !isFree) {
    const { data } = await db
      .from('accounts')
      .select('id, name')
      .eq('record_type', 'sales')
      .or(`website.ilike.%${likeEscape(domain)}%,email_contact.ilike.%@${likeEscape(domain)}`)
      .limit(2)
    if (data?.length === 1) return { id: data[0].id as string, name: data[0].name as string, reason: 'domain' }
  }
  if (company) {
    const { data } = await db.from('accounts').select('id, name').eq('record_type', 'sales').ilike('name', likeEscape(company)).limit(2)
    if (data?.length === 1) return { id: data[0].id as string, name: data[0].name as string, reason: 'name' }
  }
  return null
}

async function loadThread(db: Db, threadId: string): Promise<MsgRow[]> {
  const { data, error } = await db
    .from('email_logs')
    .select('id, direction, from_address, from_name, to_addresses, cc_addresses, subject, body_text, account_id, received_at, sent_at, created_at')
    .eq('gmail_thread_id', threadId)
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error('That email is not in Mail any more')
  return data as unknown as MsgRow[]
}

/**
 * Step 1. `db` is the caller's own client (RLS decides which mail they see);
 * `admin` reads the team list and the lead row.
 */
export async function prepareContactFromEmail(db: Db, admin: Db, threadId: string, chosenEmail: string | null, callerEmail: string | null): Promise<PrepareResult> {
  const messages = await loadThread(db, threadId)
  const self = await selfEmails(admin, callerEmail ? [callerEmail] : [])
  const participants = threadParticipants(messages, self)
  if (participants.length === 0) throw new Error('Nobody outside the team is on this email, so there is nobody to add')
  const person = participants.find((p) => p.email === lower(chosenEmail)) ?? participants[0]
  const email = person.email
  const domain = emailDomain(email)
  const isFree = isFreeMailDomain(domain)

  // Their latest message carries the freshest signature.
  const theirs = messages
    .filter((m) => m.direction === 'inbound' && lower(m.from_address) === email)
    .sort((a, b) => (b.received_at ?? b.created_at).localeCompare(a.received_at ?? a.created_at))
  const latest = theirs.find((m) => (m.body_text ?? '').trim()) ?? theirs[0] ?? null

  const rules = parseEmailContact({ body: latest?.body_text, fromName: person.name, fromEmail: email })
  const block = latest?.body_text ? signatureBlock(latest.body_text) : []
  const ai = await aiReadSignature(block, person.name, email)
  const sig = mergeSignature(rules, ai)

  const sources: PrepareResult['sources'] = {}
  const mark = (k: keyof ContactDraft, v: string | null, src: NonNullable<PrepareResult['sources'][keyof ContactDraft]>) => {
    if (v && !sources[k]) sources[k] = src
  }
  for (const k of ['role', 'company', 'phone', 'mobile', 'website', 'linkedin_url', 'address'] as const) {
    mark(k, sig[k], rules[k] && rules[k] === sig[k] ? 'signature' : 'ai')
  }
  mark('name', sig.name, rules.name === sig.name && person.name ? 'header' : rules.name === sig.name ? 'signature' : 'ai')

  // Anything the Leads inbox already found about this address (free: no new lookup).
  const { data: leadRow } = await admin.from('lead_candidates').select(LEAD_SELECT).eq('email', email).maybeSingle()
  const lead = (leadRow as unknown as LeadCandidate | null) ?? null
  const leadDone = lead?.enrich_status === 'done'

  const draft: ContactDraft = {
    email,
    name: sig.name ?? lead?.name ?? null,
    role: sig.role ?? (leadDone ? lead?.job_title ?? null : null),
    company: sig.company ?? (leadDone || lead?.source_company ? lead?.company_name ?? null : null) ?? (isFree ? null : companyFromDomain(domain)),
    phone: sig.phone,
    mobile: sig.mobile,
    website: sig.website ?? (leadDone ? lead?.company_website ?? null : null) ?? (isFree ? null : websiteFromDomain(domain)),
    linkedin_url: sig.linkedin_url ?? (leadDone ? lead?.linkedin_url ?? null : null),
    address: sig.address,
    location: leadDone ? lead?.location ?? null : null,
    company_size: leadDone ? lead?.company_size ?? null : null,
    company_industry: leadDone ? lead?.company_industry ?? null : null,
    product_slug: lead?.product_slug ?? guessProduct({ subject: messages[0]?.subject ?? null, body_text: latest?.body_text ?? null, to_addresses: messages.flatMap((m) => m.to_addresses ?? []) }),
  }
  if (leadDone) {
    for (const [k, v] of [['role', lead?.job_title], ['linkedin_url', lead?.linkedin_url], ['company_size', lead?.company_size], ['company_industry', lead?.company_industry], ['location', lead?.location]] as const) {
      if (v && draft[k] === v) mark(k, v, 'leads')
    }
  }
  mark('company', draft.company, 'domain')
  mark('website', draft.website, 'domain')

  const threadAccount = messages.find((m) => m.account_id)?.account_id ?? null
  const [contacts, accountMatch, products] = await Promise.all([
    findContacts(admin, email, draft.name),
    findAccount(admin, threadAccount ?? lead?.existing_account_id ?? null, domain, isFree, draft.company),
    admin.from('team_products').select('slug, label').order('sort_order'),
  ])
  const cfg = enrichmentConfigured()

  return {
    threadId,
    subject: messages[0]?.subject ?? null,
    participants,
    draft,
    sources,
    isFreeMail: isFree,
    existingContact: contacts.exact,
    similarContacts: contacts.similar,
    accountMatch,
    products: (products.data ?? []) as Array<{ slug: string; label: string }>,
    lookup: { available: cfg.pdl || cfg.web, done: leadDone },
    aiRead: !!ai,
  }
}

/** The person's lead row, made if missing and put back in play if it was dismissed. */
async function ensureCandidate(admin: Db, threadId: string, input: { email: string; name: string | null; company: string | null; role: string | null; product_slug: string | null }): Promise<LeadCandidate> {
  const email = lower(input.email)
  const { data: existing } = await admin.from('lead_candidates').select(LEAD_SELECT).eq('email', email).maybeSingle()
  if (existing) {
    const row = existing as unknown as LeadCandidate
    const patch: Record<string, unknown> = {}
    if (row.status === 'dismissed') Object.assign(patch, { status: 'pending', decided_at: null, decided_by: null, dismiss_reason: null })
    if (input.name && !row.source_name) patch.source_name = input.name
    if (input.company && !row.source_company) patch.source_company = input.company
    if (Object.keys(patch).length) await admin.from('lead_candidates').update(patch).eq('id', row.id)
    return { ...row, ...patch } as LeadCandidate
  }
  const messages = await loadThread(admin, threadId)
  const theirs = messages.filter((m) => lower(m.from_address) === email).sort((a, b) => (b.received_at ?? b.created_at).localeCompare(a.received_at ?? a.created_at))
  const domain = emailDomain(email)
  const free = isFreeMailDomain(domain)
  const now = new Date().toISOString()
  const first = [...messages].sort((a, b) => a.created_at.localeCompare(b.created_at))[0]
  const { data: created, error } = await admin
    .from('lead_candidates')
    .insert({
      source: 'manual',
      email,
      source_name: input.name,
      source_company: input.company,
      source_role: input.role,
      subject: first?.subject?.slice(0, 300) ?? null,
      snippet: null,
      product_slug: input.product_slug,
      email_log_id: theirs[0]?.id ?? null,
      message_count: theirs.length || 1,
      first_seen_at: first?.received_at ?? first?.created_at ?? now,
      last_seen_at: theirs[0]?.received_at ?? now,
      name: input.name,
      job_title: input.role,
      company_name: input.company ?? companyFromDomain(domain),
      company_domain: free ? null : domain,
      company_website: websiteFromDomain(domain),
      is_free_mail: free,
    })
    .select(LEAD_SELECT)
    .single()
  if (error) {
    if (error.code === '23505') {
      const { data } = await admin.from('lead_candidates').select(LEAD_SELECT).eq('email', email).single()
      return data as unknown as LeadCandidate
    }
    throw new Error(`Could not start the lookup: ${error.message}`)
  }
  return created as unknown as LeadCandidate
}

export type LookupResult = {
  status: 'found' | 'no match' | 'failed' | 'not configured' | 'already in CRM'
  error?: string
  found: Partial<ContactDraft>
  provider: string | null
}

/** Step 2: PDL then web search, via the Leads enrichment. */
export async function lookUpContactOnline(
  admin: Db,
  threadId: string,
  input: { email: string; name: string | null; company: string | null; role: string | null; product_slug: string | null }
): Promise<LookupResult> {
  const cfg = enrichmentConfigured()
  if (!cfg.pdl && !cfg.web) return { status: 'not configured', found: {}, provider: null }
  const row = await ensureCandidate(admin, threadId, input)
  if (row.status === 'approved') return { status: 'already in CRM', found: {}, provider: row.enrich_provider }
  // Search with what is in the form now, not what the lead row first saw.
  await admin
    .from('lead_candidates')
    .update({ enrich_status: 'pending', enrich_attempts: 0, source_name: input.name ?? row.source_name, source_company: input.company ?? row.source_company, source_role: input.role ?? row.source_role })
    .eq('id', row.id)
  const r = await enrichPending(admin, { ids: [row.id], deadline: Date.now() + 45_000 })
  const { data } = await admin.from('lead_candidates').select(LEAD_SELECT).eq('id', row.id).single()
  const c = data as unknown as LeadCandidate
  if (!r.done) {
    return { status: r.noMatch ? 'no match' : 'failed', error: c.enrich_error ?? undefined, found: {}, provider: c.enrich_provider }
  }
  return {
    status: 'found',
    provider: c.enrich_provider,
    found: {
      name: c.name,
      role: c.job_title,
      company: c.company_name,
      website: c.company_website,
      linkedin_url: c.linkedin_url,
      location: c.location,
      company_size: c.company_size,
      company_industry: c.company_industry,
    },
  }
}

export type SaveInput = {
  threadId: string
  email: string
  name: string
  role: string | null
  company: string | null
  phone: string | null
  mobile: string | null
  website: string | null
  linkedin_url: string | null
  address: string | null
  company_size: string | null
  company_industry: string | null
  product_slug: string | null
  /** 'auto' (match or create from the company name), 'none', or an account id. */
  account: string
  /** Update this existing contact instead of making a new one. */
  contact_id: string | null
}

/** Step 3: create or update the contact (and account), link the thread. */
export async function saveContactFromEmail(admin: Db, userId: string, input: SaveInput): Promise<{ contact_id: string; account_id: string | null }> {
  const email = lower(input.email)
  if (!email.includes('@')) throw new Error('An email address is needed')
  if (!input.name.trim()) throw new Error('A name is needed')
  const row = await ensureCandidate(admin, input.threadId, { email, name: input.name, company: input.company, role: input.role, product_slug: input.product_slug })
  // One phone column: the mobile wins (it is what gets dialled); an office number also given goes in the notes.
  const phone = input.mobile?.trim() || input.phone?.trim() || null
  const edits: ApproveEdits = {
    name: input.name,
    job_title: input.role,
    linkedin_url: input.linkedin_url,
    company_name: input.company,
    company_website: input.website,
    company_size: input.company_size,
    company_industry: input.company_industry,
    product_slug: input.product_slug,
    account: input.account,
    phone,
    address: input.address,
    contact_id: input.contact_id,
    email_thread_id: input.threadId,
  }
  const res = await approveLead(admin, row.id, edits, userId)
  // Keep the second number rather than lose it.
  if (input.mobile?.trim() && input.phone?.trim() && input.phone.trim() !== input.mobile.trim()) {
    const { data: cur } = await admin.from('contacts').select('notes').eq('id', res.contact_id).maybeSingle()
    const line = `Office: ${input.phone.trim()}`
    const notes = (cur?.notes as string | null) ?? ''
    if (!notes.includes(line)) await admin.from('contacts').update({ notes: notes ? `${notes}\n${line}` : line }).eq('id', res.contact_id)
  }
  return res
}
