import type { SupabaseClient } from '@supabase/supabase-js'
import { emailDomain } from '@/lib/google/autolink'
import { companyFromDomain, isFreeMailDomain, isIgnored, websiteFromDomain } from './detect'
import { notifyLeadEvent } from './notify'
import { ENQUIRY_KIND_LABEL, enquirySummary, type ProductEnquiryPayload } from './product-intake'

/**
 * Store a product enquiry and route it:
 *   * already a contact      -> logged on their record (touchpoint), team told
 *   * new or pending lead    -> Leads (one row per email, bumped on repeats),
 *                               owned by the product's default lead owner
 *   * ignored sender/domain  -> kept in product_enquiries only, nobody told
 * Idempotent on (product, id): a retry returns the first result.
 */

type Db = SupabaseClient

export type IntakeOutcome = 'new_lead' | 'repeat_lead' | 'existing_contact' | 'ignored'
export type IntakeResult = { duplicate: boolean; outcome: IntakeOutcome; lead_id: string | null; contact_id: string | null }

const PRODUCT_WORKSTREAM: Record<string, string> = { 'mvp-cricket': 'mvp-cricket', 'engineer-os': 'app-dev', 'mvp-golf': 'app-dev' }
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (m) => `\\${m}`)

export async function ingestProductEnquiry(db: Db, p: ProductEnquiryPayload): Promise<IntakeResult> {
  const email = p.contact.email
  const summary = enquirySummary(p)
  const kindLabel = ENQUIRY_KIND_LABEL[p.kind]

  const { data: inserted, error: insErr } = await db
    .from('product_enquiries')
    .insert({
      product_slug: p.product,
      external_id: p.id,
      kind: p.kind,
      name: p.contact.name,
      email,
      phone: p.contact.phone,
      organisation: p.contact.organisation,
      role: p.contact.role,
      message: p.message,
      fields: p.fields,
      page_url: p.page_url,
      consent_text: p.consent_text,
      attribution: p.attribution,
      occurred_at: p.occurred_at,
    })
    .select('id')
    .maybeSingle()
  if (insErr) {
    if (insErr.code === '23505') {
      const { data: prev } = await db
        .from('product_enquiries')
        .select('outcome, lead_candidate_id, contact_id')
        .eq('product_slug', p.product)
        .eq('external_id', p.id)
        .maybeSingle()
      return {
        duplicate: true,
        outcome: ((prev?.outcome as IntakeOutcome | undefined) ?? 'new_lead'),
        lead_id: (prev?.lead_candidate_id as string | null) ?? null,
        contact_id: (prev?.contact_id as string | null) ?? null,
      }
    }
    throw new Error(`product_enquiries: ${insErr.message}`)
  }
  const enquiryId = inserted?.id as string

  const record = async (patch: { outcome: IntakeOutcome; lead_candidate_id?: string | null; contact_id?: string | null }) => {
    const { error } = await db.from('product_enquiries').update(patch).eq('id', enquiryId)
    if (error) console.error('[intake] could not record outcome', error.message)
  }

  const [{ data: productRow }, { data: ignoreRows }] = await Promise.all([
    db.from('team_products').select('slug, label, lead_owner_id').eq('slug', p.product).maybeSingle(),
    db.from('lead_ignore').select('pattern'),
  ])
  const productLabel = (productRow?.label as string | undefined) ?? p.product
  const owner = (productRow?.lead_owner_id as string | null | undefined) ?? null
  const who = p.contact.name ?? email
  const org = p.contact.organisation
  const headline = `${productLabel}: ${kindLabel.toLowerCase()} from ${who}${org ? ` (${org})` : ''}`

  if (isIgnored(email, new Set((ignoreRows ?? []).map((r) => String(r.pattern))))) {
    await record({ outcome: 'ignored' })
    return { duplicate: false, outcome: 'ignored', lead_id: null, contact_id: null }
  }

  // ---- Already a contact? -------------------------------------------------
  const { data: lead } = await db
    .from('lead_candidates')
    .select('id, status, contact_id, message_count, last_seen_at, product_slug, assigned_to, phone, source_name, source_company')
    .eq('email', email)
    .maybeSingle()
  let contactId = lead?.status === 'approved' ? ((lead.contact_id as string | null) ?? null) : null
  if (!contactId) {
    const { data: match } = await db.from('contacts').select('id').ilike('email', likeEscape(email)).is('merged_into', null).limit(1)
    contactId = (match?.[0]?.id as string | undefined) ?? null
  }

  if (contactId) {
    const body = [`${kindLabel} on ${productLabel}${p.page_url ? ` (${p.page_url})` : ''}.`, summary, p.contact.phone ? `Phone: ${p.contact.phone}` : null]
      .filter(Boolean)
      .join('\n\n')
    const { error: tpErr } = await db.from('touchpoints').insert({
      contact_id: contactId,
      type: 'message',
      subject: `${productLabel} ${kindLabel.toLowerCase()}`.slice(0, 300),
      body,
      occurred_at: p.occurred_at,
    })
    if (tpErr) console.error('[intake] touchpoint failed', tpErr.message)
    if (p.contact.phone) {
      await db.from('contacts').update({ phone: p.contact.phone }).eq('id', contactId).is('phone', null)
    }
    await record({ outcome: 'existing_contact', contact_id: contactId, lead_candidate_id: (lead?.id as string | undefined) ?? null })
    await notifyLeadEvent(db, {
      product: p.product,
      title: `${headline}, already in the CRM`,
      body: summary ?? 'Logged on their contact record.',
      osPath: `/crm/contacts/${contactId}`,
      seatPath: `/sales/contacts/${contactId}`,
      tag: `enquiry:${enquiryId}`,
      extraUserIds: [owner],
    })
    return { duplicate: false, outcome: 'existing_contact', lead_id: (lead?.id as string | undefined) ?? null, contact_id: contactId }
  }

  // ---- Into Leads ---------------------------------------------------------
  const latest = {
    source: 'product_form',
    subject: `${productLabel} ${kindLabel.toLowerCase()}`.slice(0, 300),
    snippet: summary?.slice(0, 1000) ?? null,
    enquiry_kind: p.kind,
    enquiry_fields: p.fields,
  }
  let leadId: string
  let outcome: IntakeOutcome
  if (lead) {
    // A repeat, or someone dismissed earlier who has now filled in a form: back in the queue.
    const patch: Record<string, unknown> = {
      ...latest,
      status: 'pending',
      message_count: (lead.message_count as number) + 1,
      last_seen_at: p.occurred_at > String(lead.last_seen_at) ? p.occurred_at : lead.last_seen_at,
      product_slug: p.product,
    }
    if (lead.status === 'dismissed') Object.assign(patch, { decided_at: null, decided_by: null, dismiss_reason: null, enrich_status: 'pending', enrich_attempts: 0 })
    if (!lead.phone && p.contact.phone) patch.phone = p.contact.phone
    if (!lead.source_name && p.contact.name) patch.source_name = p.contact.name
    if (!lead.source_company && p.contact.organisation) patch.source_company = p.contact.organisation
    if (!lead.assigned_to && owner) Object.assign(patch, { assigned_to: owner, assigned_at: new Date().toISOString() })
    const { error } = await db.from('lead_candidates').update(patch).eq('id', lead.id)
    if (error) throw new Error(`lead_candidates: ${error.message}`)
    leadId = lead.id as string
    outcome = 'repeat_lead'
  } else {
    const domain = emailDomain(email)
    const free = isFreeMailDomain(domain)
    const { data: accByDomain } =
      domain && !free
        ? await db.from('accounts').select('id').eq('record_type', 'sales').ilike('website', `%${likeEscape(domain)}%`).limit(2)
        : { data: null }
    const { data: created, error } = await db
      .from('lead_candidates')
      .insert({
        ...latest,
        email,
        source_name: p.contact.name,
        source_company: p.contact.organisation,
        source_role: p.contact.role,
        product_slug: p.product,
        workstream_slug: PRODUCT_WORKSTREAM[p.product] ?? null,
        first_seen_at: p.occurred_at,
        last_seen_at: p.occurred_at,
        name: p.contact.name,
        job_title: p.contact.role,
        company_name: p.contact.organisation ?? companyFromDomain(domain),
        company_domain: free ? null : domain,
        company_website: websiteFromDomain(domain),
        is_free_mail: free,
        phone: p.contact.phone,
        existing_account_id: accByDomain?.length === 1 ? (accByDomain[0].id as string) : null,
        assigned_to: owner,
        assigned_at: owner ? new Date().toISOString() : null,
      })
      .select('id')
      .single()
    if (error) {
      // The cron or a parallel request created the row a moment ago: treat as a repeat.
      if (error.code === '23505') {
        await db.from('product_enquiries').delete().eq('id', enquiryId)
        return ingestProductEnquiry(db, p)
      }
      throw new Error(`lead_candidates: ${error.message}`)
    }
    leadId = created.id as string
    outcome = 'new_lead'
  }

  await record({ outcome, lead_candidate_id: leadId })
  const q = `?product=${encodeURIComponent(p.product)}&lead=${leadId}`
  await notifyLeadEvent(db, {
    product: p.product,
    title: outcome === 'repeat_lead' ? `${headline} (again)` : headline,
    body: [p.contact.phone ? `Phone ${p.contact.phone}` : null, summary].filter(Boolean).join(' · ') || 'New lead waiting in Leads.',
    osPath: `/crm/leads${q}`,
    seatPath: `/sales/leads${q}`,
    tag: `lead:${leadId}`,
    extraUserIds: [owner],
  })
  return { duplicate: false, outcome, lead_id: leadId, contact_id: null }
}
