// The books: profit and loss, the VAT return boxes and the VAT registration
// threshold. Pure functions over normalised sales and purchases, all in GBP.
//
// Sales are counted on the invoice date (accrual), net of VAT. Purchases are
// expenses, recorded gross, with the VAT inside them held apart when known.

import { roundMoney } from '@/lib/types'

export const VAT_CODES = ['standard', 'reduced', 'zero', 'exempt', 'outside_scope', 'reverse_charge'] as const
export type VatCode = (typeof VAT_CODES)[number]

export const VAT_CODE_LABELS: Record<VatCode, string> = {
  standard: 'Standard rate (20%)',
  reduced: 'Reduced rate (5%)',
  zero: 'Zero rated',
  exempt: 'Exempt',
  outside_scope: 'Outside the scope of UK VAT',
  reverse_charge: 'Reverse charge',
}

export const VAT_CODE_RATES: Record<VatCode, number> = {
  standard: 20,
  reduced: 5,
  zero: 0,
  exempt: 0,
  outside_scope: 0,
  // The buyer accounts for VAT at the standard rate on a reverse charge purchase.
  reverse_charge: 20,
}

/** Taxable turnover that triggers registration, and the level to cancel below.
 * Checked against gov.uk/how-vat-works/vat-thresholds on 4 December 2026. */
export const VAT_REGISTRATION_THRESHOLD = 90000
export const VAT_DEREGISTRATION_THRESHOLD = 88000

export function isVatCode(value: unknown): value is VatCode {
  return typeof value === 'string' && (VAT_CODES as readonly string[]).includes(value)
}

const UK_NAMES = new Set(['uk', 'u.k.', 'gb', 'united kingdom', 'great britain', 'england', 'scotland', 'wales', 'northern ireland'])

/** A blank country is treated as the UK, the cautious reading for the threshold. */
export function isUkCountry(country: string | null | undefined): boolean {
  const c = (country ?? '').trim().toLowerCase()
  return c === '' || UK_NAMES.has(c)
}

/** The VAT treatment of a sale when the invoice does not carry one. Services
 * billed to a customer abroad are taken as outside the scope of UK VAT. */
export function inferSaleVatCode(vatRate: number, country: string | null | undefined): VatCode {
  if (vatRate > 0) return vatRate <= 5 ? 'reduced' : 'standard'
  return isUkCountry(country) ? 'zero' : 'outside_scope'
}

export function vatCodeFromRate(percent: number | null | undefined): VatCode | null {
  if (percent == null || !Number.isFinite(percent)) return null
  if (percent >= 19) return 'standard'
  if (percent > 0) return 'reduced'
  return 'zero'
}

/** VAT inside a gross amount at the code's rate. Nil for a reverse charge
 * purchase, where the supplier charged none. */
export function vatFromGross(gross: number, code: VatCode | null): number {
  if (!code || code === 'reverse_charge') return 0
  const rate = VAT_CODE_RATES[code]
  return rate > 0 ? roundMoney((gross * rate) / (100 + rate)) : 0
}

export interface SaleLine {
  /** YYYY-MM-DD */
  date: string
  netGbp: number
  vatGbp: number
  code: VatCode
  group: string
}

export interface PurchaseLine {
  date: string
  grossGbp: number
  vatGbp: number
  code: VatCode | null
  category: string
}

const inRange = (date: string, from: string, to: string) => date >= from && date <= to

// ── Profit and loss ──────────────────────────────────────

export interface ProfitAndLoss {
  income: Array<{ label: string; amount: number }>
  costs: Array<{ label: string; amount: number }>
  totalIncome: number
  totalCosts: number
  profit: number
  months: Array<{ month: string; income: number; costs: number; profit: number }>
}

function tally(map: Map<string, number>, key: string, amount: number) {
  map.set(key, roundMoney((map.get(key) ?? 0) + amount))
}

const sorted = (map: Map<string, number>) =>
  [...map.entries()].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount)

