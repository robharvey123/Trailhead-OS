import { z } from 'zod'

/** The client's details as typed on the proposal or signing page. Shared by the review and sign endpoints. */
export const ClientDetailsBody = z.object({
  legal_name: z.string().trim().min(2, 'Enter the business or legal name').max(200),
  company_number: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().min(5, 'Enter the business address').max(400),
  signer_name: z.string().trim().min(2, 'Enter your full name').max(120),
  signer_email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200),
  signer_role: z.string().trim().max(120).optional().nullable(),
})

export type ClientDetailsInput = z.infer<typeof ClientDetailsBody>

export function toClientDetails(body: ClientDetailsInput) {
  return {
    legal_name: body.legal_name,
    company_number: body.company_number || null,
    address: body.address,
    email: body.signer_email,
    signatory_name: body.signer_name,
    signatory_role: body.signer_role || null,
  }
}
