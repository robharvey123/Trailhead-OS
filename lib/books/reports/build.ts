// The ledger reports. Pure: the ledger in, a ReportTable out.
//
// Every figure is a sum of postings, so the reports tie to the trial balance
// and to each other by construction.

import { roundMoney } from '@/lib/types'
import { AGE_BUCKETS, type AgedReport } from '../bills'
import type { VatReturn } from '../books'
import { loanSummary } from '../directors'
import {
  SUBTYPE_LABELS,
  balanceSheet as ledgerBalanceSheet,
  financialYear,
  trialBalance as ledgerTrialBalance,
  type AccountType,
  type Ledger,
  type LedgerAccount,
  type Posting,
  type YearEnd,
} from '../ledger'
import { DIMENSION_LABELS, dimensionName, type Dimension, type DimensionFilter, type DimensionLookups, type TimeEntryDims } from './dimensions'
import { SOURCE_LABEL, accountHref, ledgerHref, sourceHref, type LedgerFilter } from './links'
import { addDays, monthEnd, shortDay, type Range } from './period'
import type { Cell, ReportColumn, ReportRow, ReportTable } from './types'

export interface ReportInput {
  ledger: Ledger
  accounts: LedgerAccount[]
  yearEnd: YearEnd
}

const isPnl = (t: AccountType) => t === 'income' || t === 'expense'
const sum = (xs: number[]) => roundMoney(xs.reduce((s, x) => s + x, 0))
const nz = (cells: Cell[]) => cells.some((c) => typeof c === 'number' && Math.abs(c) >= 0.005)

/** A whole single month needs no dates under its name. */
const isWholeMonth = (r: Range) => r.from.slice(0, 7) === r.to.slice(0, 7) && r.from.endsWith('-01') && monthEnd(r.to) === r.to

const moneyColumns = (cols: Range[]): ReportColumn[] =>
  cols.map((r) => ({ label: r.label, sub: r.total || isWholeMonth(r) ? undefined : `${shortDay(r.from)} to ${shortDay(r.to)}`, format: 'money', range: r }))

const asAtColumns = (dates: string[]): ReportColumn[] =>
  dates.map((d) => ({ label: shortDay(d), sub: 'As at', format: 'money', range: { from: d, to: d, label: shortDay(d) } }))

/** Adds a change and a change % column comparing the first two value columns. */
export function withVariance(table: ReportTable): ReportTable {
  const columns: ReportColumn[] = [...table.columns, { label: 'Change', format: 'money' }, { label: 'Change %', format: 'pct' }]
  const rows = table.rows.map((row) => {
    if (row.kind === 'heading' || row.kind === 'spacer') return { ...row, cells: [...row.cells, null, null], hrefs: row.hrefs ? [...row.hrefs, null, null] : undefined }
    const [a, b] = row.cells
    if (typeof a !== 'number' || typeof b !== 'number') return { ...row, cells: [...row.cells, null, null], hrefs: row.hrefs ? [...row.hrefs, null, null] : undefined }
    if (row.format === 'pct') {
      return { ...row, cells: [...row.cells, roundMoney((a - b) * 10000) / 10000, null], hrefs: row.hrefs ? [...row.hrefs, null, null] : undefined }
    }
    const change = roundMoney(a - b)
    const pct = b === 0 ? null : Math.round((change / Math.abs(b)) * 10000) / 10000
    return { ...row, cells: [...row.cells, change, pct], hrefs: row.hrefs ? [...row.hrefs, null, null] : undefined }
  })
  return { ...table, columns, rows }
}

/** Movement on each account in each period (positive is a debit). */
function movements(input: ReportInput, cols: Range[], keep: (p: Posting) => boolean = () => true): Map<string, number[]> {
  const out = new Map<string, number[]>()
  for (const p of input.ledger.postings) {
    if (!keep(p)) continue
    cols.forEach((r, i) => {
      if (p.date < r.from || p.date > r.to) return
      let row = out.get(p.code)
      if (!row) out.set(p.code, (row = cols.map(() => 0)))
      row[i] += p.amount
    })
  }
  for (const row of out.values()) row.forEach((v, i) => (row[i] = roundMoney(v)))
  return out
}

// ── Profit and loss ──────────────────────────────────────

const PNL_ORDER = ['sales', 'other_income', 'cost_of_sales', 'overhead', 'staff', 'tax'] as const

