import type { SupabaseClient } from '@supabase/supabase-js'
import type { ContractFormOptions } from '@/components/os/ContractForm'
import { listTemplates } from './data'
import { mergeTerms } from './render'

type Row = Record<string, unknown>
const s = (v: unknown) => (typeof v === 'string' ? v : null)

export function accountAddress(a: Row): string | null {
  const parts = [s(a.address_line1), s(a.address_line2), s(a.city), s(a.postcode), s(a.country)].filter((p): p is string => Boolean(p && p.trim()))
  return parts.length > 0 ? parts.join(', ') : s(a.hq_address)
}

/** Option lists for the standalone agreement form. */
export async function loadContractFormOptions(supabase: SupabaseClient): Promise<ContractFormOptions> {
  const [templates, accounts, contacts, engagements, retainers] = await Promise.all([
    listTemplates(supabase, { activeOnly: true }).catch(() => []),
    supabase.from('accounts').select('id, name, company_number, address_line1, address_line2, city, postcode, country, hq_address').order('name').limit(2000),
    supabase.from('contacts').select('id, name, email, account_id, role').order('name').limit(5000),
    supabase.from('engagements').select('id, code, name, end_client_account_id, billed_via_account_id').order('created_at', { ascending: false }).limit(1000),
    supabase.from('retainers').select('id, title, account_id').order('created_at', { ascending: false }).limit(1000),
  ])
  return {
    templates: templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind, defaults: mergeTerms(t.defaults, null) })),
    accounts: ((accounts.data ?? []) as Row[]).map((a) => ({ id: String(a.id), name: String(a.name ?? ''), company_number: s(a.company_number), address: accountAddress(a) })),
    contacts: ((contacts.data ?? []) as Row[]).map((c) => ({ id: String(c.id), name: String(c.name ?? ''), email: s(c.email), account_id: s(c.account_id), role: s(c.role) })),
    engagements: ((engagements.data ?? []) as Row[]).map((e) => ({
      id: String(e.id),
      label: [s(e.code), s(e.name)].filter(Boolean).join(' · '),
      account_id: s(e.end_client_account_id) ?? s(e.billed_via_account_id),
    })),
    retainers: ((retainers.data ?? []) as Row[]).map((r) => ({ id: String(r.id), label: String(r.title ?? 'Retainer'), account_id: s(r.account_id) })),
  }
}
