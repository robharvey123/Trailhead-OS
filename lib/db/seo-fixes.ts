import { createClient } from '@/lib/supabase/server'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

export const SEO_FIX_STATUSES = ['open', 'building', 'pr_open', 'needs_rob', 'merged', 'closed', 'skipped'] as const
export type SeoFixStatus = (typeof SEO_FIX_STATUSES)[number]

export interface SeoFix {
  id: string
  site_id: string
  report_date: string
  rank: number
  title: string
  detail: string
  evidence: string | null
  target: string | null
  status: SeoFixStatus
  note: string | null
  pr_url: string | null
  pr_number: number | null
  created_at: string
  updated_at: string
  site: { name: string; domain: string; repo: string | null } | null
}

export async function getSeoFixes(supabase: SupabaseClient): Promise<SeoFix[]> {
  const { data, error } = await supabase
    .from('seo_fixes')
    .select('*, site:site_id(name, domain, repo)')
    .order('report_date', { ascending: false })
    .order('rank', { ascending: true })
    .limit(300)
  if (error) throw new Error(error.message)
  return (data ?? []) as SeoFix[]
}

/** Rob can only park or reopen a fix here. PRs, merges and closes are recorded by the fix builder. */
export async function setSeoFixStatus(
  supabase: SupabaseClient,
  id: string,
  status: Extract<SeoFixStatus, 'open' | 'skipped'>
): Promise<void> {
  const { error } = await supabase.from('seo_fixes').update({ status }).eq('id', id)
  if (error) throw new Error(error.message)
}