export function profitAndLossReport(input: ReportInput, cols: Range[], subtitle: string): ReportTable {
  const mv = movements(input, cols)
  const rows: ReportRow[] = []
  const totals: Record<string, number[]> = {}
  const zero = () => cols.map(() => 0)

  for (const subtype of PNL_ORDER) {
    const accounts = input.accounts.filter((a) => a.subtype === subtype && isPnl(a.type) && mv.has(a.code))
    const lines = accounts
      .map((a) => {
        const values = (mv.get(a.code) ?? zero()).map((v) => roundMoney(a.type === 'income' ? -v : v))
        return { a, values }
      })
      .filter((l) => nz(l.values))
    const total = cols.map((_, i) => sum(lines.map((l) => l.values[i])))
    totals[subtype] = total
    if (lines.length === 0) continue
    rows.push({ kind: 'heading', label: SUBTYPE_LABELS[subtype] ?? subtype, cells: cols.map(() => null) })
    for (const l of lines) {
      rows.push({
        kind: 'line',
        label: l.a.name,
        code: l.a.code,
        cells: l.values,
        hrefs: cols.map((r) => accountHref(l.a.code, r.from, r.to)),
      })
    }
    rows.push({ kind: 'subtotal', label: `Total ${(SUBTYPE_LABELS[subtype] ?? subtype).toLowerCase()}`, cells: total })
  }

  const t = (k: string) => totals[k] ?? zero()
  const income = cols.map((_, i) => roundMoney(t('sales')[i] + t('other_income')[i]))
  const gross = cols.map((_, i) => roundMoney(income[i] - t('cost_of_sales')[i]))
  const pbt = cols.map((_, i) => roundMoney(gross[i] - t('overhead')[i] - t('staff')[i]))
  const pat = cols.map((_, i) => roundMoney(pbt[i] - t('tax')[i]))
  const margin = (v: number[]) => v.map((x, i) => (income[i] === 0 ? null : Math.round((x / income[i]) * 10000) / 10000))

  // Slot the summary lines between the sections they follow.
  const out: ReportRow[] = []
  const at = (subtype: string) => rows.findIndex((r) => r.kind === 'subtotal' && r.label === `Total ${(SUBTYPE_LABELS[subtype] ?? subtype).toLowerCase()}`)
  const incomeEnd = Math.max(at('sales'), at('other_income'))
  const cosEnd = at('cost_of_sales')
  const opEnd = Math.max(at('overhead'), at('staff'))
  rows.forEach((r, i) => {
    out.push(r)
    if (i === incomeEnd) out.push({ kind: 'total', label: 'Total income', cells: income })
    if (i === cosEnd) {
      out.push({ kind: 'total', label: 'Gross profit', cells: gross })
      out.push({ kind: 'line', label: 'Gross margin', cells: margin(gross), format: 'pct' })
    }
    if (i === opEnd) out.push({ kind: 'total', label: 'Profit before tax', cells: pbt })
  })
  if (incomeEnd === -1) out.unshift({ kind: 'total', label: 'Total income', cells: income })
  if (opEnd === -1) out.push({ kind: 'total', label: 'Profit before tax', cells: pbt })
  out.push({ kind: 'total', label: 'Profit after tax', cells: pat })
  out.push({ kind: 'line', label: 'Net margin', cells: margin(pat), format: 'pct' })

  const detail = input.ledger.postings.filter((p) => {
    const a = input.accounts.find((x) => x.code === p.code)
    return a && isPnl(a.type) && cols.some((r) => p.date >= r.from && p.date <= r.to)
  })

  return {
    key: 'profit-and-loss',
    title: 'Profit and loss',
    subtitle,
    columns: moneyColumns(cols),
    rows: out,
    notes: [
      'Accrual basis: sales on the invoice date, costs on the expense, bill or bank date.',
      'Income and costs are shown as positive numbers. Click any figure for the postings behind it.',
    ],
    warnings: [],
    detail,
  }
}

// ── Balance sheet ────────────────────────────────────────

