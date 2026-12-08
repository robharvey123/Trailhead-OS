export type ReceiptStatus = 'processing' | 'unmatched' | 'suggested' | 'matched' | 'dismissed' | 'failed'

export interface Receipt {
  id: string
  source: 'upload' | 'email'
  file_path: string
  file_name: string | null
  mime_type: string | null
  size_bytes: number | null
  email_from: string | null
  email_subject: string | null
  email_received_at: string | null
  status: ReceiptStatus
  supplier: string | null
  /** YYYY-MM-DD */
  receipt_date: string | null
  total: number | null
  currency: string | null
  vat_amount: number | null
  vat_rate_percent: number | null
  /** Books expense account Claude picked, or a person changed it to. */
  account_code: string | null
  description: string | null
  extraction_confidence: 'high' | 'medium' | 'low' | null
  extraction_error: string | null
  extracted_at: string | null
  bank_transaction_id: string | null
  expense_id: string | null
  match_score: number | null
  match_reason: string | null
  matched_by: 'auto' | 'manual' | null
  matched_at: string | null
  suggested_transaction_ids: string[]
  rejected_transaction_ids: string[]
  created_at: string
}

/** A bank line offered against a receipt in the review inbox. */
export interface ReceiptCandidateView {
  id: string
  score: number
  reason: string
  date: string
  label: string
  amount: number
  currency: string
  has_receipt: boolean
}
