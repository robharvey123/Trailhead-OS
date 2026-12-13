/**
 * Contracts: service agreements generated from editable templates, pre-signed
 * by Rob and signed online by the client (on proposal acceptance, or from a
 * standalone signing link).
 *
 * Pure types, safe for client components.
 */

export type ContractKind = 'hosting' | 'seo' | 'consulting' | 'custom'

export type ContractStatus = 'draft' | 'issued' | 'signed' | 'void'

/** One numbered clause. Paragraphs are split on blank lines and become N.1, N.2... Lines starting "- " are bullets. */
export interface ContractClause {
  id: string
  heading: string
  body: string
}

/** The commercial knobs a clause can reference. Defaults live on the template, overrides on the quote or contract. */
export interface ContractTerms {
  /** YYYY-MM-DD, or null for "the date both parties have signed". */
  start_date: string | null
  /** 0 = rolling monthly with no minimum term. */
  initial_term_months: number
  notice_days: number
  /** Hosting availability target, e.g. 99.9. */
  uptime_percent: number
  /** Support response target in working hours. */
  response_hours: number
  /** Days to pay an invoice not collected by Direct Debit. */
  payment_days: number
  /** Liability cap as months of fees. */
  liability_months: number
}

export interface ContractTemplateContent {
  /** Heading on the document, e.g. "Website Hosting Agreement". */
  title: string
  /** Opening paragraph under the parties. */
  intro: string
  clauses: ContractClause[]
  /** Schedule 2 and any other schedules after the services schedule. */
  schedules: ContractClause[]
  defaults: ContractTerms
}

export interface ContractTemplate extends ContractTemplateContent {
  id: string
  slug: string
  name: string
  kind: ContractKind
  description: string | null
  active: boolean
  sort_order: number
  updated_at: string
}

export interface ContractParty {
  legal_name: string
  company_number: string | null
  address: string | null
  email: string | null
  signatory_name: string | null
  signatory_role: string | null
}

/** A line in Schedule 1. Built from the quote's selected lines or typed on a standalone contract. */
export interface ContractService {
  title: string
  detail: string | null
  qty: number
  unit_price: number
  monthly: boolean
}

export interface ContractRenderInput {
  template: ContractTemplateContent
  provider: ContractParty
  client: ContractParty
  /** Quote number or contract number. */
  reference: string
  services: ContractService[]
  vat_rate: number
  /** Free-text payment arrangements from the quote, printed in Schedule 1. */
  payment_terms: string | null
  terms: ContractTerms
}

export interface RenderedParagraph {
  /** "5.2", or null for an unnumbered paragraph (schedules). */
  number: string | null
  text: string
  bullets: string[]
}

export interface RenderedSection {
  number: string
  heading: string
  paragraphs: RenderedParagraph[]
}

export interface RenderedServiceLine {
  title: string
  detail: string | null
  qty: number
  unit_price: number
  amount: number
  monthly: boolean
}

export interface RenderedContract {
  title: string
  reference: string
  provider: ContractParty
  client: ContractParty
  intro: string
  sections: RenderedSection[]
  services: {
    lines: RenderedServiceLine[]
    one_off_subtotal: number
    one_off_vat: number
    one_off_total: number
    monthly_subtotal: number
    monthly_vat: number
    monthly_total: number
    vat_rate: number
    payment_terms: string | null
  }
  schedules: RenderedSection[]
  /** Variables the clauses referenced that had no value. Empty on a clean render. */
  missing: string[]
}

export interface ContractSignatureMark {
  /** SVG path data in a 600 x 200 box, or null when signed by typed name only. */
  svg_path: string | null
  typed_name: string
}

export interface ContractSettings {
  signatory_name: string
  signatory_title: string
  signature_svg: string | null
  signature_updated_at: string | null
  solicitor_reviewed_at: string | null
  solicitor_name: string | null
}

export interface ContractRecord {
  id: string
  contract_number: string
  status: ContractStatus
  title: string
  template_id: string | null
  template_slug: string | null
  quote_id: string | null
  retainer_id: string | null
  engagement_id: string | null
  account_id: string | null
  contact_id: string | null
  /** Standalone inputs (draft): client party, services, terms, template content. */
  inputs: Record<string, unknown>
  /** Frozen at issue (standalone) or signature (proposal). */
  rendered: RenderedContract | null
  document_hash: string | null
  public_token: string | null
  issued_at: string | null
  provider_signed_name: string | null
  provider_signed_title: string | null
  provider_signature_svg: string | null
  provider_signed_at: string | null
  client_signed_name: string | null
  client_signed_email: string | null
  client_signed_role: string | null
  client_signature_svg: string | null
  client_signed_at: string | null
  client_ip: string | null
  client_user_agent: string | null
  signed_pdf_path: string | null
  signed_pdf_sha256: string | null
  drive_file_id: string | null
  drive_web_url: string | null
  voided_at: string | null
  void_reason: string | null
  created_at: string
  updated_at: string
}

export type ContractEventType =
  | 'created'
  | 'issued'
  | 'viewed'
  | 'provider_signed'
  | 'client_signed'
  | 'pdf_stored'
  | 'emailed'
  | 'drive_filed'
  | 'voided'

export interface ContractEvent {
  id: string
  contract_id: string
  type: ContractEventType
  meta: Record<string, unknown>
  ip: string | null
  user_agent: string | null
  created_at: string
}
