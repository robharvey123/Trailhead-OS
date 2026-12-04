// Year end pack sheets: profit and loss, fixed asset register, period
// adjustments, corporation tax computation, aged debtors and creditors.

import type ExcelJS from 'exceljs'
import { AGE_BUCKETS, type AgedReport } from './bills'
import { ledgerProfitAndLoss, type Ledger, type LedgerAccount } from './ledger'
import { XLSX_MONEY, header } from './ledger-xlsx'
import { ADJUSTMENT_LABELS, assetValue, type FixedAsset, type PeriodAdjustment, type TaxComputation } from './year-end'

export function yearEndSheets(input: {
  ledger: Ledger
  accounts: LedgerAccount[]
  from: string
  to: string
  assets: FixedAsset[]
  adjustments: PeriodAdjustment[]
  tax: TaxComputation
  debtors: AgedReport
  creditors: AgedReport
}): (wb: ExcelJS.Workbook) => void {
  return (wb) => {
    const pnl = ledgerProfitAndLoss(input.ledger, input.accounts, input.from, input.to)
    const p = wb.addWorksheet('Profit and loss')
    header(p, ['Line', 'Amount'], [50, 16])
    for (const s of pnl.sections) {
      p.addRow([s.label]).font = { bold: true }
      for (const l of s.lines) p.addRow([`${l.code} ${l.name}`, l.amount])
      p.addRow([`Total ${s.label.toLowerCase()}`, s.total]).font = { bold: true }
    }
    p.addRow(['Income', pnl.income]).font = { bold: true }
    p.addRow(['Costs', pnl.costs]).font = { bold: true }
    p.addRow([`Profit for ${input.from} to ${input.to}`, pnl.profit]).font = { bold: true }
    p.getColumn(2).numFmt = XLSX_MONEY

    const fa = wb.addWorksheet('Fixed assets')
    header(fa, ['Asset', 'Bought', 'Account', 'Method', 'Cost', 'Charge this year', 'Depreciation to date', 'Net book value', 'Disposed'], [34, 12, 10, 22, 14, 16, 18, 16, 12])
    for (const a of input.assets) {
      const v = assetValue(a, input.to, input.from)
      fa.addRow([
        a.name,
        a.purchaseDate,
        a.assetCode,
        a.method === 'straight_line' ? `Straight line, ${a.lifeMonths} months` : `Reducing balance, ${a.ratePercent}%`,
        a.cost,
        v.chargeInPeriod,
        v.depreciationToDate,
        v.netBookValue,
        a.disposedOn ?? '',
      ])
    }
    for (const c of [5, 6, 7, 8]) fa.getColumn(c).numFmt = XLSX_MONEY

    const adj = wb.addWorksheet('Accruals and prepayments')
    header(adj, ['Date', 'Kind', 'Account', 'Description', 'Amount', 'Reverses'], [12, 44, 10, 44, 14, 10])
    for (const a of input.adjustments.filter((x) => x.date >= input.from && x.date <= input.to)) {
      adj.addRow([a.date, ADJUSTMENT_LABELS[a.kind], a.accountCode, a.description, a.amount, a.reverse ? 'Yes' : 'No'])
    }
    adj.getColumn(5).numFmt = XLSX_MONEY

    const t = input.tax
    const ct = wb.addWorksheet('Corporation tax')
    header(ct, ['Line', 'Amount'], [60, 16])
    ct.addRow([`Period ${t.from} to ${t.to} (${t.days} days)`])
    ct.addRow(['Profit before tax', t.profitBeforeTax])
    for (const a of t.addBack) ct.addRow([`Add: ${a.label}`, a.amount])
    for (const a of t.allowances) ct.addRow([`Less: ${a.label}`, -a.amount])
    ct.addRow(['Taxable profit', t.taxableProfit]).font = { bold: true }
    ct.addRow([t.rate, t.tax]).font = { bold: true }
    ct.addRow(['Already charged in the books', t.booked])
    ct.addRow(['Estimate only. Losses brought forward, balancing charges and other adjustments are for the accountant.'])
    ct.getColumn(2).numFmt = XLSX_MONEY

    for (const [name, report] of [
      ['Aged debtors', input.debtors],
      ['Aged creditors', input.creditors],
    ] as const) {
      const s = wb.addWorksheet(name)
      header(s, ['Name', ...AGE_BUCKETS.map((b) => b.label), 'Total'], [34, 14, 14, 14, 14, 14, 14])
      for (const party of report.parties) s.addRow([party.party, ...AGE_BUCKETS.map((b) => party.buckets[b.key]), party.total])
      s.addRow(['Total', ...AGE_BUCKETS.map((b) => report.totals[b.key]), report.total]).font = { bold: true }
      for (let c = 2; c <= 7; c++) s.getColumn(c).numFmt = XLSX_MONEY
    }
  }
}
