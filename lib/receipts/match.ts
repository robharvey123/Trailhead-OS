// Receipt to bank line matching. Pure, so it is tested without a database.
//
// A receipt says who, when and how much. A card payment usually lands on the
// same day or a few days later, for the same amount, under a merchant name that
// shares a word or two with the supplier on the receipt. Foreign currency
// receipts match the line's bill amount (what the merchant charged) as well.

export interface ReceiptFacts {
  supplier: string | null
  /** YYYY-MM-DD */
  receipt_date: string | null
  total: number | null
  currency: string | null
}

export interface MatchCandidateLine {
  id: string
  amount: number
  currency: string
  bill_amount: number | null
  bill_currency: string | null
  merchant_name: string | null
  description: string | null
  reference: string | null
  occurred_at: string
  completed_at: string | null
  /** The line already has a receipt (from Revolut or another receipt). */
  has_receipt: boolean
}

export interface ScoredCandidate {
  id: string
  score: number
  reason: string
}

export type MatchDecision =
  | { kind: 'auto'; best: ScoredCandidate; candidates: ScoredCandidate[] }
  | { kind: 'suggested'; candidates: ScoredCandidate[] }
  | { kind: 'none'; candidates: ScoredCandidate[] }

/** Auto-attach only at or above this, and only when nothing else comes close. */
export const AUTO_MATCH_SCORE = 80
/** Clear lead the best candidate needs over the runner-up to attach without asking. */
export const AUTO_MATCH_MARGIN = 15
/** Shown as a suggestion in the review inbox at or above this. */
export const SUGGEST_SCORE = 50

/** Days before the receipt date a line can sit (pre-auths, receipts dated on delivery). */
export const WINDOW_BEFORE_DAYS = 3
/** Days after the receipt date (card settlement, weekends, statement imports). */
export const WINDOW_AFTER_DAYS = 10

const STOP_WORDS = new Set([
  'ltd', 'limited', 'plc', 'llc', 'inc', 'gmbh', 'bv', 'sa', 'srl', 'the', 'and', 'co', 'uk', 'gb', 'com', 'www', 'pay',
  'payment', 'card', 'store', 'shop', 'services', 'service', 'group', 'international', 'europe', 'emea', 'online', 'receipt',
  'invoice', 'paypal', 'sumup', 'zettle', 'sq', 'stripe',
])

export function nameTokens(value: string | null | undefined): string[] {
  return (value ?? '')
    .toLowerCase()
    .replace(/\*/g, ' ')
    .replace(/https?:\/\//g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t) && !/^\d+$/.test(t))
}

/** 0 to 1: how much the receipt supplier and the bank line's names share. */
export function nameSimilarity(supplier: string | null, line: Pick<MatchCandidateLine, 'merchant_name' | 'description' | 'reference'>): number {
  const a = nameTokens(supplier)
  if (a.length === 0) return 0
  const lineText = [line.merchant_name, line.description, line.reference].filter(Boolean).join(' ')
  const b = nameTokens(lineText)
  if (b.length === 0) return 0
  const squashedLine = lineText.toLowerCase().replace(/[^a-z0-9]/g, '')
  let hits = 0
  for (const t of a) {
    if (b.includes(t) || b.some((x) => (x.length >= 4 && t.startsWith(x)) || (t.length >= 4 && x.startsWith(t))) || (t.length >= 5 && squashedLine.includes(t))) {
      hits += 1
    }
  }
  // "Amazon Web Services EMEA" against "AWS": also try initials.
  const initials = (supplier ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !['ltd', 'limited', 'plc', 'inc', 'llc', 'the', 'uk'].includes(w))
    .map((w) => w[0])
    .join('')
  if (hits === 0 && initials.length >= 3 && b.includes(initials)) return 0.8
  return Math.min(1, hits / Math.min(a.length, 3))
}

function dayNumber(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) / 86400000)
}

function lineDate(line: Pick<MatchCandidateLine, 'occurred_at' | 'completed_at'>): string {
  // The day the card was used is the one a receipt carries.
  return line.occurred_at.slice(0, 10)
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005
}

