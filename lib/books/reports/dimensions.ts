// Client, engagement, project and workstream tags on postings. Pure.
//
// The ledger is built without them; they are added afterwards from the record
// each posting came from. A project fills in its engagement, client and
// workstream; an engagement fills in its client.

import type { Ledger, Posting, PostingDims } from '../ledger'

export const DIMENSIONS = ['client', 'engagement', 'project', 'workstream'] as const
export type Dimension = (typeof DIMENSIONS)[number]

export const DIMENSION_LABELS: Record<Dimension, string> = {
  client: 'Client',
  engagement: 'Engagement',
  project: 'Project',
  workstream: 'Workstream',
}

export interface DimensionSources {
  invoice: Map<string, PostingDims>
  expense: Map<string, PostingDims>
  bill: Map<string, PostingDims>
  bank: Map<string, PostingDims>
  /** Invoice id for each invoice payment id. */
  paymentInvoice: Map<string, string>
}

export interface DimensionLookups {
  /** Account id to name. */
  clients: Map<string, string>
  engagements: Map<string, { name: string; client: string | null }>
  projects: Map<string, { name: string; client: string | null; engagement: string | null; workstream: string | null }>
  workstreams: Map<string, string>
}

export const emptyLookups = (): DimensionLookups => ({ clients: new Map(), engagements: new Map(), projects: new Map(), workstreams: new Map() })

/** Fills in what a project or engagement implies. */
export function completeDims(d: PostingDims, lookups: DimensionLookups): PostingDims {
  const out: PostingDims = { ...d }
  const project = out.project ? lookups.projects.get(out.project) : undefined
  if (project) {
    if (!out.engagement && project.engagement) out.engagement = project.engagement
    if (!out.workstream && project.workstream) out.workstream = project.workstream
    if (!out.client && project.client) out.client = project.client
  }
  const engagement = out.engagement ? lookups.engagements.get(out.engagement) : undefined
  if (engagement && !out.client && engagement.client) out.client = engagement.client
  for (const k of Object.keys(out) as Dimension[]) if (!out[k]) delete out[k]
  return out
}

/** The tags for one posting, from its source record. */
function dimsFor(p: Posting, sources: DimensionSources): PostingDims | undefined {
  switch (p.source.kind) {
    case 'invoice':
      return sources.invoice.get(p.source.id)
    case 'payment': {
      const invoiceId = sources.paymentInvoice.get(p.source.id)
      return invoiceId ? sources.invoice.get(invoiceId) : undefined
    }
    case 'expense':
      return sources.expense.get(p.source.id)
    case 'bill':
      return sources.bill.get(p.source.id)
    case 'bank':
      return sources.bank.get(p.source.id)
    default:
      return undefined
  }
}

/** A copy of the ledger with every posting tagged where its source is. */
export function tagLedger(ledger: Ledger, sources: DimensionSources, lookups: DimensionLookups): Ledger {
  const cache = new Map<PostingDims, PostingDims>()
  const postings = ledger.postings.map((p) => {
    const raw = dimsFor(p, sources)
    if (!raw) return p
    let dims = cache.get(raw)
    if (!dims) cache.set(raw, (dims = completeDims(raw, lookups)))
    return Object.keys(dims).length > 0 ? { ...p, dims } : p
  })
  return { ...ledger, postings }
}

export type DimensionFilter = Partial<Record<Dimension, string>>

export const hasDimensionFilter = (f: DimensionFilter) => DIMENSIONS.some((d) => f[d])

export function matchesDimensions(p: Pick<Posting, 'dims'>, f: DimensionFilter): boolean {
  for (const d of DIMENSIONS) {
    const want = f[d]
    if (!want) continue
    const have = p.dims?.[d]
    if (want === 'none' ? have : have !== want) return false
  }
  return true
}

/** The name of a tag value. */
export function dimensionName(d: Dimension, id: string | undefined, lookups: DimensionLookups): string {
  if (!id || id === 'none') return 'Not assigned'
  switch (d) {
    case 'client':
      return lookups.clients.get(id) ?? 'Unknown client'
    case 'engagement':
      return lookups.engagements.get(id)?.name ?? 'Unknown engagement'
    case 'project':
      return lookups.projects.get(id)?.name ?? 'Unknown project'
    case 'workstream':
      return lookups.workstreams.get(id) ?? 'Unknown workstream'
  }
}

/** "for Qola, engagement Qola UK" style words for a filter. */
export function describeFilter(f: DimensionFilter, lookups: DimensionLookups): string {
  return DIMENSIONS.filter((d) => f[d])
    .map((d) => `${DIMENSION_LABELS[d].toLowerCase()} ${dimensionName(d, f[d], lookups)}`)
    .join(', ')
}

export function parseDimensionFilter(params: Record<string, string | undefined>): DimensionFilter {
  const out: DimensionFilter = {}
  for (const d of DIMENSIONS) {
    const v = (params[d] ?? '').trim()
    if (v === 'none' || /^[0-9a-f-]{36}$/i.test(v)) out[d] = v
  }
  return out
}

// ── Hours ────────────────────────────────────────────────

export interface TimeEntryDims {
  date: string
  minutes: number
  dims: PostingDims
}