/** Costs are net of VAT only once VAT is being reclaimed. */
export function profitAndLoss(
  sales: SaleLine[],
  purchases: PurchaseLine[],
  from: string,
  to: string,
  opts: { vatRegistered?: boolean } = {}
): ProfitAndLoss {
  const income = new Map<string, number>()
  const costs = new Map<string, number>()
  const months = new Map<string, { income: number; costs: number }>()
  const month = (date: string) => {
    const key = date.slice(0, 7)
    let m = months.get(key)
    if (!m) months.set(key, (m = { income: 0, costs: 0 }))
    return m
  }
  for (const s of sales) {
    if (!inRange(s.date, from, to)) continue
    tally(income, s.group, s.netGbp)
    month(s.date).income += s.netGbp
  }
  for (const p of purchases) {
    if (!inRange(p.date, from, to)) continue
    const cost = opts.vatRegistered ? p.grossGbp - p.vatGbp : p.grossGbp
    tally(costs, p.category, cost)
    month(p.date).costs += cost
  }
  const totalIncome = roundMoney([...income.values()].reduce((a, b) => a + b, 0))
  const totalCosts = roundMoney([...costs.values()].reduce((a, b) => a + b, 0))
  return {
    income: sorted(income),
    costs: sorted(costs),
    totalIncome,
    totalCosts,
    profit: roundMoney(totalIncome - totalCosts),
    months: [...months.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, v]) => ({
        month: m,
        income: roundMoney(v.income),
        costs: roundMoney(v.costs),
        profit: roundMoney(v.income - v.costs),
      })),
  }
}

// ── VAT return ───────────────────────────────────────────

export interface VatReturn {
  /** 1: VAT due on sales, plus VAT due on reverse charge purchases. */
  box1: number
  /** 2: VAT due on acquisitions from the EU. Northern Ireland goods only. */
  box2: number
  box3: number
  /** 4: VAT reclaimed on purchases. */
  box4: number
  /** 5: net VAT. Positive is payable to HMRC, negative is a repayment. */
  box5: number
  /** 6: total sales excluding VAT. */
  box6: number
  /** 7: total purchases excluding VAT. */
  box7: number
  box8: number
  box9: number
  uncodedPurchases: number
  byCode: Array<{ code: VatCode; salesNet: number; salesVat: number; purchasesNet: number; purchasesVat: number }>
}

export function vatReturn(sales: SaleLine[], purchases: PurchaseLine[], from: string, to: string): VatReturn {
  const by = new Map<VatCode, { salesNet: number; salesVat: number; purchasesNet: number; purchasesVat: number }>()
  const slot = (code: VatCode) => {
    let s = by.get(code)
    if (!s) by.set(code, (s = { salesNet: 0, salesVat: 0, purchasesNet: 0, purchasesVat: 0 }))
    return s
  }
  let box1 = 0
  let box4 = 0
  let box6 = 0
  let box7 = 0
  let uncoded = 0
  for (const s of sales) {
    if (!inRange(s.date, from, to)) continue
    const b = slot(s.code)
    b.salesNet += s.netGbp
    b.salesVat += s.vatGbp
    box1 += s.vatGbp
    box6 += s.netGbp
  }
  for (const p of purchases) {
    if (!inRange(p.date, from, to)) continue
    if (!p.code) {
      // No VAT recorded: nothing to reclaim, but the purchase still counts.
      uncoded += 1
      box7 += p.grossGbp
      continue
    }
    const b = slot(p.code)
    if (p.code === 'reverse_charge') {
      // The supplier charged no VAT. We owe it and reclaim it in the same return.
      const notional = roundMoney((p.grossGbp * VAT_CODE_RATES.reverse_charge) / 100)
      b.purchasesNet += p.grossGbp
      b.purchasesVat += notional
      box1 += notional
      box4 += notional
      box6 += p.grossGbp
      box7 += p.grossGbp
      continue
    }
    const net = p.grossGbp - p.vatGbp
    b.purchasesNet += net
    b.purchasesVat += p.vatGbp
    if (p.code === 'outside_scope') continue
    box4 += p.vatGbp
    box7 += net
  }
  box1 = roundMoney(box1)
  box4 = roundMoney(box4)
  return {
    box1,
    box2: 0,
    box3: box1,
    box4,
    box5: roundMoney(box1 - box4),
    // HMRC wants boxes 6 to 9 in whole pounds.
    box6: Math.round(box6),
    box7: Math.round(box7),
    box8: 0,
    box9: 0,
    uncodedPurchases: uncoded,
    byCode: VAT_CODES.filter((c) => by.has(c)).map((code) => {
      const v = by.get(code)!
      return {
        code,
        salesNet: roundMoney(v.salesNet),
        salesVat: roundMoney(v.salesVat),
        purchasesNet: roundMoney(v.purchasesNet),
        purchasesVat: roundMoney(v.purchasesVat),
      }
    }),
  }
}

// ── VAT registration threshold ───────────────────────────

/** Zero rated sales count as taxable turnover. Exempt and outside scope do not. */
const TAXABLE: ReadonlySet<VatCode> = new Set<VatCode>(['standard', 'reduced', 'zero'])

