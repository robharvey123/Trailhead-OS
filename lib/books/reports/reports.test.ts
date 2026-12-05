import { describe, expect, it } from 'vitest'
import { ledgerProfitAndLoss, type Ledger, type LedgerAccount, type Posting } from '@/lib/books/ledger'
import { balanceSheetReport, byPartyReport, cashFlowReport, directorLoansReport, generalLedgerReport, profitAndLossReport, profitabilityReport, trialBalanceReport, withVariance } from './build'
import { completeDims, matchesDimensions, parseDimensionFilter, tagLedger, type DimensionLookups } from './dimensions'
import { describeSchedule, nextSendOn, parseRecipients, sendSpec } from './schedule'
import { lastYearRange, mainRange, parsePeriodSpec, periodColumns, priorRange, stepSpec, type PeriodSpec } from './period'
import type { ReportTable } from './types'

const YE = { month: 12, day: 31 }
const YE_MARCH = { month: 3, day: 31 }

const acc = (code: string, name: string, type: LedgerAccount['type'], subtype: string): LedgerAccount => ({
  code,
  name,
  type,
  subtype,
  bankAccountId: subtype === 'bank' ? `b-${code}` : null,
  system: true,
  archived: false,
})

const ACCOUNTS: LedgerAccount[] = [
  acc('0030', 'Computer equipment', 'asset', 'fixed_asset'),
  acc('0031', 'Computer equipment depreciation', 'asset', 'fixed_asset'),
  acc('1100', 'Trade debtors', 'asset', 'current_asset'),
  acc('1200', 'Revolut GBP', 'asset', 'bank'),
  acc('2100', 'Trade creditors', 'liability', 'current_liability'),
  acc('2500', 'Director loan, Rob', 'liability', 'director'),
  acc('3000', 'Share capital', 'equity', 'share_capital'),
  acc('3100', 'Retained earnings', 'equity', 'retained_earnings'),
  acc('4000', 'Sales', 'income', 'sales'),
  acc('5000', 'Subcontractors', 'expense', 'cost_of_sales'),
  acc('6100', 'Software', 'expense', 'overhead'),
  acc('8000', 'Depreciation', 'expense', 'overhead'),
  acc('9999', 'Suspense', 'asset', 'suspense'),
]

let n = 0
const p = (date: string, code: string, amount: number, kind: Posting['source']['kind'] = 'journal', party?: string): Posting => ({
  date,
  code,
  amount,
  description: `${kind} ${code}`,
  source: { kind, id: `s${n++}` },
  ...(party ? { party } : {}),
})
const pair = (date: string, dr: string, cr: string, amount: number, kind: Posting['source']['kind'] = 'journal', party?: string) => [
  p(date, dr, amount, kind, party),
  p(date, cr, -amount, kind, party),
]

const POSTINGS: Posting[] = [
  ...pair('2026-01-05', '1200', '3000', 100),
  // Invoice to Acme, paid in February.
  ...pair('2026-01-20', '1100', '4000', 5000, 'invoice', 'Acme'),
  ...pair('2026-02-10', '1200', '1100', 5000, 'payment', 'Acme'),
  // Invoice to Beta, unpaid.
  ...pair('2026-02-15', '1100', '4000', 3000, 'invoice', 'Beta'),
  // Subcontractor bill, unpaid.
  ...pair('2026-02-20', '5000', '2100', 1000, 'bill', 'Freelancer'),
  // Software from the bank.
  ...pair('2026-01-25', '6100', '1200', 200, 'bank', 'GitHub'),
  ...pair('2026-02-25', '6100', '1200', 300, 'bank', 'GitHub'),
  // A laptop bought from the bank, depreciated.
  ...pair('2026-02-01', '0030', '1200', 1200, 'bank', 'Apple'),
  ...pair('2026-02-28', '8000', '0031', 100, 'asset'),
  // Director took money out.
  ...pair('2026-02-27', '2500', '1200', 400, 'bank'),
  // An unexplained receipt.
  ...pair('2026-02-28', '1200', '9999', 50, 'bank'),
].sort((a, b) => a.date.localeCompare(b.date))

const ledger: Ledger = { postings: POSTINGS, issues: [], bankCodes: new Map() }
const input = { ledger, accounts: ACCOUNTS, yearEnd: YE }
const jan = { from: '2026-01-01', to: '2026-01-31', label: 'Jan 2026' }
const feb = { from: '2026-02-01', to: '2026-02-28', label: 'Feb 2026' }
const q1 = { from: '2026-01-01', to: '2026-03-31', label: 'Q1' }

const row = (t: ReportTable, label: string) => t.rows.find((r) => r.label === label)

