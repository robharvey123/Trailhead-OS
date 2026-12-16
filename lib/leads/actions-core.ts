import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentProfile } from '@/lib/auth/roles'
import {
  approveLead,
  assignLead,
  dismissLead,
  enrichPending,
  enrichmentConfigured,
  LEAD_SELECT,
  restoreLead,
  scanForLeads,
  type ApproveEdits,
  type DismissScope,
  type LeadCandidate,
} from './service'

/**
 * Shared by the OS page (/crm/leads) and the seat page (/sales/leads).
 *
 * Reads go through the caller's own client, so RLS decides what they see
 * (owner/admin: everything; a seat with Enquiries on: its own products).
 * Writes then run with the service role, but only after the caller has been
 * shown to see the row, because a seat may not insert contacts or accounts
 * directly.
 */

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string }

export type LeadInboxData = {
  pending: LeadCandidate[]
  decided: LeadCandidate[]
  products: Array<{ slug: string; label: string }>
  accounts: Record<string, string>
  config: { pdl: boolean; web: boolean; pdlUsed: number | null; pdlLimit: number; lastRunAt: string | null } | null
  /** People a lead can be handed to. products null = sees every product (owner/admin). */
  team: Array<{ id: string; name: string; products: string[] | null }>
  /** Default lead owner per product slug. */
  owners: Record<string, string | null>
  me: string
  isAdmin: boolean
  /** Product enquiries from people already in the CRM (logged on their record, not queued). */
  known: KnownEnquiry[]
  /** Every product enquiry behind each lead, oldest first (one person can ask about several products). */
  history: Record<string, LeadEnquiry[]>
}

export type LeadEnquiry = { product_slug: string; kind: string; received_at: string; message: string | null }

export type KnownEnquiry = {
  id: string
  product_slug: string
  kind: string
  name: string | null
  email: string | null
  phone: string | null
  organisation: string | null
  message: string | null
  fields: Record<string, string | number | boolean | null | string[]> | null
  received_at: string
  contact_id: string | null
  contact_name: string | null
}

async function loadTeam(): Promise<{ team: LeadInboxData['team']; owners: LeadInboxData['owners'] }> {
  const db = admin()
  const [{ data: profiles }, { data: links }, { data: products }] = await Promise.all([
    db.from('profiles').select('id, role, display_name').in('role', ['owner', 'admin', 'sales', 'team']),
    db.from('user_products').select('user_id, product_slug'),
    db.from('team_products').select('slug, lead_owner_id'),
  ])
  const byUser = new Map<string, string[]>()
  for (const l of links ?? []) byUser.set(l.user_id as string, [...(byUser.get(l.user_id as string) ?? []), l.product_slug as string])
  const team = (profiles ?? [])
    .map((p) => {
      const seat = p.role === 'sales' || p.role === 'team'
      return { id: p.id as string, name: ((p.display_name as string | null) ?? '').trim() || (seat ? 'Team member' : 'Owner'), products: seat ? byUser.get(p.id as string) ?? [] : null }
    })
    .filter((m) => m.products === null || m.products.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
  const owners: Record<string, string | null> = {}
  for (const p of products ?? []) owners[p.slug as string] = ((p as { lead_owner_id?: string | null }).lead_owner_id as string | null) ?? null
  return { team, owners }
}

async function caller() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase).catch(() => null)
  if (!profile) throw new Error('Please sign in again')
  return { supabase, profile, isAdmin: profile.role === 'owner' || profile.role === 'admin' }
}

async function assertVisible(supabase: SupabaseClient, id: string) {
  const { data, error } = await supabase.from('lead_candidates').select('id').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new Error('That lead is not in your list')
}

const admin = () => createAdminClient() as unknown as SupabaseClient

