// Gathers what a dividend voucher or board minute needs. Server only.

import type { SupabaseClient } from '@supabase/supabase-js'
import { getCompanySettings } from '@/lib/company-settings'
import { distributableReserves } from './directors'
import { listDividends, listShareholders, type DividendRow, type ShareholderRow } from './directors-data'
import type { DividendDoc } from './dividend-pdf'
import { loadLedger } from './ledger-data'

export async function loadDividendDoc(
  supabase: SupabaseClient,
  id: string
): Promise<{ doc: DividendDoc; dividend: DividendRow; holders: ShareholderRow[] } | null> {
  const [dividends, holders, settings, ctx] = await Promise.all([
    listDividends(supabase),
    listShareholders(supabase),
    getCompanySettings(supabase),
    loadLedger(supabase),
  ])
  const dividend = dividends.find((d) => d.id === id)
  if (!dividend) return null
  const office = [settings.address_line1, settings.address_line2, settings.city, settings.postcode].filter(Boolean).join(', ')
  // What was available before this dividend, as the board saw it.
  const reserves = ctx.ready ? distributableReserves(ctx.ledger, ctx.accounts, dividend.declaredOn, ctx.yearEnd).available + dividend.total : null
  return {
    dividend,
    holders,
    doc: {
      companyName: settings.company_name,
      companyNumber: settings.company_number ?? '',
      registeredOffice: office || 'the registered office',
      reference: `DIV-${dividend.number}`,
      declaredOn: dividend.declaredOn,
      shareClass: dividend.shareClass,
      perShare: dividend.perShare,
      total: dividend.total,
      totalShares: dividend.allocations.reduce((s, a) => s + a.shares, 0),
      directors: holders.filter((h) => h.isDirector && !h.archived).map((h) => h.name),
      reservesAvailable: reserves == null ? null : Math.round(reserves * 100) / 100,
    },
  }
}