describe('periods', () => {
  const spec = (o: Partial<PeriodSpec>): PeriodSpec => ({ kind: 'month', ref: '2026-11-14', compare: 'none', ...o })

  it('works out months, quarters, years and year to date', () => {
    expect(mainRange(spec({}), YE)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })
    expect(mainRange(spec({ kind: 'quarter' }), YE)).toMatchObject({ from: '2026-10-01', to: '2026-12-31' })
    expect(mainRange(spec({ kind: 'quarter' }), YE_MARCH)).toMatchObject({ from: '2026-10-01', to: '2026-12-31', label: expect.stringContaining('Q3') })
    expect(mainRange(spec({ kind: 'fy' }), YE_MARCH)).toMatchObject({ from: '2026-04-01', to: '2027-03-31' })
    expect(mainRange(spec({ kind: 'ytd' }), YE_MARCH)).toMatchObject({ from: '2026-04-01', to: '2026-11-14' })
    expect(mainRange(spec({ kind: 'custom', from: '2026-03-10', to: '2026-02-01' }), YE)).toMatchObject({ from: '2026-02-01', to: '2026-03-10' })
  })

  it('compares with the period before and the year before', () => {
    expect(priorRange({ from: '2026-10-01', to: '2026-12-31', label: '' })).toMatchObject({ from: '2026-07-01', to: '2026-09-30' })
    expect(priorRange({ from: '2026-03-01', to: '2026-03-31', label: '' })).toMatchObject({ from: '2026-02-01', to: '2026-02-28' })
    expect(priorRange({ from: '2026-03-10', to: '2026-03-19', label: '' })).toMatchObject({ from: '2026-02-28', to: '2026-03-09' })
    expect(lastYearRange({ from: '2028-02-01', to: '2028-02-29', label: '' })).toMatchObject({ from: '2027-02-01', to: '2027-02-28' })
  })

  it('splits a period into months with a total', () => {
    const cols = periodColumns(spec({ kind: 'quarter', compare: 'months' }), YE)
    expect(cols.columns.map((c) => c.label)).toEqual(['Oct 2026', 'Nov 2026', 'Dec 2026', 'Total'])
    expect(cols.columns[3].total).toBe(true)
    expect(cols.variance).toBe(false)
    expect(periodColumns(spec({ compare: 'year' }), YE).columns[1]).toMatchObject({ from: '2025-11-01', to: '2025-11-30' })
  })

  it('steps back and forward', () => {
    expect(mainRange(stepSpec(spec({}), YE, -1), YE)).toMatchObject({ from: '2026-10-01' })
    expect(mainRange(stepSpec(spec({ kind: 'quarter' }), YE, 1), YE)).toMatchObject({ from: '2027-01-01' })
    expect(mainRange(stepSpec(spec({ kind: 'fy' }), YE_MARCH, -1), YE_MARCH)).toMatchObject({ from: '2025-04-01', to: '2026-03-31' })
  })

  it('reads query parameters safely', () => {
    expect(parsePeriodSpec({ period: 'nonsense', compare: 'x', ref: 'bad' }, '2026-12-05', { kind: 'fy' })).toEqual({
      kind: 'fy',
      ref: '2026-12-05',
      from: undefined,
      to: undefined,
      compare: 'none',
    })
  })
})

describe('profit and loss', () => {
  it('matches the ledger and works out gross profit and margins', () => {
    const t = profitAndLossReport(input, [q1], 'Q1')
    const check = ledgerProfitAndLoss(ledger, ACCOUNTS, q1.from, q1.to)
    expect(row(t, 'Total income')?.cells).toEqual([8000])
    expect(row(t, 'Gross profit')?.cells).toEqual([7000])
    expect(row(t, 'Gross margin')?.cells).toEqual([0.875])
    expect(row(t, 'Profit after tax')?.cells).toEqual([check.profit])
    expect(check.profit).toBe(6400)
    expect(row(t, 'Software')?.hrefs?.[0]).toBe('/books/accounts/6100?from=2026-01-01&to=2026-03-31')
  })

  it('adds change columns against the comparison', () => {
    const t = withVariance(profitAndLossReport(input, [feb, jan], 'Feb'))
    expect(t.columns.map((c) => c.label)).toEqual(['Feb 2026', 'Jan 2026', 'Change', 'Change %'])
    expect(row(t, 'Total income')?.cells).toEqual([3000, 5000, -2000, -0.4])
    expect(row(t, 'Software')?.cells).toEqual([300, 200, 100, 0.5])
  })
})