export function balanceSheetReport(input: ReportInput, dates: string[], subtitle: string): ReportTable {
  const sheets = dates.map((d) => ledgerBalanceSheet(input.ledger, input.accounts, d, input.yearEnd))
  const rows: ReportRow[] = []
  type SectionKey = 'fixedAssets' | 'currentAssets' | 'currentLiabilities' | 'longTermLiabilities' | 'equity'

  const section = (key: SectionKey) => {
    const label = sheets[0][key].label
    const codes = new Map<string, string>()
    for (const s of sheets) for (const l of s[key].lines) codes.set(l.code, l.name)
    if (codes.size === 0) return
    rows.push({ kind: 'heading', label, cells: dates.map(() => null) })
    for (const [code, name] of [...codes].sort((a, b) => a[0].localeCompare(b[0]))) {
      rows.push({
        kind: 'line',
        label: name,
        code,
        cells: sheets.map((s) => s[key].lines.find((l) => l.code === code)?.amount ?? 0),
        hrefs: dates.map((d) => accountHref(code, financialYear(d, input.yearEnd).start, d)),
      })
    }
    rows.push({ kind: 'subtotal', label: `Total ${label.toLowerCase()}`, cells: sheets.map((s) => s[key].total) })
  }

  section('fixedAssets')
  section('currentAssets')
  section('currentLiabilities')
  rows.push({ kind: 'total', label: 'Net current assets', cells: sheets.map((s) => s.netCurrentAssets) })
  section('longTermLiabilities')
  rows.push({ kind: 'total', label: 'Net assets', cells: sheets.map((s) => s.netAssets) })
  section('equity')
  rows.push({ kind: 'line', label: 'Profit for the financial year to date', cells: sheets.map((s) => s.profitForYear) })
  rows.push({ kind: 'total', label: 'Total equity', cells: sheets.map((s) => s.totalEquity) })

  const warnings: string[] = []
  sheets.forEach((s, i) => {
    if (s.difference !== 0) warnings.push(`At ${shortDay(dates[i])} net assets and equity differ by £${s.difference.toFixed(2)}.`)
  })

  return {
    key: 'balance-sheet',
    title: 'Balance sheet',
    subtitle,
    columns: asAtColumns(dates),
    rows,
    notes: ['UK small company layout. Liabilities and equity are shown as positive numbers.', 'Profit for the year runs from the start of the financial year containing each date.'],
    warnings,
  }
}

// ── Trial balance ────────────────────────────────────────

export function trialBalanceReport(input: ReportInput, dates: string[], subtitle: string): ReportTable {
  const tbs = dates.map((d) => new Map(ledgerTrialBalance(input.ledger, input.accounts, d, input.yearEnd).map((b) => [b.account.code, b.balance])))
  const accounts = input.accounts.filter((a) => tbs.some((t) => t.has(a.code)))
  const hrefs = (code: string) => dates.map((d) => accountHref(code, financialYear(d, input.yearEnd).start, d))

  if (dates.length === 1) {
    const tb = tbs[0]
    const rows: ReportRow[] = accounts.map((a) => {
      const b = tb.get(a.code) ?? 0
      const h = hrefs(a.code)[0]
      return { kind: 'line', label: a.name, code: a.code, cells: [b > 0 ? b : null, b < 0 ? -b : null], hrefs: [h, h] }
    })
    const dr = sum(accounts.map((a) => Math.max(tb.get(a.code) ?? 0, 0)))
    const cr = sum(accounts.map((a) => Math.max(-(tb.get(a.code) ?? 0), 0)))
    rows.push({ kind: 'total', label: 'Total', cells: [dr, cr] })
    return {
      key: 'trial-balance',
      title: 'Trial balance',
      subtitle,
      columns: [
        { label: 'Debit', format: 'money', sub: shortDay(dates[0]) },
        { label: 'Credit', format: 'money', sub: shortDay(dates[0]) },
      ],
      rows,
      notes: ['Income and cost accounts run from the start of the financial year. Earlier years are in retained earnings.'],
      warnings: dr !== cr ? [`Debits and credits differ by £${roundMoney(dr - cr).toFixed(2)}.`] : [],
    }
  }

  const rows: ReportRow[] = accounts.map((a) => ({ kind: 'line', label: a.name, code: a.code, cells: tbs.map((t) => t.get(a.code) ?? 0), hrefs: hrefs(a.code) }))
  rows.push({ kind: 'total', label: 'Total (nil when balanced)', cells: tbs.map((t) => sum([...t.values()])) })
  return {
    key: 'trial-balance',
    title: 'Trial balance',
    subtitle,
    columns: asAtColumns(dates),
    rows,
    notes: ['Balances are signed: debits positive, credits negative.', 'Income and cost accounts run from the start of the financial year.'],
    warnings: [],
  }
}

