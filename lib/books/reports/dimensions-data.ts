// Loads the client, engagement, project and workstream tags for the ledger's
// source records, and their names. Server only.
//
// Every query is allowed to fail: bills and bank lines only carry tags once
// the reporting migration has run, and the reports must still work before it.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { PostingDims } from '../ledger'
import { completeDims, type DimensionLookups, type DimensionSources, type TimeEntryDims } from './dimensions'

type Row = Record<string, string | number | boolean | null>

async function rows(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  try {
    const { data, error } = await q
    return error ? [] : ((data ?? []) as Row[])
  } catch {
    return []
  }
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

function dims(r: Row): PostingDims | null {
  const d: PostingDims = {
    client: str(r.account_id),
    engagement: str(r.engagement_id),
    project: str(r.project_id),
    workstream: str(r.workstream_id),
  }
  return d.client || d.engagement || d.project || d.workstream ? d : null
}

function toMap(list: Row[]): Map<string, PostingDims> {
  const out = new Map<string, PostingDims>()
  for (const r of list) {
    const d = dims(r)
    if (d && typeof r.id === 'string') out.set(r.id, d)
  }
  return out
}

const LIMIT = 20000

export async function loadDimensions(supabase: SupabaseClient): Promise<{ sources: DimensionSources; lookups: DimensionLookups }> {
  const [invoices, expenses, bills, bank, payments, accounts, engagements, projects, workstreams] = await Promise.all([
    rows(supabase.from('invoices').select('id, account_id, engagement_id, workstream_id').limit(LIMIT)),
    rows(supabase.from('expenses').select('id, account_id, engagement_id, project_id, workstream_id').limit(LIMIT)),
    rows(supabase.from('bills').select('id, account_id, engagement_id, project_id').limit(LIMIT)),
    rows(
      supabase
        .from('bank_transactions')
        .select('id, account_id, engagement_id, project_id')
        .or('account_id.not.is.null,engagement_id.not.is.null,project_id.not.is.null')
        .limit(LIMIT)
    ),
    rows(supabase.from('invoice_payments').select('id, invoice_id').limit(LIMIT)),
    rows(supabase.from('accounts').select('id, name').limit(LIMIT)),
    rows(supabase.from('engagements').select('id, name, code, end_client_account_id').limit(LIMIT)),
    rows(supabase.from('projects').select('id, name, account_id, engagement_id, workstream_id').limit(LIMIT)),
    rows(supabase.from('workstreams').select('id, label').limit(1000)),
  ])

  const lookups: DimensionLookups = {
    clients: new Map(accounts.map((a) => [String(a.id), String(a.name ?? 'Client')])),
    engagements: new Map(
      engagements.map((e) => [String(e.id), { name: e.code ? `${e.name} (${e.code})` : String(e.name ?? 'Engagement'), client: str(e.end_client_account_id) ?? null }])
    ),
    projects: new Map(
      projects.map((p) => [
        String(p.id),
        { name: String(p.name ?? 'Project'), client: str(p.account_id) ?? null, engagement: str(p.engagement_id) ?? null, workstream: str(p.workstream_id) ?? null },
      ])
    ),
    workstreams: new Map(workstreams.map((w) => [String(w.id), String(w.label ?? 'Workstream')])),
  }

  return {
    sources: {
      invoice: toMap(invoices),
      expense: toMap(expenses),
      bill: toMap(bills),
      bank: toMap(bank),
      paymentInvoice: new Map(payments.filter((p) => p.invoice_id).map((p) => [String(p.id), String(p.invoice_id)])),
    },
    lookups,
  }
}

/** Logged time in a period, tagged the same way as postings. */
export async function loadTime(supabase: SupabaseClient, from: string, to: string, lookups: DimensionLookups): Promise<TimeEntryDims[]> {
  const list = await rows(
    supabase
      .from('time_entries')
      .select('entry_date, duration_minutes, account_id, engagement_id, project_id, is_running')
      .gte('entry_date', from)
      .lte('entry_date', to)
      .limit(LIMIT)
  )
  return list
    .filter((r) => !r.is_running)
    .map((r) => ({
      date: String(r.entry_date),
      minutes: Number(r.duration_minutes) || 0,
      dims: completeDims({ client: str(r.account_id), engagement: str(r.engagement_id), project: str(r.project_id) }, lookups),
    }))
}
