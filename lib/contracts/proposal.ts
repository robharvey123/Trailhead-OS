import { isCounted } from '@/lib/quotes/selection'
import { supabaseService } from '@/lib/supabase/service'
import type { PublicQuote } from '@/lib/types'
import { getContractSettings, getTemplate, hashContract, providerParty } from './data'
import { mergeTerms, renderContract } from './render'
import type { ContractParty, ContractService, ContractSettings, ContractTemplate, ContractTerms, RenderedContract } from './types'

/**
 * The agreement attached to a proposal. Rendered live from the template, the
 * quote and what the client types, and frozen only when the client signs, so
 * Rob can keep editing a sent quote (or the template) until then. The hash
 * the client reviewed must match the hash at signing, or the signature is
 * refused and they are asked to review again.
 */

if (typeof window !== 'undefined') {
  throw new Error('lib/contracts/proposal.ts is server-only')
}

export interface ProposalContractSetup {
  template: ContractTemplate
  terms: ContractTerms
  settings: ContractSettings
  provider: ContractParty
  /** Prefill for the client's details, from the account and contact. */
  prefill: { legal_name: string; company_number: string; address: string; email: string }
  engagementId: string | null
  /** When the proposal was published: Rob's pre-authorised signature counts from then. */
  publishedAt: string | null
  accountId: string | null
  contactId: string | null
}

type QuoteContractRow = {
  contract_template_id: string | null
  contract_terms: Partial<ContractTerms> | null
  published_at: string | null
  engagement_id: string | null
  account_id: string | null
  contact_id: string | null
  accounts: Record<string, unknown> | Record<string, unknown>[] | null
  contacts: Record<string, unknown> | Record<string, unknown>[] | null
}

function one(value: Record<string, unknown> | Record<string, unknown>[] | null): Record<string, unknown> | null {
  return Array.isArray(value) ? (value[0] ?? null) : value
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Null when the quote has no agreement attached (or the template was removed). */
export async function loadProposalContractSetup(quoteId: string): Promise<ProposalContractSetup | null> {
  const { data, error } = await supabaseService
    .from('quotes')
    .select(
      'contract_template_id, contract_terms, published_at, engagement_id, account_id, contact_id, accounts(name, company_number, address_line1, address_line2, city, postcode, country, hq_address, billing_email), contacts(name, email, company)'
    )
    .eq('id', quoteId)
    .maybeSingle()
  if (error) {
    // Before the contracts SQL is run the columns do not exist: no agreement.
    if (!/contract_/.test(error.message)) console.error('[contracts] quote setup lookup failed', error.message)
    return null
  }
  const row = data as unknown as QuoteContractRow | null
  if (!row?.contract_template_id) return null

  const template = await getTemplate(row.contract_template_id).catch(() => null)
  if (!template || !template.active) return null
  const settings = await getContractSettings()
  const provider = await providerParty(settings)

  const account = one(row.accounts)
  const contact = one(row.contacts)
  const address =
    [str(account?.address_line1), str(account?.address_line2), str(account?.city), str(account?.postcode), str(account?.country)].filter(Boolean).join(', ') ||
    str(account?.hq_address)

  return {
    template,
    terms: mergeTerms(template.defaults, row.contract_terms),
    settings,
    provider,
    prefill: {
      legal_name: str(account?.name) || str(contact?.company),
      company_number: str(account?.company_number),
      address,
      email: str(contact?.email) || str(account?.billing_email),
    },
    engagementId: row.engagement_id,
    publishedAt: row.published_at,
    accountId: row.account_id,
    contactId: row.contact_id,
  }
}

export function proposalServices(quote: PublicQuote, selectedIds: readonly string[]): ContractService[] {
  const selected = new Set(selectedIds)
  return quote.items
    .filter((item) => isCounted(item, selected))
    .map((item) => ({ title: item.title, detail: item.detail, qty: item.qty, unit_price: item.unit_price, monthly: item.monthly }))
}

export interface ClientDetails {
  legal_name: string
  company_number: string | null
  address: string | null
  email: string
  signatory_name: string
  signatory_role: string | null
}

export function renderProposalContract(
  setup: ProposalContractSetup,
  quote: PublicQuote,
  selectedIds: readonly string[],
  client: ClientDetails
): { rendered: RenderedContract; hash: string } {
  const rendered = renderContract({
    template: setup.template,
    provider: setup.provider,
    client: {
      legal_name: client.legal_name,
      company_number: client.company_number || null,
      address: client.address || null,
      email: client.email,
      signatory_name: client.signatory_name,
      signatory_role: client.signatory_role || null,
    },
    reference: quote.quote_number,
    services: proposalServices(quote, selectedIds),
    vat_rate: quote.vat_rate,
    payment_terms: quote.payment_terms,
    terms: setup.terms,
  })
  return { rendered, hash: hashContract(rendered) }
}