// ── Cash flow ────────────────────────────────────────────

const FINANCING_SUBTYPES = new Set(['director', 'share_capital', 'retained_earnings', 'dividends', 'long_term_liability'])

/**
 * Indirect method. Every posting that is not to a bank account has a cash
 * effect equal and opposite to its movement, so profit plus the movement on
 * every other balance sheet account adds up to the change in cash.
 * Depreciation and disposals never touch the bank, so they are added back and
 * kept out of the fixed asset line.
 */
export function cashFlowReport(input: ReportInput, cols: Range[], subtitle: string): ReportTable {
  const byCode = new Map(input.accounts.map((a) => [a.code, a]))
  const isCash = (a: LedgerAccount | undefined) => a?.subtype === 'bank'
  const zero = () => cols.map(() => 0)
  const mv = movements(input, cols, (p) => p.source.kind !== 'asset')
  const nonCash = movements(input, cols, (p) => p.source.kind === 'asset' && isPnl(byCode.get(p.code)?.type ?? 'asset'))

  const profit = zero()
  const groups: Record<'operating' | 'investing' | 'financing', Array<{ a: LedgerAccount; values: number[] }>> = { operating: [], investing: [], financing: [] }
  for (const [code, values] of mv) {
    const a = byCode.get(code)
    if (!a || isCash(a)) continue
    const effect = values.map((v) => roundMoney(-v))
    if (isPnl(a.type)) {
      effect.forEach((v, i) => (profit[i] += v))
      continue
    }
    const group = a.subtype === 'fixed_asset' ? 'investing' : FINANCING_SUBTYPES.has(a.subtype) || a.code === '2400' ? 'financing' : 'operating'
    if (nz(effect)) groups[group].push({ a, values: effect })
  }
  // Profit includes the depreciation postings, which were left out above; add them in.
  const depreciation = zero()
  for (const values of nonCash.values()) values.forEach((v, i) => (depreciation[i] = roundMoney(depreciation[i] + v)))
  const fullProfit = profit.map((v, i) => roundMoney(v - depreciation[i]))

  const rows: ReportRow[] = []
  const lines = (list: Array<{ a: LedgerAccount; values: number[] }>) =>
    list
      .sort((x, y) => x.a.code.localeCompare(y.a.code))
      .map(
        (l): ReportRow => ({
          kind: 'line',
          label: l.a.subtype === 'suspense' ? `${l.a.name} (unexplained bank lines)` : l.a.name,
          code: l.a.code,
          cells: l.values,
          hrefs: cols.map((r) => accountHref(l.a.code, r.from, r.to)),
        })
      )

  rows.push({ kind: 'heading', label: 'Operating activities', cells: cols.map(() => null) })
  rows.push({ kind: 'line', label: 'Profit for the period', cells: fullProfit })
  if (nz(depreciation)) rows.push({ kind: 'line', label: 'Add back depreciation and disposals', cells: depreciation })
  rows.push(...lines(groups.operating))
  const operating = cols.map((_, i) => sum([fullProfit[i], depreciation[i], ...groups.operating.map((l) => l.values[i])]))
  rows.push({ kind: 'subtotal', label: 'Net cash from operating activities', cells: operating })

  const investing = cols.map((_, i) => sum(groups.investing.map((l) => l.values[i])))
  if (groups.investing.length > 0) {
    rows.push({ kind: 'heading', label: 'Investing activities', cells: cols.map(() => null) })
    rows.push(...lines(groups.investing))
    rows.push({ kind: 'subtotal', label: 'Net cash from investing activities', cells: investing })
  }

  const financing = cols.map((_, i) => sum(groups.financing.map((l) => l.values[i])))
  if (groups.financing.length > 0) {
    rows.push({ kind: 'heading', label: 'Financing activities', cells: cols.map(() => null) })
    rows.push(...lines(groups.financing))
    rows.push({ kind: 'subtotal', label: 'Net cash from financing activities', cells: financing })
  }

  const net = cols.map((_, i) => sum([operating[i], investing[i], financing[i]]))
  const cashCodes = new Set(input.accounts.filter(isCash).map((a) => a.code))
  const balanceAt = (date: string) => sum(input.ledger.postings.filter((p) => cashCodes.has(p.code) && p.date <= date).map((p) => p.amount))
  const opening = cols.map((r) => balanceAt(addDays(r.from, -1)))
  const closing = cols.map((r) => balanceAt(r.to))
  rows.push({ kind: 'total', label: 'Net change in cash', cells: net })
  rows.push({ kind: 'line', label: 'Cash at the start', cells: opening })
  rows.push({ kind: 'total', label: 'Cash at the end', cells: closing })

  const warnings: string[] = []
  cols.forEach((r, i) => {
    const gap = roundMoney(closing[i] - opening[i] - net[i])
    if (gap !== 0) warnings.push(`${r.label}: the change in cash differs from the bank balances by £${gap.toFixed(2)}.`)
  })
  const suspense = groups.operating.find((l) => l.a.subtype === 'suspense')
  if (suspense && nz(suspense.values)) warnings.push('Some cash is still in Suspense. Explain those bank lines for a cleaner split between the sections.')

  return {
    key: 'cash-flow',
    title: 'Cash flow',
    subtitle,
    columns: moneyColumns(cols),
    rows,
    notes: [
      'Indirect method from the ledger. Cash is every bank account, including money moving between your own accounts.',
      'Positive figures brought cash in. A rise in debtors shows as negative (cash not yet received); a rise in creditors as positive.',
      'Director loans, share capital and dividends are financing.',
    ],
    warnings,
  }
}