export interface ThresholdTracker {
  threshold: number
  /** Taxable turnover in the 12 months to the end of the current month. */
  rolling: number
  percent: number
  headroom: number
  /** Sales left out because they are exempt or outside the scope of UK VAT. */
  excluded: number
  level: 'clear' | 'watch' | 'close' | 'over'
  months: Array<{ month: string; taxable: number; rolling: number }>
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The 12 month keys (YYYY-MM) ending with the month of `today`. */
export function lastTwelveMonths(today: string): string[] {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  const out: string[] = []
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1))
    out.push(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`)
  }
  return out
}

export function thresholdTracker(sales: SaleLine[], today: string): ThresholdTracker {
  const taxableByMonth = new Map<string, number>()
  for (const s of sales) {
    if (!TAXABLE.has(s.code)) continue
    const key = s.date.slice(0, 7)
    taxableByMonth.set(key, (taxableByMonth.get(key) ?? 0) + s.netGbp)
  }
  const keys = lastTwelveMonths(today)
  const rollingTo = (monthKey: string) =>
    lastTwelveMonths(`${monthKey}-01`).reduce((sum, k) => sum + (taxableByMonth.get(k) ?? 0), 0)
  const months = keys.map((month) => ({
    month,
    taxable: roundMoney(taxableByMonth.get(month) ?? 0),
    rolling: roundMoney(rollingTo(month)),
  }))
  const rolling = months[months.length - 1].rolling
  const window = new Set(keys)
  const excluded = roundMoney(
    sales.filter((s) => !TAXABLE.has(s.code) && window.has(s.date.slice(0, 7))).reduce((sum, s) => sum + s.netGbp, 0)
  )
  const percent = Math.round((rolling / VAT_REGISTRATION_THRESHOLD) * 100)
  return {
    threshold: VAT_REGISTRATION_THRESHOLD,
    rolling,
    percent,
    headroom: roundMoney(Math.max(VAT_REGISTRATION_THRESHOLD - rolling, 0)),
    excluded,
    level: rolling > VAT_REGISTRATION_THRESHOLD ? 'over' : percent >= 90 ? 'close' : percent >= 75 ? 'watch' : 'clear',
    months,
  }
}

// ── Periods ──────────────────────────────────────────────

export interface Quarter {
  key: string
  label: string
  from: string
  to: string
  prev: string
  next: string | null
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** Calendar quarters, the most common VAT stagger. `key` is like 2026-Q4. */
export function quarterRange(key: string | undefined, today: string): Quarter {
  const nowYear = Number(today.slice(0, 4))
  const nowQ = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1
  const m = /^(\d{4})-Q([1-4])$/.exec(key ?? '')
  let year = m ? Number(m[1]) : nowYear
  let q = m ? Number(m[2]) : nowQ
  if (year > nowYear || (year === nowYear && q > nowQ)) {
    year = nowYear
    q = nowQ
  }
  const startMonth = (q - 1) * 3 + 1
  const endMonth = startMonth + 2
  const step = (dy: number, dq: number) => `${year + dy}-Q${dq}`
  const isCurrent = year === nowYear && q === nowQ
  return {
    key: `${year}-Q${q}`,
    label: `Q${q} ${year}`,
    from: `${year}-${pad(startMonth)}-01`,
    to: `${year}-${pad(endMonth)}-${pad(lastDay(year, endMonth))}`,
    prev: q === 1 ? step(-1, 4) : step(0, q - 1),
    next: isCurrent ? null : q === 4 ? step(1, 1) : step(0, q + 1),
  }
}

export interface Period {
  key: string
  label: string
  from: string
  to: string
}

export const PERIOD_KEYS = ['12m', 'month', 'quarter', 'year', 'all'] as const

export function periodRange(key: string | undefined, today: string): Period {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  switch (key) {
    case 'month':
      return { key, label: 'This month', from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(lastDay(year, month))}` }
    case 'quarter': {
      const q = quarterRange(undefined, today)
      return { key, label: 'This quarter', from: q.from, to: q.to }
    }
    case 'year':
      return { key, label: 'This year', from: `${year}-01-01`, to: `${year}-12-31` }
    case 'all':
      return { key, label: 'All time', from: '2000-01-01', to: `${year}-12-31` }
    default: {
      const keys = lastTwelveMonths(today)
      return { key: '12m', label: 'Last 12 months', from: `${keys[0]}-01`, to: `${year}-${pad(month)}-${pad(lastDay(year, month))}` }
    }
  }
}