describe('balance sheet and trial balance', () => {
  it('balances at each date', () => {
    const t = balanceSheetReport(input, ['2026-01-31', '2026-02-28'], 'As at')
    expect(t.warnings).toEqual([])
    expect(row(t, 'Net assets')?.cells).toEqual(row(t, 'Total equity')?.cells)
    expect(row(t, 'Net assets')?.cells).toEqual([4900, 6500])
  })

  it('totals debits and credits', () => {
    const t = trialBalanceReport(input, ['2026-02-28'], 'As at')
    const total = row(t, 'Total')?.cells ?? []
    expect(total[0]).toBe(total[1])
    expect(t.warnings).toEqual([])
  })
})

describe('cash flow', () => {
  it('ties to the change in the bank and keeps depreciation out of investing', () => {
    const t = cashFlowReport(input, [feb, jan, q1], 'Q1')
    expect(t.warnings.filter((w) => w.includes('differs'))).toEqual([])
    expect(row(t, 'Profit for the period')?.cells).toEqual([1600, 4800, 6400])
    expect(row(t, 'Add back depreciation and disposals')?.cells).toEqual([100, 0, 100])
    expect(row(t, 'Computer equipment')?.cells).toEqual([-1200, 0, -1200])
    expect(row(t, 'Computer equipment depreciation')).toBeUndefined()
    expect(row(t, 'Trade debtors')?.cells).toEqual([2000, -5000, -3000])
    expect(row(t, 'Director loan, Rob')?.cells).toEqual([-400, 0, -400])
    expect(row(t, 'Share capital')?.cells).toEqual([0, 100, 100])
    expect(row(t, 'Cash at the start')?.cells).toEqual([-100, 0, 0])
    expect(row(t, 'Cash at the end')?.cells).toEqual([3050, -100, 3050])
    expect(row(t, 'Net change in cash')?.cells).toEqual([3150, -100, 3050])
    expect(t.warnings.some((w) => w.includes('Suspense'))).toBe(true)
  })
})

describe('ledger and party reports', () => {
  it('filters the general ledger', () => {
    const t = generalLedgerReport(input, q1, { account: '6100' }, 'Q1')
    expect(t.rows.filter((r) => r.kind === 'line')).toHaveLength(2)
    expect(row(t, '2 postings')?.cells.slice(5)).toEqual([500, 0])
    const acme = generalLedgerReport(input, q1, { party: 'Acme', type: 'income' }, 'Q1')
    expect(acme.rows.filter((r) => r.kind === 'line')).toHaveLength(1)
  })

  it('groups income by client and spend by supplier', () => {
    const income = byPartyReport(input, [q1], 'income', 'Q1')
    expect(income.rows.map((r) => [r.label, r.cells[0]])).toEqual([
      ['Acme', 5000],
      ['Beta', 3000],
      ['Total', 8000],
    ])
    expect(income.rows[0].cells[1]).toBe(0.625)
    const spend = byPartyReport(input, [q1], 'expense', 'Q1')
    expect(spend.rows.map((r) => r.label)).toEqual(['Freelancer', 'GitHub', 'Unassigned', 'Total'])
  })

  it('summarises director loans', () => {
    const t = directorLoansReport(input, q1, 'Q1')
    expect(row(t, 'Director loan, Rob')?.cells.slice(0, 4)).toEqual([0, 400, 0, 400])
  })
})

