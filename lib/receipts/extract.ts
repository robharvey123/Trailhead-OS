// Reads a receipt with Claude: supplier, date, total, currency, VAT and the
// Books account it belongs to. Server only.

import { anthropic, ANTHROPIC_MODELS } from '@/lib/anthropic/client'

export interface ReceiptExtraction {
  supplier: string | null
  receipt_date: string | null
  total: number | null
  currency: string | null
  vat_amount: number | null
  vat_rate_percent: number | null
  account_code: string | null
  description: string | null
  confidence: 'high' | 'medium' | 'low'
  is_receipt: boolean
}

/** Files Claude can read directly. Anything else (HEIC, Word) is stored but not read. */
export const READABLE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_PDF_BYTES = 20 * 1024 * 1024

export function canRead(mime: string, size: number): { ok: true } | { ok: false; reason: string } {
  if ((READABLE_IMAGE_TYPES as readonly string[]).includes(mime)) {
    return size <= MAX_IMAGE_BYTES ? { ok: true } : { ok: false, reason: 'The photo is over 5 MB. Upload it from the receipts page, which shrinks it first.' }
  }
  if (mime === 'application/pdf') {
    return size <= MAX_PDF_BYTES ? { ok: true } : { ok: false, reason: 'The PDF is over 20 MB.' }
  }
  if (mime === 'text/html' || mime === 'text/plain') return { ok: true }
  if (mime === 'image/heic' || mime === 'image/heif') {
    return { ok: false, reason: 'HEIC photos cannot be read. Upload it from the receipts page, which converts it.' }
  }
  return { ok: false, reason: `A ${mime} file cannot be read. Send a PDF or a photo.` }
}

/** Pull the JSON object out of a reply, with or without code fences. */
export function jsonBlock(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('No JSON in the reply')
  return candidate.slice(start, end + 1)
}

function num(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v * 100) / 100
  if (typeof v === 'string') {
    const n = Number(v.replace(/[£$€,\s]/g, ''))
    return Number.isFinite(n) && v.trim() !== '' ? Math.round(n * 100) / 100 : null
  }
  return null
}

function str(v: unknown, max = 200): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t ? t.slice(0, max) : null
}

/** Check and tidy what the model returned. Unknown account codes are dropped. */
export function normaliseExtraction(raw: unknown, accountCodes: string[]): ReceiptExtraction {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const date = str(o.receipt_date ?? o.date, 10)
  const validDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : null
  const currency = str(o.currency, 3)?.toUpperCase() ?? null
  const code = str(o.account_code, 4)
  const total = num(o.total)
  let vat = num(o.vat_amount)
  if (vat != null && total != null && vat >= total) vat = null
  const rate = num(o.vat_rate_percent)
  const confidence = o.confidence === 'high' || o.confidence === 'medium' || o.confidence === 'low' ? o.confidence : 'low'
  return {
    supplier: str(o.supplier, 120),
    receipt_date: validDate,
    total: total != null && total > 0 ? total : null,
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    vat_amount: vat != null && vat >= 0 ? vat : null,
    vat_rate_percent: rate != null && rate >= 0 && rate <= 30 ? rate : null,
    account_code: code && accountCodes.includes(code) ? code : null,
    description: str(o.description, 160),
    confidence,
    is_receipt: o.is_receipt !== false,
  }
}

function systemPrompt(accounts: Array<{ code: string; name: string }>): string {
  return `You read receipts and invoices for a small UK limited company's bookkeeping.

Return ONE JSON object and nothing else:
{
  "is_receipt": true,                // false if this is not a receipt, invoice or order confirmation
  "supplier": "string",              // the business that was paid, as a person would name it (e.g. "Amazon", "Shell", "Premier Inn")
  "receipt_date": "YYYY-MM-DD",      // the date of purchase or payment, not a due date
  "total": 0.00,                     // the gross amount paid, including VAT and any tip, as a number
  "currency": "GBP",                 // ISO code
  "vat_amount": 0.00,                // VAT shown on the receipt, null if none is shown
  "vat_rate_percent": 20,            // the VAT rate shown, null if none is shown
  "account_code": "6000",            // the best account from the list below
  "description": "string",           // a few words on what was bought (e.g. "Train ticket London to Leeds")
  "confidence": "high"               // high, medium or low: how sure you are of supplier, date and total
}

Rules:
- Use null for anything you cannot read. Never guess a total.
- Dates on UK receipts are day first: 03/04/2026 is 3 April 2026.
- If several amounts appear, total is the amount actually charged (after discounts, including tip).
- If the document is a forwarded email, read the receipt inside it, not the forwarding message.

Accounts (code name):
${accounts.map((a) => `${a.code} ${a.name}`).join('\n')}`
}

type Content =
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } }
  | { type: 'text'; text: string }

/** Read one receipt file. Throws when the model call fails or the reply cannot be read. */
export async function extractReceipt(
  file: { bytes: Uint8Array; mime: string },
  accounts: Array<{ code: string; name: string }>,
  context?: { emailSubject?: string | null; emailFrom?: string | null }
): Promise<{ extraction: ReceiptExtraction; raw: unknown }> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set')
  const data = Buffer.from(file.bytes).toString('base64')
  const content: Content[] = []
  if (file.mime === 'application/pdf') {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } })
  } else if (file.mime === 'text/html' || file.mime === 'text/plain') {
    const text = Buffer.from(file.bytes).toString('utf8').slice(0, 60_000)
    content.push({ type: 'text', text: `Receipt email body:\n\n${text}` })
  } else {
    content.push({ type: 'image', source: { type: 'base64', media_type: file.mime as 'image/jpeg', data } })
  }
  const hints = [context?.emailFrom ? `Sent from: ${context.emailFrom}` : null, context?.emailSubject ? `Subject: ${context.emailSubject}` : null]
    .filter(Boolean)
    .join('\n')
  content.push({ type: 'text', text: `${hints ? `${hints}\n\n` : ''}Read this receipt. Reply with the JSON object only.` })

  let lastErr: unknown
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await anthropic.messages.create({
      model: ANTHROPIC_MODELS.SONNET,
      // Headroom for thinking, which is on by default for this model family.
      max_tokens: 8000,
      system: systemPrompt(accounts),
      messages: [{ role: 'user', content }],
    })
    const text = res.content
      .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
    try {
      const raw = JSON.parse(jsonBlock(text)) as unknown
      return { extraction: normaliseExtraction(raw, accounts.map((a) => a.code)), raw }
    } catch (err) {
      lastErr = err
    }
  }
  throw new Error(`Could not read the receipt: ${lastErr instanceof Error ? lastErr.message : 'unknown error'}`)
}
