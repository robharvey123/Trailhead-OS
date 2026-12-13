import QuoteListClient from '@/components/os/quotes/QuoteListClient'
import { getQuotes } from '@/lib/db/quotes'
import { londonDate } from '@/lib/invoices/schedule'
import { buildQuoteKpis, buildQuoteRows, type QuoteListAcceptance, type QuoteListEvent } from '@/lib/quotes/list'
import { proposalUrl } from '@/lib/quotes/publish'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Quotes' }

const TABS = new Set(['all', 'draft', 'open', 'expired', 'accepted', 'declined', 'archived'])
// Old ?status= links keep working.
const LEGACY_TAB: Record<string, string> = { review: 'draft', sent: 'open', converted: 'accepted', rejected: 'declined' }

export default async function QuotesPage({
  searchParams,
}: {
  searchParams?: Promise<{ status?: string; account?: string; q?: string }>
}) {
  const params = searchParams ? await searchParams : undefined
  const rawTab = params?.status ?? 'all'
  const tab = TABS.has(rawTab) ? rawTab : LEGACY_TAB[rawTab] ?? 'all'
  const supabase = await createClient()
  const quotes = await getQuotes({}, supabase).catch(() => [])

  const ids = quotes.map((q) => q.id)
  const [acceptRes, eventRes] = ids.length
    ? await Promise.all([
        supabase.from('quote_acceptances').select('quote_id, signer_name, accepted_at, total, meta, selected_line_item_ids').in('quote_id', ids),
        supabase
          .from('quote_events')
          .select('quote_id, type, created_at')
          .in('quote_id', ids)
          .in('type', ['accepted', 'declined', 'question'])
          .order('created_at', { ascending: false })
          .limit(1000),
      ])
    : [{ data: [] }, { data: [] }]

  type AcceptRow = {
    quote_id: string
    signer_name: string
    accepted_at: string
    total: number | string
    meta: Record<string, unknown> | null
    selected_line_item_ids: unknown
  }
  const acceptances: QuoteListAcceptance[] = ((acceptRes.data ?? []) as AcceptRow[]).map((a) => ({
    quote_id: a.quote_id,
    signer_name: a.signer_name,
    accepted_at: a.accepted_at,
    total: Number(a.total) || 0,
    manual: Boolean(a.meta?.manual),
    selected_line_item_ids: Array.isArray(a.selected_line_item_ids) ? a.selected_line_item_ids.map(String) : null,
  }))
  const events = (eventRes.data ?? []) as QuoteListEvent[]

  const names = new Map(
    quotes.map((q) => [q.id, { client: q.account_name ?? q.contact_company ?? q.contact_name ?? q.enquiry?.biz_name ?? null, sub: q.workstream?.label ?? null }] as const)
  )
  const invoices = new Map(quotes.filter((q) => q.invoice).map((q) => [q.id, q.invoice!.invoice_number]))

  const today = londonDate()
  const rows = buildQuoteRows({ quotes, acceptances, events, names, invoices, today })
  const kpis = buildQuoteKpis(rows, today)
  const links = Object.fromEntries(quotes.filter((q) => q.public_token).map((q) => [q.id, proposalUrl(q.public_token!)]))
  const recipients = Object.fromEntries(
    quotes
      .map((q) => [q.id, q.contact?.email ?? q.enquiry?.contact_email ?? null] as const)
      .filter((e): e is readonly [string, string] => Boolean(e[1]))
  )

  const accountIds = new Set(quotes.map((q) => q.account_id).filter(Boolean))
  const accounts = [...new Map(quotes.filter((q) => q.account && accountIds.has(q.account_id)).map((q) => [q.account!.id, q.account!.name])).entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name))

  return (
    <QuoteListClient
      rows={rows}
      kpis={kpis}
      links={links}
      recipients={recipients}
      accounts={accounts}
      initialTab={tab}
      initialAccount={params?.account ?? ''}
      initialQuery={params?.q ?? ''}
    />
  )
}