export async function loadLeadInbox(): Promise<LeadInboxData> {
  const { supabase, isAdmin, profile } = await caller()
  const [pending, decided, products, people, knownRes] = await Promise.all([
    supabase.from('lead_candidates').select(LEAD_SELECT).eq('status', 'pending').order('last_seen_at', { ascending: false }).limit(200),
    supabase.from('lead_candidates').select(LEAD_SELECT).neq('status', 'pending').order('decided_at', { ascending: false, nullsFirst: false }).limit(50),
    supabase.from('team_products').select('slug, label').order('sort_order'),
    loadTeam().catch(() => ({ team: [], owners: {} })),
    supabase
      .from('product_enquiries')
      .select('id, product_slug, kind, name, email, phone, organisation, message, fields, received_at, contact_id')
      .eq('outcome', 'existing_contact')
      .gte('received_at', new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order('received_at', { ascending: false })
      .limit(50),
  ])
  const knownRows = (knownRes.error ? [] : knownRes.data ?? []) as Array<Omit<KnownEnquiry, 'contact_name'>>
  const contactIds = [...new Set(knownRows.map((k) => k.contact_id).filter((x): x is string => !!x))]
  const contactNames: Record<string, string> = {}
  if (contactIds.length) {
    const { data } = await admin().from('contacts').select('id, name').in('id', contactIds)
    for (const c of data ?? []) contactNames[c.id as string] = c.name as string
  }
  const known: KnownEnquiry[] = knownRows.map((k) => ({ ...k, contact_name: k.contact_id ? contactNames[k.contact_id] ?? null : null }))

  const history: Record<string, LeadEnquiry[]> = {}
  const leadIds = ((pending.data ?? []) as unknown as LeadCandidate[]).map((l) => l.id)
  if (leadIds.length) {
    // Service role: a seat may see a lead whose earlier enquiries were for another product.
    const { data } = await admin()
      .from('product_enquiries')
      .select('lead_candidate_id, product_slug, kind, received_at, message')
      .in('lead_candidate_id', leadIds)
      .order('received_at', { ascending: true })
      .limit(1000)
    for (const r of data ?? []) {
      const id = r.lead_candidate_id as string
      ;(history[id] ??= []).push({ product_slug: r.product_slug as string, kind: r.kind as string, received_at: r.received_at as string, message: (r.message as string | null) ?? null })
    }
  }
  if (pending.error) throw new Error(pending.error.message)
  const rows = [...(pending.data ?? []), ...(decided.data ?? [])] as unknown as LeadCandidate[]
  const accountIds = [...new Set(rows.flatMap((r) => [r.existing_account_id, r.account_id]).filter((x): x is string => !!x))]
  const accounts: Record<string, string> = {}
  if (accountIds.length) {
    const { data } = await admin().from('accounts').select('id, name').in('id', accountIds)
    for (const a of data ?? []) accounts[a.id as string] = a.name as string
  }

  let config: LeadInboxData['config'] = null
  if (isAdmin) {
    const cfg = enrichmentConfigured()
    const d = new Date()
    const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString()
    const [{ count }, { data: state }] = await Promise.all([
      supabase.from('lead_candidates').select('id', { count: 'exact', head: true }).like('enrich_provider', 'pdl%').gte('enriched_at', month),
      supabase.from('lead_scan_state').select('last_run_at').eq('id', 1).maybeSingle(),
    ])
    config = { ...cfg, pdlUsed: count ?? null, pdlLimit: Number(process.env.LEADS_PDL_MONTHLY_LIMIT ?? 95), lastRunAt: (state?.last_run_at as string | null) ?? null }
  }

  return {
    pending: (pending.data ?? []) as unknown as LeadCandidate[],
    decided: (decided.data ?? []) as unknown as LeadCandidate[],
    products: (products.data ?? []) as Array<{ slug: string; label: string }>,
    accounts,
    config,
    team: people.team,
    owners: people.owners,
    me: profile.id,
    isAdmin,
    known,
    history,
  }
}

const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : 'Something went wrong' })

