import { describe, expect, it } from 'vitest'
import { buildLedger, ledgerImbalance, trialBalance, type LedgerAccount, type LedgerInput } from '@/lib/books/ledger'
import {
  adjustmentPostings,
  assetPostings,
  assetValue,
  corporationTaxFor,
  depreciationCharges,
  parseAdjustmentInput,
  parseAssetInput,
  registerAgreement,
  taxComputation,
  taxDueDate,
  taxProvisionLines,
  type FixedAsset,
} from '@/lib/books/year-end'

const asset = (o: Partial<FixedAsset> = {}): FixedAsset => ({
  id: 'a1',
  name: 'Laptop',
  purchaseDate: '2026-03-15',
  cost: 3600,
  residual: 0,
  assetCode: '0030',
  depreciationCode: '0031',
  method: 'straight_line',
  lifeMonths: 36,
  ratePercent: null,
  disposedOn: null,
  ...o,
})

const acc = (code: string, type: LedgerAccount['type'], subtype: string): LedgerAccount => ({
  code,
  name: code,
  type,
  subtype,
  bankAccountId: null,
  system: true,
  archived: false,
})

const ACCOUNTS = [
  acc('0030', 'asset', 'fixed_asset'),
  acc('0031', 'asset', 'fixed_asset'),
  acc('1150', 'asset', 'current_asset'),
  acc('1170', 'asset', 'current_asset'),
  acc('2200', 'liability', 'current_liability'),
  acc('2220', 'liability', 'current_liability'),
  acc('2300', 'liability', 'current_liability'),
  acc('2310', 'liability', 'current_liability'),
  acc('2500', 'liability', 'director'),
  acc('3100', 'equity', 'retained_earnings'),
  acc('4000', 'income', 'sales'),
  acc('6300', 'expense', 'overhead'),
  acc('6910', 'expense', 'overhead'),
  acc('7100', 'expense', 'overhead'),
  acc('8000', 'expense', 'tax'),
  acc('9999', 'asset', 'suspense'),
]

const YE = { month: 12, day: 31 }

const input = (o: Partial<LedgerInput>): LedgerInput => ({
  accounts: ACCOUNTS,
  bankAccounts: [],
  invoices: [],
  payments: [],
  expenses: [],
  bankLines: [],
  journals: [],
  vatRegistered: false,
  ...o,
})

const tb = (i: LedgerInput, code: string, asAt = '2026-12-31') =>
  trialBalance(buildLedger(i), i.accounts, asAt, YE).find((b) => b.account.code === code)?.balance ?? 0

