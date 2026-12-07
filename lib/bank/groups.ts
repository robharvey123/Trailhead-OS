// Grouping for the bank feed: lines from the same merchant or with the same
// kind of reference fall into one group, so they can be coded together. Pure.

import { resolveExpenseAccount } from '@/lib/books/expense-accounts'

export interface GroupableTx {
  id: string
  direction: 'in' | 'out'
  amount: number
  currency: string
  description: string | null
  reference: string | null
  merchant_name: string | null
  occurred_at: string
  completed_at?: string | null
  suggested_category?: string | null
  suggested_account_code?: string | null
}

export interface TxGroup<T extends GroupableTx = GroupableTx> {
  /** Unique on the page: direction, currency and key. */
  id: string
  /** What a rule stores to recognise future lines. */
  key: string
  direction: 'in' | 'out'
  currency: string
  label: string
  count: number
  total: number
  from: string
  to: string
  /** Most common suggested expense account code among the lines. */
  suggested: string | null
  lines: T[]
}

// Merchants that appear under several card descriptors.
const ALIASES: Array<[RegExp, string]> = [
  [/\bub(e)?r\b|uber\./, 'uber'],
  [/anthropic|claude\.ai/, 'anthropic'],
  [/google.{0,3}workspace/, 'google workspace'],
  [/google.{0,3}ads/, 'google ads'],
  [/microsoft/, 'microsoft'],
  [/openai/, 'openai'],
  [/\btfl\b/, 'tfl'],
  [/just eat/, 'just eat'],
]

const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g

function displayText(tx: GroupableTx): string {
  return (tx.merchant_name ?? tx.description ?? tx.reference ?? '').trim()
}

/**
 * A stable key for "the same kind of line". Order numbers, store numbers,
 * dates and amounts are dropped, so "TESCO PFS 2176" and "TESCO PFS 3391" share
 * a key, as do monthly fees that only differ by month.
 */
export function groupKey(tx: GroupableTx): string {
  const raw = displayText(tx).toLowerCase()
  if (!raw) return tx.direction === 'in' ? 'money in' : 'money out'
  for (const [pattern, name] of ALIASES) if (pattern.test(raw)) return name
  const key = raw
    .replace(/[£$€]\s?[\d.,]+/g, ' ')
    .replace(MONTHS, ' ')
    .replace(/[^a-z0-9&\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !/\d/.test(word))
    .join(' ')
    .trim()
  return key || raw.replace(/\s+/g, ' ')
}

function mostCommon<V>(values: V[]): V | null {
  const counts = new Map<V, number>()
  let best: V | null = null
  let bestCount = 0
  for (const v of values) {
    const n = (counts.get(v) ?? 0) + 1
    counts.set(v, n)
    if (n > bestCount) {
      best = v
      bestCount = n
    }
  }
  return best
}

/** Groups sorted by size, biggest first, then by total. */
export function groupTransactions<T extends GroupableTx>(txs: T[]): TxGroup<T>[] {
  const map = new Map<string, T[]>()
  for (const tx of txs) {
    const id = `${tx.direction}|${tx.currency}|${groupKey(tx)}`
    const list = map.get(id)
    if (list) list.push(tx)
    else map.set(id, [tx])
  }
  const groups: TxGroup<T>[] = []
  for (const [id, lines] of map) {
    const dates = lines.map((l) => (l.completed_at ?? l.occurred_at).slice(0, 10)).sort()
    const first = lines[0]
    groups.push({
      id,
      key: groupKey(first),
      direction: first.direction,
      currency: first.currency,
      label: mostCommon(lines.map(displayText).filter(Boolean)) ?? (first.direction === 'in' ? 'Money in' : 'Money out'),
      count: lines.length,
      total: Math.round(lines.reduce((sum, l) => sum + Number(l.amount), 0) * 100) / 100,
      from: dates[0],
      to: dates[dates.length - 1],
      suggested: mostCommon(
        lines.map((l) => l.suggested_account_code ?? resolveExpenseAccount(l.suggested_category)).filter((c): c is string => c != null)
      ),
      lines,
    })
  }
  return groups.sort((a, b) => b.count - a.count || b.total - a.total || a.label.localeCompare(b.label))
}
