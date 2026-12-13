import { z } from 'zod'
import { TermsBody } from './terms-body'
import { mergeTerms, renderContract } from './render'
import type { ContractParty, ContractService, ContractTemplateContent, ContractTerms, RenderedContract } from './types'

/**
 * Standalone agreements: made in the OS rather than from a proposal, for a
 * retainer, a consulting engagement or any client. Inputs are kept on the
 * draft row and rendered against the live template until issued, when the
 * text is frozen and a signing link is made.
 */

export const ServiceBody = z.object({
  title: z.string().trim().min(1, 'Every service needs a name').max(200),
  detail: z.string().trim().max(1000).nullable().optional(),
  qty: z.number().min(0).max(100000),
  unit_price: z.number().min(0).max(10_000_000),
  monthly: z.boolean(),
})

export const StandaloneInputsBody = z.object({
  template_id: z.string().uuid(),
  account_id: z.string().uuid().nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  engagement_id: z.string().uuid().nullable().optional(),
  retainer_id: z.string().uuid().nullable().optional(),
  client: z.object({
    legal_name: z.string().trim().min(2, 'Enter the client legal name').max(200),
    company_number: z.string().trim().max(40).nullable().optional(),
    address: z.string().trim().max(400).nullable().optional(),
    email: z.string().trim().toLowerCase().email('Enter the signer email').max(200),
    signatory_name: z.string().trim().min(2, 'Enter who signs for the client').max(120),
    signatory_role: z.string().trim().max(120).nullable().optional(),
  }),
  services: z.array(ServiceBody).min(1, 'Add at least one service').max(50),
  vat_rate: z.number().min(0).max(100),
  payment_terms: z.string().trim().max(1000).nullable().optional(),
  terms: TermsBody.default({}),
})

export type StandaloneInputs = z.infer<typeof StandaloneInputsBody>

export interface StoredStandaloneInputs {
  client: ContractParty
  services: ContractService[]
  vat_rate: number
  payment_terms: string | null
  terms: Partial<ContractTerms>
}

export function toStoredInputs(body: StandaloneInputs): StoredStandaloneInputs {
  return {
    client: {
      legal_name: body.client.legal_name,
      company_number: body.client.company_number || null,
      address: body.client.address || null,
      email: body.client.email,
      signatory_name: body.client.signatory_name,
      signatory_role: body.client.signatory_role || null,
    },
    services: body.services.map((s) => ({ title: s.title, detail: s.detail || null, qty: s.qty, unit_price: s.unit_price, monthly: s.monthly })),
    vat_rate: body.vat_rate,
    payment_terms: body.payment_terms || null,
    terms: body.terms,
  }
}

/** Read stored inputs defensively: a draft written by an older build still renders. */
export function readStoredInputs(raw: Record<string, unknown>): StoredStandaloneInputs {
  const client = (raw.client ?? {}) as Partial<ContractParty>
  const services = Array.isArray(raw.services) ? (raw.services as ContractService[]) : []
  return {
    client: {
      legal_name: String(client.legal_name ?? ''),
      company_number: client.company_number ?? null,
      address: client.address ?? null,
      email: client.email ?? null,
      signatory_name: client.signatory_name ?? null,
      signatory_role: client.signatory_role ?? null,
    },
    services,
    vat_rate: Number(raw.vat_rate) || 0,
    payment_terms: typeof raw.payment_terms === 'string' ? raw.payment_terms : null,
    terms: (raw.terms as Partial<ContractTerms>) ?? {},
  }
}

export function renderStandalone(
  template: ContractTemplateContent,
  provider: ContractParty,
  inputs: StoredStandaloneInputs,
  reference: string
): RenderedContract {
  return renderContract({
    template,
    provider,
    client: inputs.client,
    reference,
    services: inputs.services,
    vat_rate: inputs.vat_rate,
    payment_terms: inputs.payment_terms,
    terms: mergeTerms(template.defaults, inputs.terms),
  })
}
