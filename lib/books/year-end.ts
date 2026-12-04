// Year end: fixed asset depreciation, accruals and prepayments, and the
// corporation tax computation. Pure: records in, postings and figures out.
//
// Fixed asset register. The purchase itself reaches the asset account the
// usual way (a bank line, bill or expense coded to it). The register adds:
//   Depreciation, each month end   Dr 7100 Depreciation   Cr the depreciation account
//   Disposal                       Dr depreciation account (all of it), Dr 7100 (what is left)
//                                  Cr the asset account (the cost)
// Proceeds from a sale are explained in the bank feed to 7100.
//
// Period adjustments post on their date and, unless told not to, reverse the
// next day:
//   Accrual          Dr the cost account     Cr 2300 Accruals
//   Prepayment       Dr 1150 Prepayments     Cr the cost account
//   Deferred income  Dr the income account   Cr 2310 Deferred income
//   Accrued income   Dr 1170 Accrued income  Cr the income account

import { roundMoney } from '@/lib/types'
import { financialYear, ledgerProfitAndLoss, trialBalance, type Ledger, type LedgerAccount, type YearEnd } from './ledger'

export const YE_CODES = {
  depreciation: '7100',
  prepayments: '1150',
  accruedIncome: '1170',
  accruals: '2300',
  deferredIncome: '2310',
  corporationTaxLiability: '2220',
  corporationTax: '8000',
  entertaining: '6910',
  motorVehicles: '0050',
} as const

/** Each asset account and the account its depreciation builds up in. */
export const ASSET_CLASSES = [
  { assetCode: '0020', depreciationCode: '0021', label: 'Furniture and fittings', lifeMonths: 60 },
  { assetCode: '0030', depreciationCode: '0031', label: 'Computer equipment', lifeMonths: 36 },
  { assetCode: '0040', depreciationCode: '0041', label: 'Office equipment', lifeMonths: 60 },
  { assetCode: '0050', depreciationCode: '0051', label: 'Motor vehicles', lifeMonths: 48 },
] as const

// ── Dates ────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0')

