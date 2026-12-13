import { notFound } from 'next/navigation'
import QuoteDetailClient from '@/components/os/QuoteDetailClient'
import type { ClientPageData } from '@/components/os/QuoteClientPagePanel'
import { getAccounts } from '@/lib/db/accounts'
import { getContacts } from '@/lib/db/contacts'
import { getProjects } from '@/lib/db/projects'
import { getQuoteById, getQuoteVersions } from '@/lib/db/quotes'
import type { QuoteFieldOptions } from '@/components/os/QuoteHeaderFields'
import { buildPublicItems } from '@/lib/quotes/projection'
import { proposalUrl, publishGateFailures } from '@/lib/quotes/publish'
import { createClient } from '@/lib/supabase/server'
import { getCompanySettings } from '@/lib/company-settings'
import { londonDate } from '@/lib/invoices/schedule'
import { buildQuoteRows } from '@/lib/quotes/list'
import type { QuoteAcceptance, QuoteEvent } from '@/lib/types'
import type { QuoteContractData } from '@/components/os/QuoteContractPanel'
import { getContractSettings, listTemplates, signedContractForQuote } from '@/lib/contracts/data'
import { mergeTerms } from '@/lib/contracts/render'
import type { ContractTerms } from '@/lib/contracts/types'
import type { SupabaseClient } from '@supabase/supabase-js'

async function loadContractData(supabase: SupabaseClient, id: string): Promise<QuoteContractData> {
  const { data, error } = await supabase.from('quotes').select('contract_template_id, contract_terms').eq('id', id).maybeSingle()
  if (error) return { available: false, templates: [], templateId: null, terms: {}, signed: null, hasSignature: false, solicitorReviewed: false }
  const row = data as { contract_template_id: string | null; contract_terms: Partial<ContractTerms> | null } | null
  const [templates, signed, settings] = await Promise.all([
    listTemplates(supabase, { activeOnly: true }).catch(() => []),
    signedContractForQuote(id, supabase),
    getContractSettings(supabase),
  ])
  return {
    available: true,
    templates: templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind, defaults: mergeTerms(t.defaults, null) })),
    templateId: row?.contract_template_id ?? null,
    terms: row?.contract_terms ?? {},
    signed: signed ? { id: signed.id, number: signed.contract_number, signer: signed.client_signed_name, signedAt: signed.client_signed_at } : null,
    hasSignature: Boolean(settings.signature_svg),
    solicitorReviewed: Boolean(settings.solicitor_reviewed_at),
  }
}

export const metadata = { title: 'Quote' }

export default async function QuoteDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams?: Promise<{ warning?: string; send?: string }>
}) {
  const { id } = await params
  const resolvedSearchParams = searchParams ? await searchParams : undefined
  const supabase = await createClient()
  const [quote, versions, events, acceptance, accounts, contacts, projects, companySettings] = await Promise.all([
    getQuoteById(id, supabase).catch(() => null),
    getQuoteVersions(id, supabase).catch(() => []),
    supabase
      .from('quote_events')
      .select('id, quote_id, type, meta, created_at')
      .eq('quote_id', id)
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => (data ?? []) as QuoteEvent[]),
    supabase
      .from('quote_acceptances')
      .select('*')
      .eq('quote_id', id)
      .maybeSingle()
      .then(({ data }) => (data as QuoteAcceptance | null) ?? null),
    getAccounts({}, supabase).catch(() => []),
    getContacts({}, supabase).catch(() => []),
    getProjects({}, supabase).catch(() => []),
    getCompanySettings(supabase).catch(() => null),
  ])

  if (!quote) {
    notFound()
  }
  const contractData = await loadContractData(supabase, id)

  const items = buildPublicItems(quote.line_items ?? [], quote.scope ?? [])
  const clientPage: ClientPageData = {
    publicUrl: quote.public_token ? proposalUrl(quote.public_token) : null,
    gateFailures: publishGateFailures(quote),
    events,
    acceptance,
    itemTitles: Object.fromEntries(items.map((item) => [item.id, item.title])),
  }

  // Slim option lists for the inline header editors (no CRM payload to the client).
  const fieldOptions: QuoteFieldOptions = {
    accounts: accounts.map((a) => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name)),
    contacts: contacts
      .map((c) => ({ id: c.id, name: c.name, account_id: c.account_id ?? null, company: c.company ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    projects: projects.map((p) => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)),
  }

  const [row] = buildQuoteRows({
    quotes: [quote],
    acceptances: acceptance
      ? [
          {
            quote_id: acceptance.quote_id,
            signer_name: acceptance.signer_name,
            accepted_at: acceptance.accepted_at,
            total: Number(acceptance.total) || 0,
            manual: Boolean(acceptance.meta?.manual),
            selected_line_item_ids: Array.isArray(acceptance.selected_line_item_ids) ? acceptance.selected_line_item_ids.map(String) : null,
          },
        ]
      : [],
    events,
    names: new Map([[quote.id, { client: quote.account_name ?? quote.contact_company ?? quote.contact_name ?? quote.enquiry?.biz_name ?? null, sub: quote.workstream?.label ?? null }]]),
    invoices: new Map(quote.invoice ? [[quote.id, quote.invoice.invoice_number]] : []),
    today: londonDate(),
  })

  return (
    <QuoteDetailClient
      row={row}
      companySettings={companySettings}
      openSend={resolvedSearchParams?.send === '1'}
      fieldOptions={fieldOptions}
      quote={quote}
      versions={versions}
      clientPage={clientPage}
      warning={resolvedSearchParams?.warning ?? null}
      contractData={contractData}
    />
  )
}
