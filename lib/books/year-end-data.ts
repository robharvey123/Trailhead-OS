// Reads the fixed asset register, period adjustments and the lock date.
// Server only; RLS limits it to owner/admin. Every read tolerates the year end
// migration not having been run yet: it comes back empty with ready: false.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdjustmentKind, FixedAsset, PeriodAdjustment } from './year-end'

interface AssetRow {
  id: string
  name: string
  purchase_date: string
  cost: number
  residual: number
  asset_code: string
  depreciation_code: string
  method: FixedAsset['method']
  life_months: number | null
  rate_percent: number | null
  disposed_on: string | null
}

interface AdjustmentRow {
  id: string
  kind: AdjustmentKind
  date: string
  account_code: string
  amount: number
  description: string
  reverse: boolean
}

export async function listFixedAssets(supabase: SupabaseClient): Promise<{ ready: boolean; error?: string; assets: FixedAsset[] }> {
  const { data, error } = await supabase
    .from('fixed_assets')
    .select('id, name, purchase_date, cost, residual, asset_code, depreciation_code, method, life_months, rate_percent, disposed_on')
    .order('purchase_date')
    .limit(2000)
  if (error) return { ready: false, error: error.message, assets: [] }
  return {
    ready: true,
    assets: ((data ?? []) as AssetRow[]).map((r) => ({
      id: r.id,
      name: r.name,
      purchaseDate: r.purchase_date,
      cost: Number(r.cost) || 0,
      residual: Number(r.residual) || 0,
      assetCode: r.asset_code,
      depreciationCode: r.depreciation_code,
      method: r.method,
      lifeMonths: r.life_months == null ? null : Number(r.life_months),
      ratePercent: r.rate_percent == null ? null : Number(r.rate_percent),
      disposedOn: r.disposed_on,
    })),
  }
}

export async function listAdjustments(supabase: SupabaseClient): Promise<PeriodAdjustment[]> {
  const { data, error } = await supabase
    .from('period_adjustments')
    .select('id, kind, date, account_code, amount, description, reverse')
    .order('date')
    .limit(5000)
  if (error) return []
  return ((data ?? []) as AdjustmentRow[]).map((r) => ({
    id: r.id,
    kind: r.kind,
    date: r.date,
    accountCode: r.account_code,
    amount: Number(r.amount) || 0,
    description: r.description,
    reverse: r.reverse,
  }))
}

export async function loadLockDate(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase.from('os_company_settings').select('lock_date').eq('key', 'default').maybeSingle<{ lock_date: string | null }>()
  if (error) return null
  return data?.lock_date ?? null
}

/** A friendly message for the lock trigger's error, else the error itself. */
export function lockMessage(message: string): string {
  return message.includes('locked up to') ? message.replace(/^.*?(The books are locked)/, '$1') : message
}