export async function approveLeadCore(id: string, edits: ApproveEdits): Promise<ActionResult<{ contact_id: string }>> {
  try {
    const { supabase, profile } = await caller()
    await assertVisible(supabase, id)
    // A seat may only move a lead between its own products.
    if (edits.product_slug && profile.role !== 'owner' && profile.role !== 'admin') {
      const { data } = await supabase.from('user_products').select('product_slug').eq('user_id', profile.id).eq('product_slug', edits.product_slug).maybeSingle()
      if (!data) return { ok: false, error: 'You can only file leads under your own products' }
    }
    const res = await approveLead(admin(), id, edits, profile.id)
    return { ok: true, contact_id: res.contact_id }
  } catch (e) {
    return fail(e)
  }
}

export async function dismissLeadCore(id: string, scope: DismissScope, reason: string | null): Promise<ActionResult> {
  try {
    const { supabase, profile } = await caller()
    await assertVisible(supabase, id)
    await dismissLead(admin(), id, scope, reason, profile.id)
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

export async function restoreLeadCore(id: string): Promise<ActionResult> {
  try {
    const { supabase } = await caller()
    await assertVisible(supabase, id)
    await restoreLead(admin(), id)
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

export async function reEnrichLeadCore(id: string): Promise<ActionResult<{ status: string }>> {
  try {
    const { supabase } = await caller()
    await assertVisible(supabase, id)
    const db = admin()
    await db.from('lead_candidates').update({ enrich_status: 'pending', enrich_attempts: 0 }).eq('id', id)
    const r = await enrichPending(db, { ids: [id], deadline: Date.now() + 45_000 })
    return { ok: true, status: r.done ? 'found' : r.noMatch ? 'no match' : r.skipped ? 'no provider' : 'failed' }
  } catch (e) {
    return fail(e)
  }
}

export async function scanNowCore(): Promise<ActionResult<{ added: number; enriched: number }>> {
  try {
    const { isAdmin } = await caller()
    if (!isAdmin) return { ok: false, error: 'Only the owner can run a scan' }
    const db = admin()
    const scan = await scanForLeads(db)
    const enrich = await enrichPending(db, { deadline: Date.now() + 35_000 })
    return { ok: true, added: scan.added, enriched: enrich.done }
  } catch (e) {
    return fail(e)
  }
}

export async function assignLeadCore(id: string, assignee: string | null): Promise<ActionResult> {
  try {
    const { supabase, profile } = await caller()
    await assertVisible(supabase, id)
    if (assignee) {
      const { team } = await loadTeam()
      const { data: lead } = await supabase.from('lead_candidates').select('product_slug').eq('id', id).maybeSingle()
      const member = team.find((m) => m.id === assignee)
      const product = (lead?.product_slug as string | null) ?? null
      if (!member) return { ok: false, error: 'That person cannot take leads' }
      if (member.products && (!product || !member.products.includes(product))) {
        return { ok: false, error: `${member.name} does not work on that product` }
      }
    }
    await assignLead(admin(), id, assignee, profile.id)
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}

/** Owner/admin: who new leads for a product go to by default. */
export async function setProductLeadOwnerCore(product: string, owner: string | null): Promise<ActionResult> {
  try {
    const { isAdmin } = await caller()
    if (!isAdmin) return { ok: false, error: 'Only the owner can change lead routing' }
    if (owner) {
      const { team } = await loadTeam()
      const member = team.find((m) => m.id === owner)
      if (!member) return { ok: false, error: 'That person cannot take leads' }
      if (member.products && !member.products.includes(product)) return { ok: false, error: `${member.name} does not have that product. Add it in Settings > Team first.` }
    }
    const { error } = await admin().from('team_products').update({ lead_owner_id: owner }).eq('slug', product)
    if (error) return { ok: false, error: error.message.includes('lead_owner_id') ? 'Run the product enquiry SQL first' : error.message }
    return { ok: true }
  } catch (e) {
    return fail(e)
  }
}
