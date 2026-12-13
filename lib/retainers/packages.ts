import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ServicePackage } from '@/lib/types'

/** The package catalogue. Empty (never an error) before the migration is run. */
export async function listPackages(client: SupabaseClient, opts: { activeOnly?: boolean } = {}): Promise<ServicePackage[]> {
  let query = client.from('service_packages').select('*').order('sort_order').order('name')
  if (opts.activeOnly) query = query.eq('active', true)
  const { data, error } = await query
  if (error || !data) return []
  return data.map((p) => ({ ...(p as ServicePackage), monthly_price: Number(p.monthly_price) || 0 }))
}

export const PACKAGE_CATEGORY_LABEL: Record<ServicePackage['category'], string> = {
  seo: 'SEO',
  hosting: 'Hosting',
  maintenance: 'Maintenance',
  other: 'Other',
}

export const PackageBody = z.object({
  name: z.string().trim().min(1, 'Name the package').max(120),
  category: z.enum(['seo', 'hosting', 'maintenance', 'other']).default('other'),
  description: z.string().trim().max(1000).nullable().optional(),
  monthly_price: z.coerce.number().min(0).max(100000),
  active: z.boolean().optional(),
  sort_order: z.coerce.number().int().min(0).max(1000).optional(),
})

const LineBody = z.object({
  package_id: z.string().uuid().nullable().optional(),
  description: z.string().trim().min(1, 'Every line needs a description').max(300),
  qty: z.coerce.number().positive().max(10000).default(1),
  unit_price: z.coerce.number().min(0).max(1000000),
})

/** Create or edit a retainer. All fields optional on edit. */
export const RetainerBody = z.object({
  title: z.string().trim().min(1, 'Give the retainer a title').max(200),
  account_id: z.string().uuid().nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  workstream_id: z.string().uuid().nullable().optional(),
  engagement_id: z.string().uuid().nullable().optional(),
  project_id: z.string().uuid().nullable().optional(),
  collection_method: z.enum(['direct_debit', 'bank_transfer']).default('direct_debit'),
  billing_day: z.coerce.number().int().min(1).max(28).default(1),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  vat_rate: z.coerce.number().min(0).max(100).default(0),
  payment_terms_days: z.coerce.number().int().min(0).max(90).default(14),
  auto_send: z.boolean().default(true),
  notes: z.string().trim().max(2000).nullable().optional(),
  lines: z.array(LineBody).min(1, 'Add at least one line').max(50),
})