describe('depreciation', () => {
  it('charges straight line each month end from the month bought, exactly', () => {
    const c = depreciationCharges(asset())
    expect(c).toHaveLength(36)
    expect(c[0]).toEqual({ date: '2026-03-31', amount: 100 })
    expect(c.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(3600, 2)
    expect(c[35].date).toBe('2029-02-28')
  })

  it('puts the rounding in the last month', () => {
    const c = depreciationCharges(asset({ cost: 1000, lifeMonths: 3 }))
    expect(c.map((x) => x.amount)).toEqual([333.33, 333.33, 333.34])
  })

  it('charges reducing balance on what is left', () => {
    const c = depreciationCharges(asset({ method: 'reducing_balance', ratePercent: 24, lifeMonths: null, cost: 1200 }))
    expect(c[0].amount).toBe(24)
    expect(c[1].amount).toBe(23.52)
  })

  it('stops at disposal and clears the asset', () => {
    const a = asset({ disposedOn: '2026-06-10' })
    expect(depreciationCharges(a)).toHaveLength(3)
    const i = input({ fixedAssets: [a] })
    expect(ledgerImbalance(buildLedger(i))).toBe(0)
    // Cost 3,600 was never posted in (no purchase here), so the asset account shows the credit.
    expect(tb(i, '0030')).toBe(-3600)
    expect(tb(i, '0031')).toBe(0)
    expect(tb(i, '7100')).toBe(3600)
    expect(assetPostings(a).filter((p) => p.code === '0031').reduce((s, p) => s + p.amount, 0)).toBe(0)
  })

  it('values an asset at a date', () => {
    const v = assetValue(asset(), '2026-12-31', '2026-01-01')
    expect(v.depreciationToDate).toBe(1000)
    expect(v.netBookValue).toBe(2600)
    expect(v.chargeInPeriod).toBe(1000)
  })

  it('checks the register against the ledger', () => {
    const i = input({ fixedAssets: [asset()] })
    const r = registerAgreement(buildLedger(i), ACCOUNTS, [asset()], '2026-12-31', YE)
    expect(r[0].register).toBe(3600)
    expect(r[0].difference).toBe(-3600)
  })
})

describe('period adjustments', () => {
  it('accrues a cost at the year end and reverses it', () => {
    const adj = { id: 'j1', kind: 'accrual' as const, date: '2026-12-31', accountCode: '6300', amount: 900, description: 'Accountancy', reverse: true }
    const i = input({ adjustments: [adj] })
    expect(ledgerImbalance(buildLedger(i))).toBe(0)
    expect(tb(i, '6300')).toBe(900)
    expect(tb(i, '2300')).toBe(-900)
    expect(tb(i, '2300', '2027-01-01')).toBe(0)
    expect(adjustmentPostings(adj)[2].date).toBe('2027-01-01')
  })

  it('prepays and defers the right way round', () => {
    const pre = adjustmentPostings({ id: 'p', kind: 'prepayment', date: '2026-12-31', accountCode: '6300', amount: 100, description: 'x', reverse: false })
    expect(pre.map((p) => [p.code, p.amount])).toEqual([
      ['6300', -100],
      ['1150', 100],
    ])
    const def = adjustmentPostings({ id: 'd', kind: 'deferred_income', date: '2026-12-31', accountCode: '4000', amount: 100, description: 'x', reverse: false })
    expect(def.map((p) => [p.code, p.amount])).toEqual([
      ['4000', 100],
      ['2310', -100],
    ])
  })
})

describe('corporation tax', () => {
  it('applies the rates and marginal relief', () => {
    expect(corporationTaxFor(40000, 365).tax).toBe(7600)
    expect(corporationTaxFor(300000, 365).tax).toBe(75000)
    expect(corporationTaxFor(100000, 365).tax).toBe(22750)
    expect(corporationTaxFor(-5, 365).tax).toBe(0)
    // A six month period halves the limits.
    expect(corporationTaxFor(40000, 182).rate).toContain('marginal')
  })

  it('works out the year from the ledger with add backs and allowances', () => {
    const i = input({
      invoices: [{ id: 'i', number: '1', date: '2026-06-01', customer: 'A', currency: 'GBP', fxRateToGbp: 1, netGbp: 20000, vatGbp: 0 }],
      fixedAssets: [asset()],
      journals: [
        {
          id: 'j',
          date: '2026-07-01',
          kind: 'manual',
          reference: null,
          description: 'Entertaining',
          lines: [
            { accountCode: '6910', debit: 500, credit: 0, description: null },
            { accountCode: '2500', debit: 0, credit: 500, description: null },
          ],
        },
      ],
    })
    const t = taxComputation({ ledger: buildLedger(i), accounts: ACCOUNTS, assets: [asset()], yearEnd: YE, date: '2026-12-31' })
    expect(t.profitBeforeTax).toBe(18500)
    expect(t.addBack.map((a) => a.amount)).toEqual([1000, 500])
    expect(t.allowances[0].amount).toBe(3600)
    expect(t.taxableProfit).toBe(16400)
    expect(t.tax).toBe(3116)
    expect(t.toBook).toBe(3116)
    expect(taxProvisionLines(t.toBook)[0]).toMatchObject({ accountCode: '8000', debit: 3116 })
  })

  it('is due nine months and a day after the year end', () => {
    expect(taxDueDate('2026-12-31')).toBe('2027-10-01')
    expect(taxDueDate('2027-03-31')).toBe('2028-01-01')
  })
})

describe('input', () => {
  it('parses an asset', () => {
    const r = parseAssetInput({ name: 'Mac', purchase_date: '2026-01-10', cost: '2000', asset_code: '0030' })
    expect(r.ok && r.value.depreciation_code).toBe('0031')
    expect(r.ok && r.value.life_months).toBe(36)
    expect(parseAssetInput({ name: 'Mac', purchase_date: '2026-01-10', cost: '2000', asset_code: '9999' }).ok).toBe(false)
    expect(parseAssetInput({ name: 'Mac', purchase_date: '2026-01-10', cost: '2000', residual: 2000, asset_code: '0030' }).ok).toBe(false)
  })

  it('checks an adjustment goes to the right kind of account', () => {
    const accounts = [
      { code: '6300', type: 'expense', archived: false },
      { code: '4000', type: 'income', archived: false },
    ]
    expect(parseAdjustmentInput({ kind: 'accrual', date: '2026-12-31', account_code: '6300', amount: 5, description: 'x' }, accounts).ok).toBe(true)
    expect(parseAdjustmentInput({ kind: 'accrual', date: '2026-12-31', account_code: '4000', amount: 5, description: 'x' }, accounts).ok).toBe(false)
    expect(parseAdjustmentInput({ kind: 'deferred_income', date: '2026-12-31', account_code: '4000', amount: 5, description: 'x' }, accounts).ok).toBe(true)
  })
})
