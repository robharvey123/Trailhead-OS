// Pure rules for revising an invoice after it has been sent. No IO.

import type { InvoiceStatus } from '@/lib/types'

/** Fields that change what the client sees on the invoice itself. */
export const REVISION_FIELDS = [
  'line_items',
  'vat_rate',
  'vat_code',
  'vat_note',
  'issue_date',
  'due_date',
  'po_number',
  'notes',
  'account_id',
  'contact_id',
  'bill_to_name',
  'bill_to_address',
  'bill_to_city',
  'bill_to_postcode',
  'bill_to_country',
  'bill_to_email',
  'bill_to_phone',
  'bill_to_vat_number',
  'bill_to_company_number',
  'remittance_account_id',
] as const

const REVISABLE = new Set<InvoiceStatus>(['sent', 'overdue'])

/** A sent or overdue invoice with nothing paid against it can be revised. */
export function canReviseInvoice(status: InvoiceStatus, amountPaid: number): boolean {
  return REVISABLE.has(status) && amountPaid <= 0.005
}

/** JSON with sorted keys and empty strings as null, so a jsonb round trip compares equal. */
function stable(value: unknown): string {
  if (value === undefined || value === '' || value === null) return 'null'
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(obj[k])}`).join(',')}}`
  }
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) && /^-?\d+(\.\d+)?$/.test(value)) return String(Number(value))
  return JSON.stringify(value)
}

function same(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b)
}

/** Which revision fields a patch actually changes. */
export function changedRevisionFields(existing: Record<string, unknown>, patch: Record<string, unknown>): string[] {
  return REVISION_FIELDS.filter((key) => key in patch && !same(existing[key], patch[key]))
}

/** "INV-0012" or "INV-0012 rev 2". */
export function invoiceNumberLabel(number: string, revision: number | null | undefined): string {
  return revision && revision > 1 ? `${number} rev ${revision}` : number
}