export function monthEnd(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${year}-${pad(month)}-${pad(last)}`
}

export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

// ── Fixed assets ─────────────────────────────────────────

export interface FixedAsset {
  id: string
  name: string
  purchaseDate: string
  cost: number
  residual: number
  assetCode: string
  depreciationCode: string
  method: 'straight_line' | 'reducing_balance'
  lifeMonths: number | null
  ratePercent: number | null
  disposedOn: string | null
}

export interface YearEndPosting {
  date: string
  code: string
  /** Positive is a debit. */
  amount: number
  description: string
  id: string
}

const MAX_MONTHS = 600

/**
 * Month end depreciation charges, from the month of purchase. Straight line
 * spreads cost less residual evenly over the life; reducing balance charges
 * a twelfth of the annual rate on what is left each month. Stops at disposal.
 */
export function depreciationCharges(asset: FixedAsset): Array<{ date: string; amount: number }> {
  const out: Array<{ date: string; amount: number }> = []
  const depreciable = roundMoney(asset.cost - asset.residual)
  if (depreciable <= 0) return out
  let year = Number(asset.purchaseDate.slice(0, 4))
  let month = Number(asset.purchaseDate.slice(5, 7))
  let charged = 0
  for (let i = 0; i < MAX_MONTHS; i++) {
    const date = monthEnd(year, month)
    if (asset.disposedOn && date >= asset.disposedOn) break
    let amount: number
    if (asset.method === 'straight_line') {
      const months = Math.max(1, asset.lifeMonths ?? 36)
      if (i >= months) break
      // The last month takes the rounding, so the total is exact.
      amount = i === months - 1 ? roundMoney(depreciable - charged) : roundMoney(depreciable / months)
    } else {
      const rate = (asset.ratePercent ?? 25) / 100
      amount = roundMoney(((asset.cost - charged) * rate) / 12)
      amount = Math.min(amount, roundMoney(depreciable - charged))
      if (amount < 0.01) break
    }
    if (amount > 0) {
      out.push({ date, amount })
      charged = roundMoney(charged + amount)
    }
    if (charged >= depreciable) break
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }
  return out
}

export function assetPostings(asset: FixedAsset): YearEndPosting[] {
  const out: YearEndPosting[] = []
  let accumulated = 0
  for (const c of depreciationCharges(asset)) {
    out.push({ date: c.date, code: YE_CODES.depreciation, amount: c.amount, description: `Depreciation, ${asset.name}`, id: asset.id })
    out.push({ date: c.date, code: asset.depreciationCode, amount: -c.amount, description: `Depreciation, ${asset.name}`, id: asset.id })
    accumulated = roundMoney(accumulated + c.amount)
  }
  if (asset.disposedOn) {
    const label = `Disposal, ${asset.name}`
    out.push({ date: asset.disposedOn, code: asset.depreciationCode, amount: accumulated, description: label, id: asset.id })
    out.push({ date: asset.disposedOn, code: YE_CODES.depreciation, amount: roundMoney(asset.cost - accumulated), description: label, id: asset.id })
    out.push({ date: asset.disposedOn, code: asset.assetCode, amount: -asset.cost, description: label, id: asset.id })
  }
  return out.filter((p) => p.amount !== 0)
}

export interface AssetValue {
  asset: FixedAsset
  depreciationToDate: number
  netBookValue: number
  chargeInPeriod: number
}

/** Accumulated depreciation and net book value at a date, and the charge in a period. */
export function assetValue(asset: FixedAsset, asAt: string, periodStart: string): AssetValue {
  const charges = depreciationCharges(asset).filter((c) => c.date <= asAt)
  const depreciationToDate = roundMoney(charges.reduce((s, c) => s + c.amount, 0))
  const chargeInPeriod = roundMoney(charges.filter((c) => c.date >= periodStart).reduce((s, c) => s + c.amount, 0))
  const disposed = asset.disposedOn != null && asset.disposedOn <= asAt
  return { asset, depreciationToDate, netBookValue: disposed ? 0 : roundMoney(asset.cost - depreciationToDate), chargeInPeriod }
}

// ── Period adjustments ───────────────────────────────────

export type AdjustmentKind = 'accrual' | 'prepayment' | 'deferred_income' | 'accrued_income'

export const ADJUSTMENT_LABELS: Record<AdjustmentKind, string> = {
  accrual: 'Accrual: a cost incurred, not yet billed',
  prepayment: 'Prepayment: paid now, for a later period',
  deferred_income: 'Deferred income: billed now, earned later',
  accrued_income: 'Accrued income: earned, not yet invoiced',
}

export interface PeriodAdjustment {
  id: string
  kind: AdjustmentKind
  date: string
  accountCode: string
  amount: number
  description: string
  reverse: boolean
}

export function adjustmentPostings(adj: PeriodAdjustment): YearEndPosting[] {
  const balanceCode: Record<AdjustmentKind, string> = {
    accrual: YE_CODES.accruals,
    prepayment: YE_CODES.prepayments,
    deferred_income: YE_CODES.deferredIncome,
    accrued_income: YE_CODES.accruedIncome,
  }
  // Positive puts a debit on the profit and loss account.
  const pnlSign = adj.kind === 'accrual' || adj.kind === 'deferred_income' ? 1 : -1
  const amount = roundMoney(adj.amount)
  const out: YearEndPosting[] = [
    { date: adj.date, code: adj.accountCode, amount: pnlSign * amount, description: adj.description, id: adj.id },
    { date: adj.date, code: balanceCode[adj.kind], amount: -pnlSign * amount, description: adj.description, id: adj.id },
  ]
  if (adj.reverse) {
    const date = nextDay(adj.date)
    const label = `${adj.description}, reversed`
    out.push({ date, code: adj.accountCode, amount: -pnlSign * amount, description: label, id: adj.id })
    out.push({ date, code: balanceCode[adj.kind], amount: pnlSign * amount, description: label, id: adj.id })
  }
  return out
}

/** Which accounts an adjustment of each kind can be made against. */
export function adjustmentAccountType(kind: AdjustmentKind): 'expense' | 'income' {
  return kind === 'accrual' || kind === 'prepayment' ? 'expense' : 'income'
}

// ── Corporation tax ──────────────────────────────────────

/**
 * Corporation tax for a period: 19% up to the lower limit, 25% from the upper
 * limit, marginal relief between. Limits are £50,000 and £250,000 for a full
 * year, cut down for a shorter period. Single company, no associates.
 */
export function corporationTaxFor(profit: number, days: number): { tax: number; rate: string } {
  if (profit <= 0) return { tax: 0, rate: 'Nil' }
  const share = Math.min(1, days / 365)
  const lower = 50000 * share
  const upper = 250000 * share
  if (profit <= lower) return { tax: roundMoney(profit * 0.19), rate: 'Small profits rate, 19%' }
  if (profit >= upper) return { tax: roundMoney(profit * 0.25), rate: 'Main rate, 25%' }
  return { tax: roundMoney(profit * 0.25 - (3 / 200) * (upper - profit)), rate: 'Main rate with marginal relief' }
}

export interface TaxComputation {
  from: string
  to: string
  days: number
  profitBeforeTax: number
  addBack: Array<{ label: string; amount: number }>
  allowances: Array<{ label: string; amount: number }>
  taxableProfit: number
  rate: string
  tax: number
  /** Corporation tax already charged in the year (account 8000). */
  booked: number
  /** What a provision journal needs to post now. */
  toBook: number
}

const MAIN_POOL_WDA = 0.18

/**
 * An estimate of the year's corporation tax. Starts from profit before tax,
 * adds back depreciation and entertaining, and takes off capital allowances:
 * the Annual Investment Allowance on plant bought in the year, and an 18%
 * writing down allowance on cars. Losses brought forward, balancing charges
 * and other adjustments are for the accountant.
 */
export function taxComputation(input: {
  ledger: Ledger
  accounts: LedgerAccount[]
  assets: FixedAsset[]
  yearEnd: YearEnd
  /** Any date in the financial year. */
  date: string
}): TaxComputation {
  const fy = financialYear(input.date, input.yearEnd)
  const pnl = ledgerProfitAndLoss(input.ledger, input.accounts, fy.start, fy.end)
  const line = (code: string) => pnl.sections.flatMap((s) => s.lines).find((l) => l.code === code)?.amount ?? 0
  const booked = line(YE_CODES.corporationTax)
  const profitBeforeTax = roundMoney(pnl.profit + booked)
  const addBack = [
    { label: 'Depreciation and losses on disposal', amount: line(YE_CODES.depreciation) },
    { label: 'Client entertaining', amount: line(YE_CODES.entertaining) },
  ].filter((a) => a.amount !== 0)
  const bought = input.assets.filter((a) => a.purchaseDate >= fy.start && a.purchaseDate <= fy.end)
  const plant = roundMoney(bought.filter((a) => a.assetCode !== YE_CODES.motorVehicles).reduce((s, a) => s + a.cost, 0))
  const cars = roundMoney(bought.filter((a) => a.assetCode === YE_CODES.motorVehicles).reduce((s, a) => s + a.cost, 0))
  const allowances = [
    { label: 'Annual Investment Allowance on equipment bought in the year', amount: plant },
    { label: 'Writing down allowance on cars bought in the year, 18%', amount: roundMoney(cars * MAIN_POOL_WDA) },
  ].filter((a) => a.amount !== 0)
  const taxableProfit = roundMoney(
    profitBeforeTax + addBack.reduce((s, a) => s + a.amount, 0) - allowances.reduce((s, a) => s + a.amount, 0)
  )
  const days = Math.round((Date.parse(`${fy.end}T00:00:00Z`) - Date.parse(`${fy.start}T00:00:00Z`)) / 86_400_000) + 1
  const { tax, rate } = corporationTaxFor(taxableProfit, days)
  return {
    from: fy.start,
    to: fy.end,
    days,
    profitBeforeTax,
    addBack,
    allowances,
    taxableProfit,
    rate,
    tax,
    booked,
    toBook: roundMoney(tax - booked),
  }
}

/** The provision journal for the difference between the estimate and what is booked. */
export function taxProvisionLines(toBook: number): Array<{ accountCode: string; debit: number; credit: number; description: string | null }> {
  const amount = roundMoney(Math.abs(toBook))
  if (amount === 0) return []
  return toBook > 0
    ? [
        { accountCode: YE_CODES.corporationTax, debit: amount, credit: 0, description: 'Corporation tax charge for the year' },
        { accountCode: YE_CODES.corporationTaxLiability, debit: 0, credit: amount, description: 'Corporation tax due' },
      ]
    : [
        { accountCode: YE_CODES.corporationTaxLiability, debit: amount, credit: 0, description: 'Corporation tax over-provided' },
        { accountCode: YE_CODES.corporationTax, debit: 0, credit: amount, description: 'Corporation tax over-provided' },
      ]
}

/** Corporation tax is due nine months and a day after the year end. */
export function taxDueDate(yearEndDate: string): string {
  const y = Number(yearEndDate.slice(0, 4))
  const m = Number(yearEndDate.slice(5, 7))
  let month = m + 9
  let year = y
  if (month > 12) {
    month -= 12
    year += 1
  }
  return nextDay(monthEnd(year, month))
}

// ── Register checks ──────────────────────────────────────

/** Cost on the register against the balance on each asset account, at a date. */
export function registerAgreement(ledger: Ledger, accounts: LedgerAccount[], assets: FixedAsset[], asAt: string, ye: YearEnd) {
  const tb = new Map(trialBalance(ledger, accounts, asAt, ye).map((b) => [b.account.code, b.balance]))
  return ASSET_CLASSES.map((c) => {
    const register = roundMoney(
      assets.filter((a) => a.assetCode === c.assetCode && a.purchaseDate <= asAt && !(a.disposedOn && a.disposedOn <= asAt)).reduce((s, a) => s + a.cost, 0)
    )
    const ledgerCost = tb.get(c.assetCode) ?? 0
    return { ...c, register, ledger: ledgerCost, difference: roundMoney(ledgerCost - register) }
  }).filter((r) => r.register !== 0 || r.ledger !== 0)
}

// ── Input ────────────────────────────────────────────────

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

export interface AssetInput {
  name: string
  purchase_date: string
  cost: number
  residual: number
  asset_code: string
  depreciation_code: string
  method: FixedAsset['method']
  life_months: number | null
  rate_percent: number | null
  notes: string | null
}

export function parseAssetInput(body: Record<string, unknown>): { ok: true; value: AssetInput } | { ok: false; error: string } {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  if (!name) return { ok: false, error: 'Name the asset' }
  if (!isDate(body.purchase_date)) return { ok: false, error: 'Enter the date it was bought' }
  const cost = roundMoney(Number(body.cost))
  if (!Number.isFinite(cost) || cost <= 0) return { ok: false, error: 'Enter what it cost' }
  const residual = body.residual === undefined || body.residual === '' ? 0 : roundMoney(Number(body.residual))
  if (!Number.isFinite(residual) || residual < 0 || residual >= cost) return { ok: false, error: 'The residual value must be less than the cost' }
  const cls = ASSET_CLASSES.find((c) => c.assetCode === body.asset_code)
  if (!cls) return { ok: false, error: 'Choose the kind of asset' }
  const method = body.method === 'reducing_balance' ? 'reducing_balance' : 'straight_line'
  let life: number | null = null
  let rate: number | null = null
  if (method === 'straight_line') {
    life = Number(body.life_months ?? cls.lifeMonths)
    if (!Number.isInteger(life) || life < 1 || life > 600) return { ok: false, error: 'Life must be 1 to 600 months' }
  } else {
    rate = Number(body.rate_percent)
    if (!Number.isFinite(rate) || rate <= 0 || rate > 100) return { ok: false, error: 'Rate must be more than 0 and up to 100%' }
  }
  return {
    ok: true,
    value: {
      name,
      purchase_date: body.purchase_date,
      cost,
      residual,
      asset_code: cls.assetCode,
      depreciation_code: cls.depreciationCode,
      method,
      life_months: life,
      rate_percent: rate,
      notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim().slice(0, 500) : null,
    },
  }
}

export function parseAdjustmentInput(
  body: Record<string, unknown>,
  accounts: Array<{ code: string; type: string; archived: boolean }>
): { ok: true; value: { kind: AdjustmentKind; date: string; account_code: string; amount: number; description: string; reverse: boolean } } | { ok: false; error: string } {
  const kind = body.kind as AdjustmentKind
  if (!(kind in ADJUSTMENT_LABELS)) return { ok: false, error: 'Choose the kind of adjustment' }
  if (!isDate(body.date)) return { ok: false, error: 'Enter the date' }
  const amount = roundMoney(Number(body.amount))
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: 'Enter the amount' }
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 300) : ''
  if (!description) return { ok: false, error: 'Say what it is for' }
  const account = accounts.find((a) => a.code === body.account_code)
  const want = adjustmentAccountType(kind)
  if (!account || account.archived) return { ok: false, error: 'Choose the account' }
  if (account.type !== want) return { ok: false, error: want === 'expense' ? 'Choose a cost account' : 'Choose an income account' }
  return { ok: true, value: { kind, date: body.date, account_code: account.code, amount, description, reverse: body.reverse !== false } }
}