/** Score one bank line against a receipt. Null when it cannot be the payment. */
export function scoreCandidate(receipt: ReceiptFacts, line: MatchCandidateLine): ScoredCandidate | null {
  if (receipt.total == null || !(receipt.total > 0)) return null
  const reasons: string[] = []
  const currency = (receipt.currency ?? 'GBP').toUpperCase()

  let score = 0
  let tip = false
  if (line.currency === currency && near(line.amount, receipt.total)) {
    score += 55
    reasons.push('same amount')
  } else if (line.bill_currency && line.bill_currency.toUpperCase() === currency && line.bill_amount != null && near(line.bill_amount, receipt.total)) {
    score += 55
    reasons.push(`same ${currency} amount`)
  } else if (line.currency === currency && line.amount > receipt.total && line.amount <= receipt.total * 1.2 + 0.005) {
    // A tip added on the card machine, up to 20%.
    score += 30
    tip = true
    reasons.push('amount plus a tip')
  } else {
    return null
  }

  if (receipt.receipt_date) {
    const diff = dayNumber(lineDate(line)) - dayNumber(receipt.receipt_date)
    if (diff < -WINDOW_BEFORE_DAYS || diff > WINDOW_AFTER_DAYS) return null
    const gap = Math.abs(diff)
    const datePoints = gap === 0 ? 30 : gap === 1 ? 25 : gap <= 3 ? 15 : gap <= 7 ? 6 : 2
    score += datePoints
    reasons.push(gap === 0 ? 'same day' : `${gap} day${gap === 1 ? '' : 's'} ${diff > 0 ? 'later' : 'earlier'}`)
  } else {
    reasons.push('no date on the receipt')
  }

  const sim = nameSimilarity(receipt.supplier, line)
  if (sim > 0) {
    score += Math.round(sim * 20)
    reasons.push(sim >= 0.99 ? 'merchant name matches' : 'merchant name is close')
  }

  if (line.has_receipt) {
    score -= 15
    reasons.push('line already has a receipt')
  }

  // A tipped amount is never certain enough to attach without asking.
  if (tip) score = Math.min(score, AUTO_MATCH_SCORE - 5)

  return { id: line.id, score: Math.max(0, Math.min(100, score)), reason: reasons.join(', ') }
}

/** Rank every line and decide: attach, suggest, or leave for review. */
export function decideMatch(receipt: ReceiptFacts, lines: MatchCandidateLine[]): MatchDecision {
  const candidates = lines
    .map((l) => scoreCandidate(receipt, l))
    .filter((c): c is ScoredCandidate => c != null && c.score >= 20)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)

  const [best, second] = candidates
  if (
    best &&
    best.score >= AUTO_MATCH_SCORE &&
    (!second || best.score - second.score >= AUTO_MATCH_MARGIN) &&
    // Never attach over a receipt the line already has.
    !lines.find((l) => l.id === best.id)?.has_receipt
  ) {
    return { kind: 'auto', best, candidates }
  }
  if (best && best.score >= SUGGEST_SCORE) return { kind: 'suggested', candidates }
  return { kind: 'none', candidates }
}

/** The date range of bank lines worth loading for a receipt. */
export function candidateWindow(receiptDate: string | null, today: string): { from: string; to: string } {
  const base = receiptDate ?? today
  const d = dayNumber(base)
  const iso = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
  return { from: iso(d - WINDOW_BEFORE_DAYS - (receiptDate ? 0 : 60)), to: iso(d + WINDOW_AFTER_DAYS + 1) }
}

/** VAT rate from the receipt's VAT and gross total, snapped to a UK rate when close. */
export function vatRateFromAmounts(total: number | null, vat: number | null): number | null {
  if (total == null || vat == null || !(total > 0) || vat < 0) return null
  if (vat === 0) return 0
  const net = total - vat
  if (!(net > 0)) return null
  const rate = (vat / net) * 100
  for (const r of [20, 5, 0]) if (Math.abs(rate - r) <= 0.6) return r
  return Math.round(rate * 100) / 100
}