describe('client, engagement and project tags', () => {
  const C = '00000000-0000-0000-0000-00000000000c'
  const E = '00000000-0000-0000-0000-00000000000e'
  const P = '00000000-0000-0000-0000-00000000000f'
  const W = '00000000-0000-0000-0000-0000000000aa'
  const lookups: DimensionLookups = {
    clients: new Map([[C, 'Qola']]),
    engagements: new Map([[E, { name: 'Qola UK', client: C }]]),
    projects: new Map([[P, { name: 'Launch', client: null, engagement: E, workstream: W }]]),
    workstreams: new Map([[W, 'Consulting']]),
  }

  it('fills in what a project or engagement implies', () => {
    expect(completeDims({ project: P }, lookups)).toEqual({ project: P, engagement: E, workstream: W, client: C })
    expect(completeDims({ engagement: E }, lookups)).toEqual({ engagement: E, client: C })
    expect(completeDims({}, lookups)).toEqual({})
  })

  it('tags postings from their source, including invoice payments', () => {
    const l: Ledger = {
      postings: [
        { date: '2026-02-01', code: '4000', amount: -100, description: 'i', source: { kind: 'invoice', id: 'inv1' } },
        { date: '2026-02-05', code: '1100', amount: -100, description: 'p', source: { kind: 'payment', id: 'pay1' } },
        { date: '2026-02-06', code: '5000', amount: 40, description: 'b', source: { kind: 'bill', id: 'bill1' } },
        { date: '2026-02-07', code: '6100', amount: 10, description: 'x', source: { kind: 'bank', id: 'l1' } },
      ],
      issues: [],
      bankCodes: new Map(),
    }
    const tagged = tagLedger(
      l,
      {
        invoice: new Map([['inv1', { engagement: E }]]),
        expense: new Map(),
        bill: new Map([['bill1', { project: P }]]),
        bank: new Map(),
        paymentInvoice: new Map([['pay1', 'inv1']]),
      },
      lookups
    )
    expect(tagged.postings[0].dims).toEqual({ engagement: E, client: C })
    expect(tagged.postings[1].dims).toEqual({ engagement: E, client: C })
    expect(tagged.postings[2].dims?.engagement).toBe(E)
    expect(tagged.postings[3].dims).toBeUndefined()
    expect(matchesDimensions(tagged.postings[2], { client: C })).toBe(true)
    expect(matchesDimensions(tagged.postings[3], { client: C })).toBe(false)
    expect(matchesDimensions(tagged.postings[3], { client: 'none' })).toBe(true)
    expect(matchesDimensions(tagged.postings[0], { client: 'none' })).toBe(false)
  })

  it('reads only ids or none from the query', () => {
    expect(parseDimensionFilter({ client: C, engagement: 'none', project: "x' or 1=1", workstream: '' })).toEqual({ client: C, engagement: 'none' })
  })

  it('works out profit and hours by engagement', () => {
    const postings: Posting[] = [
      { ...p('2026-02-01', '4000', -6000, 'invoice'), dims: { engagement: E, client: C } },
      { ...p('2026-02-02', '5000', 1000, 'bill'), dims: { engagement: E, client: C } },
      p('2026-02-03', '6100', 500, 'bank'),
      p('2026-02-03', '8000', 100, 'asset'),
    ]
    const t = profitabilityReport(
      { ledger: { postings, issues: [], bankCodes: new Map() }, accounts: ACCOUNTS, yearEnd: YE },
      feb,
      'engagement',
      lookups,
      [
        { date: '2026-02-10', minutes: 600, dims: { engagement: E, client: C } },
        { date: '2026-03-10', minutes: 600, dims: { engagement: E, client: C } },
      ],
      {},
      'Feb'
    )
    expect(t.title).toBe('Profit by engagement')
    expect(row(t, 'Qola UK')?.cells).toEqual([6000, 1000, 0, 5000, 0.8333, 10, 600])
    expect(row(t, 'Not assigned')?.cells).toEqual([0, 0, 600, -600, null, null, null])
    expect(row(t, 'Total')?.cells.slice(0, 4)).toEqual([6000, 1000, 600, 4400])
    expect(row(t, 'Qola UK')?.hrefs?.[0]).toContain(`engagement=${E}`)
  })
})

describe('email schedules', () => {
  it('finds the next send date', () => {
    // 5 Dec 2026 is a Saturday.
    expect(nextSendOn('weekly', 1, '2026-12-05')).toBe('2026-12-07')
    expect(nextSendOn('weekly', 6, '2026-12-05')).toBe('2026-12-12')
    expect(nextSendOn('monthly', 3, '2026-12-05')).toBe('2027-01-03')
    expect(nextSendOn('monthly', 10, '2026-12-05')).toBe('2026-12-10')
    expect(nextSendOn('quarterly', 5, '2026-12-05')).toBe('2027-01-05')
    expect(nextSendOn('quarterly', 5, '2027-01-05')).toBe('2027-04-05')
    expect(nextSendOn('none', 1, '2026-12-05')).toBeNull()
  })

  it('sends the last complete period for a rolling report', () => {
    const s = (kind: PeriodSpec['kind']): PeriodSpec => ({ kind, ref: '2026-01-01', compare: 'none' })
    expect(mainRange(sendSpec(s('month'), '2026-12-03', true, YE), YE)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })
    expect(mainRange(sendSpec(s('quarter'), '2027-01-05', true, YE), YE)).toMatchObject({ from: '2026-10-01', to: '2026-12-31' })
    expect(mainRange(sendSpec(s('ytd'), '2026-12-03', true, YE), YE)).toMatchObject({ from: '2026-01-01', to: '2026-12-02' })
    expect(sendSpec(s('month'), '2026-12-03', false, YE).ref).toBe('2026-01-01')
  })

  it('describes a schedule and cleans recipients', () => {
    expect(describeSchedule('monthly', 3)).toBe('Monthly on the 3rd')
    expect(describeSchedule('weekly', 1)).toBe('Weekly on Monday')
    expect(parseRecipients('Rob@Example.com, bad, rob@example.com; f@x.co')).toEqual(['rob@example.com', 'f@x.co'])
  })
})