// ── General ledger ───────────────────────────────────────

export const LEDGER_ROW_CAP = 5000

const TAGGABLE = new Set(['invoice', 'expense', 'bill', 'bank'])

/** The engagement, else project, else client a posting is tagged to, in words. */
function taggedTo(dims: Posting['dims'], lookups: DimensionLookups | undefined): string {
  if (!dims || !lookups) return ''
  if (dims.engagement) return dimensionName('engagement', dims.engagement, lookups)
  if (dims.project) return dimensionName('project', dims.project, lookups)
  if (dims.client) return dimensionName('client', dims.client, lookups)
  return ''
}

export function generalLedgerReport(input: ReportInput, range: Range, filter: LedgerFilter, subtitle: string, lookups?: DimensionLookups): ReportTable {
  const byCode = new Map(input.accounts.map((a) => [a.code, a]))
  const q = filter.q?.trim().toLowerCase()
  const postings = input.ledger.postings
    .filter((p) => {
      if (p.date < range.from || p.date > range.to) return false
      if (filter.account && p.code !== filter.account) return false
      if (filter.party && (p.party ?? 'Unassigned') !== filter.party) return false
      if (filter.type && byCode.get(p.code)?.type !== filter.type) return false
      if (q && !`${p.description} ${p.party ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code))

  const shown = postings.slice(0, LEDGER_ROW_CAP)
  const rows: ReportRow[] = shown.map((p) => {
    const a = byCode.get(p.code)
    return {
      kind: 'line',
      label: p.description,
      code: p.code,
      href: sourceHref(p) ?? undefined,
      cells: [
        p.date,
        `${p.code} ${a?.name ?? ''}`.trim(),
        SOURCE_LABEL[p.source.kind],
        p.party ?? '',
        taggedTo(p.dims, lookups),
        p.amount > 0 ? p.amount : null,
        p.amount < 0 ? -p.amount : null,
      ],
      hrefs: [null, accountHref(p.code, range.from, range.to), null, p.party ? ledgerHref(range, { party: p.party }) : null, null, null, null],
      tag: lookups && TAGGABLE.has(p.source.kind) ? { kind: p.source.kind as 'invoice' | 'expense' | 'bill' | 'bank', id: p.source.id, dims: p.dims ?? {} } : undefined,
    }
  })
  const dr = sum(postings.map((p) => Math.max(p.amount, 0)))
  const cr = sum(postings.map((p) => Math.max(-p.amount, 0)))
  rows.push({ kind: 'total', label: `${postings.length} postings`, cells: [null, null, null, null, null, dr, cr] })

  const filters = [
    filter.account ? `account ${filter.account} ${byCode.get(filter.account)?.name ?? ''}`.trim() : null,
    filter.party ? `with ${filter.party}` : null,
    filter.type === 'income' ? 'income accounts' : filter.type === 'expense' ? 'cost accounts' : null,
    filter.q ? `matching "${filter.q}"` : null,
  ].filter(Boolean)

  return {
    key: 'general-ledger',
    title: 'General ledger',
    subtitle: filters.length > 0 ? `${subtitle}, ${filters.join(', ')}` : subtitle,
    columns: [
      { label: 'Date', format: 'date' },
      { label: 'Account', format: 'text' },
      { label: 'Source', format: 'text' },
      { label: 'Party', format: 'text' },
      { label: 'Tagged to', format: 'text' },
      { label: 'Debit', format: 'money' },
      { label: 'Credit', format: 'money' },
    ],
    rows,
    notes: ['Every posting in the period, oldest first. The description links to the invoice, expense, bill or journal it came from.'],
    warnings: postings.length > LEDGER_ROW_CAP ? [`Showing the first ${LEDGER_ROW_CAP} of ${postings.length} postings. Narrow the dates or filter, or export to Excel for all of them.`] : [],
    detail: postings,
  }
}

// ── Income by client, spend by supplier ──────────────────

export function byPartyReport(input: ReportInput, cols: Range[], side: 'income' | 'expense', subtitle: string): ReportTable {
  const byCode = new Map(input.accounts.map((a) => [a.code, a]))
  const totals = new Map<string, number[]>()
  const detail: Posting[] = []
  for (const p of input.ledger.postings) {
    const a = byCode.get(p.code)
    if (!a || a.type !== side || (side === 'expense' && a.subtype === 'tax')) continue
    let hit = false
    cols.forEach((r, i) => {
      if (p.date < r.from || p.date > r.to) return
      hit = true
      const party = p.party?.trim() || 'Unassigned'
      let row = totals.get(party)
      if (!row) totals.set(party, (row = cols.map(() => 0)))
      row[i] += side === 'income' ? -p.amount : p.amount
    })
    if (hit) detail.push(p)
  }
  const parties = [...totals]
    .map(([party, values]) => ({ party, values: values.map(roundMoney) }))
    .filter((p) => nz(p.values))
    .sort((a, b) => b.values[0] - a.values[0] || a.party.localeCompare(b.party))
  const grand = cols.map((_, i) => sum(parties.map((p) => p.values[i])))
  const share = (v: number) => (grand[0] === 0 ? null : Math.round((v / grand[0]) * 10000) / 10000)

  const rows: ReportRow[] = parties.map((p) => ({
    kind: 'line',
    label: p.party,
    cells: [...p.values, share(p.values[0])],
    hrefs: [...cols.map((r) => ledgerHref(r, { party: p.party, type: side })), null],
  }))
  rows.push({ kind: 'total', label: 'Total', cells: [...grand, grand[0] === 0 ? null : 1] })

  const isIncome = side === 'income'
  return {
    key: isIncome ? 'income-by-client' : 'spend-by-supplier',
    title: isIncome ? 'Income by client' : 'Spend by supplier',
    subtitle,
    columns: [...moneyColumns(cols), { label: `Share of ${cols[0].label}`, format: 'pct' }],
    rows,
    notes: isIncome
      ? ['Net of VAT, on the invoice date. Income booked straight from the bank is grouped by the bank line’s name.']
      : ['Every cost account except corporation tax, net of reclaimable VAT. Grouped by the bill’s supplier, or the bank line or expense it came from.'],
    warnings: [],
    detail,
  }
}

// ── Director loans ───────────────────────────────────────

export function directorLoansReport(input: ReportInput, range: Range, subtitle: string): ReportTable {
  const loans = input.accounts.filter((a) => a.subtype === 'director')
  const dayBefore = addDays(range.from, -1)
  const rows: ReportRow[] = []
  const totals = [0, 0, 0, 0, 0]
  for (const a of loans) {
    const before = input.ledger.postings.filter((p) => p.code === a.code && p.date <= dayBefore)
    const within = input.ledger.postings.filter((p) => p.code === a.code && p.date >= range.from && p.date <= range.to)
    const opening = sum(before.map((p) => p.amount))
    const advanced = sum(within.filter((p) => p.amount > 0).map((p) => p.amount))
    const repaid = sum(within.filter((p) => p.amount < 0).map((p) => -p.amount))
    const closing = roundMoney(opening + advanced - repaid)
    if (!nz([opening, advanced, repaid, closing])) continue
    const s = loanSummary(input.ledger, a.code, range.to, input.yearEnd)
    const values = [opening, advanced, repaid, closing, s.s455AtRisk]
    values.forEach((v, i) => (totals[i] = roundMoney(totals[i] + v)))
    const h = accountHref(a.code, range.from, range.to)
    rows.push({
      kind: 'line',
      label: a.name,
      code: a.code,
      cells: [...values, s.s455AtRisk > 0 ? s.s455Due : '', s.benefitInKind ? 'Over £10,000: check benefit in kind' : ''],
      hrefs: [h, h, h, h, null, null, null],
    })
  }
  rows.push({ kind: 'total', label: 'Total', cells: [...totals, '', ''] })
  return {
    key: 'director-loans',
    title: 'Director loan accounts',
    subtitle,
    columns: [
      { label: 'Opening', format: 'money' },
      { label: 'Taken out', format: 'money' },
      { label: 'Repaid or owed back', format: 'money' },
      { label: 'Closing', format: 'money' },
      { label: 's455 at risk', format: 'money' },
      { label: 's455 due', format: 'date' },
      { label: 'Flag', format: 'text' },
    ],
    rows,
    notes: [
      'Positive balances: the director owes the company (overdrawn). Negative: the company owes the director.',
      's455 is worked out on what was overdrawn at the last year end and is still unpaid at the end of this period: 33.75% for years ending before 6 April 2026, 35.75% after.',
    ],
    warnings: [],
  }
}

// ── Aged debtors and creditors ───────────────────────────

export function agedTable(debtors: AgedReport, creditors: AgedReport, asAt: string): ReportTable {
  const columns: ReportColumn[] = [...AGE_BUCKETS.map((b) => ({ label: b.label, format: 'money' as const })), { label: 'Total', format: 'money' }]
  const rows: ReportRow[] = []
  const block = (label: string, report: AgedReport) => {
    rows.push({ kind: 'heading', label, cells: columns.map(() => null) })
    for (const p of report.parties) {
      rows.push({
        kind: 'line',
        label: `${p.party} (${p.items.map((i) => i.reference).join(', ')})`,
        href: p.items[0]?.href,
        cells: [...AGE_BUCKETS.map((b) => p.buckets[b.key]), p.total],
      })
    }
    rows.push({ kind: 'subtotal', label: `Total ${label.toLowerCase()}`, cells: [...AGE_BUCKETS.map((b) => report.totals[b.key]), report.total] })
  }
  block('Debtors: owed to you', debtors)
  block('Creditors: you owe', creditors)
  return {
    key: 'aged',
    title: 'Aged debtors and creditors',
    subtitle: `As at ${shortDay(asAt)}`,
    columns,
    rows,
    notes: ['Unpaid invoices and bills by days past their due date, in pounds.'],
    warnings: [],
  }
}

// ── VAT ──────────────────────────────────────────────────

const VAT_BOXES: Array<[keyof VatReturn, number, string]> = [
  ['box1', 1, 'VAT due on sales and other outputs'],
  ['box2', 2, 'VAT due on acquisitions from the EU'],
  ['box3', 3, 'Total VAT due'],
  ['box4', 4, 'VAT reclaimed on purchases and other inputs'],
  ['box5', 5, 'Net VAT to pay (or reclaim if negative)'],
  ['box6', 6, 'Total sales excluding VAT'],
  ['box7', 7, 'Total purchases excluding VAT'],
  ['box8', 8, 'Supplies of goods to the EU'],
  ['box9', 9, 'Acquisitions of goods from the EU'],
]

export function vatTable(returns: VatReturn[], cols: Range[], subtitle: string, registered: boolean): ReportTable {
  const rows: ReportRow[] = VAT_BOXES.map(([key, n, label]) => ({
    kind: n === 5 ? 'total' : 'line',
    label: `Box ${n}: ${label}`,
    cells: returns.map((r) => r[key] as number),
  }))
  const uncoded = returns.map((r) => r.uncodedPurchases)
  if (nz(uncoded)) rows.push({ kind: 'line', label: 'Purchases with no VAT code (left out of box 4)', cells: uncoded })
  return {
    key: 'vat',
    title: 'VAT summary',
    subtitle,
    columns: moneyColumns(cols),
    rows,
    notes: ['Invoice basis, from invoices and expenses on their dates. The VAT return page has the quarter by quarter detail.'],
    warnings: registered ? [] : ['Trailhead is not VAT registered, so this shows what the boxes would hold, not a return to file.'],
  }
}

// ── Profitability ────────────────────────────────────────

/**
 * Income, costs and profit for each client, engagement, project or
 * workstream, with the hours logged against it. Costs only count where the
 * bill, expense or bank line is tagged, so untagged overheads sit in
 * Not assigned rather than being spread.
 */
export function profitabilityReport(
  input: ReportInput,
  range: Range,
  by: Dimension,
  lookups: DimensionLookups,
  time: TimeEntryDims[],
  filter: DimensionFilter,
  subtitle: string
): ReportTable {
  const byCode = new Map(input.accounts.map((a) => [a.code, a]))
  type Acc = { income: number; direct: number; other: number; minutes: number }
  const groups = new Map<string, Acc>()
  const slot = (key: string) => {
    let g = groups.get(key)
    if (!g) groups.set(key, (g = { income: 0, direct: 0, other: 0, minutes: 0 }))
    return g
  }
  const detail: Posting[] = []
  for (const p of input.ledger.postings) {
    if (p.date < range.from || p.date > range.to) continue
    const a = byCode.get(p.code)
    if (!a || !isPnl(a.type) || a.subtype === 'tax') continue
    const g = slot(p.dims?.[by] ?? 'none')
    if (a.type === 'income') g.income -= p.amount
    else if (a.subtype === 'cost_of_sales') g.direct += p.amount
    else g.other += p.amount
    detail.push(p)
  }
  for (const t of time) {
    if (t.date < range.from || t.date > range.to) continue
    let ok = true
    for (const [d, want] of Object.entries(filter) as Array<[Dimension, string | undefined]>) {
      if (!want || d === by) continue
      if (want === 'none' ? t.dims[d] : t.dims[d] !== want) ok = false
    }
    if (!ok) continue
    if (filter[by] && (filter[by] === 'none' ? t.dims[by] : t.dims[by] !== filter[by])) continue
    slot(t.dims[by] ?? 'none').minutes += t.minutes
  }

  const rowsFor = [...groups]
    .map(([key, g]) => {
      const income = roundMoney(g.income)
      const direct = roundMoney(g.direct)
      const other = roundMoney(g.other)
      const profit = roundMoney(income - direct - other)
      const hours = Math.round((g.minutes / 60) * 100) / 100
      return { key, name: dimensionName(by, key, lookups), income, direct, other, profit, hours }
    })
    .filter((r) => nz([r.income, r.direct, r.other, r.hours]))
    .sort((x, y) => (x.key === 'none' ? 1 : 0) - (y.key === 'none' ? 1 : 0) || y.income - x.income || x.name.localeCompare(y.name))

  const margin = (profit: number, income: number) => (income === 0 ? null : Math.round((profit / income) * 10000) / 10000)
  const perHour = (income: number, hours: number) => (hours === 0 ? null : roundMoney(income / hours))
  const rows: ReportRow[] = rowsFor.map((r) => {
    const dims = { ...filter, [by]: r.key }
    const inc = ledgerHref(range, { type: 'income', dims })
    const cost = ledgerHref(range, { type: 'expense', dims })
    return {
      kind: 'line',
      label: r.name,
      cells: [r.income, r.direct, r.other, r.profit, margin(r.profit, r.income), r.hours || null, perHour(r.income, r.hours)],
      hrefs: [inc, cost, cost, null, null, null, null],
    }
  })
  const t = (k: 'income' | 'direct' | 'other' | 'profit' | 'hours') => roundMoney(rowsFor.reduce((s, r) => s + r[k], 0))
  rows.push({ kind: 'total', label: 'Total', cells: [t('income'), t('direct'), t('other'), t('profit'), margin(t('profit'), t('income')), t('hours') || null, perHour(t('income'), t('hours'))] })

  const label = DIMENSION_LABELS[by]
  return {
    key: 'profitability',
    title: `Profit by ${label.toLowerCase()}`,
    subtitle,
    columns: [
      { label: 'Income', format: 'money' },
      { label: 'Direct costs', format: 'money' },
      { label: 'Other costs', format: 'money' },
      { label: 'Profit', format: 'money' },
      { label: 'Margin', format: 'pct' },
      { label: 'Hours', format: 'number' },
      { label: 'Income per hour', format: 'money' },
    ],
    rows,
    notes: [
      `Income and costs by ${label.toLowerCase()}, net of VAT, before corporation tax. Hours are from the timesheet.`,
      'A cost counts against a client, engagement or project only when its invoice, expense, bill or bank line is tagged. Everything else is in Not assigned.',
      'Direct costs are cost of sales accounts; other costs are overheads and staff costs.',
    ],
    warnings: [],
    detail,
  }
}

export { asAtColumns, moneyColumns }
