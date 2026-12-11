import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentProfile } from '@/lib/auth/roles'
import {
  approveLead,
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
  const { supabase, isAdmin } = await caller()
  const [pending, decided, products] = await Promise.all([
    supabase.from('lead_candidates').select(LEAD_SELECT).eq('status', 'pending').order('last_seen_at', { ascending: false }).limit(200),
    supabase.from('lead_candidates').select(LEAD_SELECT).neq('status', 'pending').order('decided_at', { ascending: false, nullsFirst: false }).limit(50),
    supabase.from('team_products').select('slug, label').order('sort_order'),
  ])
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
