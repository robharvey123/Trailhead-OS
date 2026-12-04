// Shareholders and dividends. Server only; RLS limits these to owner/admin.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Holder } from './directors'

export interface ShareholderRow extends Holder {
  address: string | null
}

export interface DividendRow {
  id: string
  number: number
  declaredOn: string
  shareClass: string
  perShare: number
  total: number
  journalId: string | null
  note: string | null
  allocations: Array<{ shareholderId: string; shares: number; amount: number }>
}

export async function listShareholders(supabase: SupabaseClient): Promise<ShareholderRow[]> {
  const { data, error } = await supabase
    .from('shareholders')
    .select('id, name, address, is_director, shares, share_class, dla_code, archived')
    .order('created_at')
  if (error) throw new Error(error.message)
  return (
    (data ?? []) as Array<{
      id: string
      name: string
      address: string | null
      is_director: boolean
      shares: number
      share_class: string
      dla_code: string | null
      archived: boolean
    }>
  ).map((r) => ({
    id: r.id,
    name: r.name,
    address: r.address,
    isDirector: r.is_director,
    shares: Number(r.shares) || 0,
    shareClass: r.share_class,
    dlaCode: r.dla_code,
    archived: r.archived,
  }))
}

export async function listDividends(supabase: SupabaseClient): Promise<DividendRow[]> {
  const { data, error } = await supabase
    .from('dividends')
    .select('id, number, declared_on, share_class, per_share, total, journal_id, note, dividend_allocations(shareholder_id, shares, amount)')
    .order('declared_on', { ascending: false })
  if (error) throw new Error(error.message)
  return (
    (data ?? []) as Array<{
      id: string
      number: number
      declared_on: string
      share_class: string
      per_share: number
      total: number
      journal_id: string | null
      note: string | null
      dividend_allocations: Array<{ shareholder_id: string; shares: number; amount: number }>
    }>
  ).map((d) => ({
    id: d.id,
    number: d.number,
    declaredOn: d.declared_on,
    shareClass: d.share_class,
    perShare: Number(d.per_share),
    total: Number(d.total),
    journalId: d.journal_id,
    note: d.note,
    allocations: d.dividend_allocations.map((a) => ({ shareholderId: a.shareholder_id, shares: Number(a.shares), amount: Number(a.amount) })),
  }))
}

/** The next free director's loan code, 2501 to 2599. */
export async function nextLoanCode(supabase: SupabaseClient): Promise<string | null> {
  const { data } = await supabase.from('ledger_accounts').select('code').gte('code', '2501').lte('code', '2599')
  const used = new Set(((data ?? []) as Array<{ code: string }>).map((r) => r.code))
  for (let n = 2501; n <= 2599; n++) if (!used.has(String(n))) return String(n)
  return null
}
