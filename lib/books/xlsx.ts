import ExcelJS from 'exceljs'
import { BRAND_ARGB } from '@/lib/pdf/brand'
import { VAT_CODE_LABELS, VAT_REGISTRATION_THRESHOLD, profitAndLoss, thresholdTracker, vatReturn } from './books'
import type { BooksData } from './data'
import type { LedgerProfitAndLoss } from './ledger'
import type { MonthRow } from './series'

export interface BankExportRow {
  occurred_at: string
  direction: 'in' | 'out'
  amount: number
  fee: number
  currency: string
  description: string | null
  reference: string | null
  state: string | null
  internal: boolean
  review_status: string
}

const MONEY = '#,##0.00;[Red]-#,##0.00'

function header(sheet: ExcelJS.Worksheet, titles: string[], widths: number[]) {
  sheet.columns = widths.map((width) => ({ width }))
  const row = sheet.addRow(titles)
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND_ARGB.navy } }
  })
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
}

function money(sheet: ExcelJS.Worksheet, columns: number[]) {
  for (const c of columns) sheet.getColumn(c).numFmt = MONEY
}

function total(sheet: ExcelJS.Worksheet, label: string, columns: number[], firstRow: number, lastRow: number) {
  if (lastRow < firstRow) return
  const row = sheet.addRow([label])
  for (const c of columns) {
    const letter = sheet.getColumn(c).letter
    row.getCell(c).value = { formula: `SUM(${letter}${firstRow}:${letter}${lastRow})` }
  }
  row.font = { bold: true }
}

/** The workbook an accountant needs for a period: summary, sales, purchases,
 * VAT boxes, the bank lines and the assumptions behind the figures. */
export async function buildBooksXlsx(input: {
  books: BooksData
  bank: BankExportRow[]
  from: string
  to: string
  today: string
  companyName: string
  vatRegistered: boolean
  /** The ledger's profit and loss. When given, the summary uses it (the figures Books shows). */
  ledger?: { pnl: LedgerProfitAndLoss; months: MonthRow[] }
}): Promise<Buffer> {
  const { books, bank, from, to, today, companyName, vatRegistered, ledger } = input
  const inPeriod = (date: string) => date >= from && date <= to
  const sales = books.sales.filter((s) => inPeriod(s.date))
  const purchases = books.purchases.filter((p) => inPeriod(p.date))
  const pnl = profitAndLoss(books.sales, books.purchases, from, to, { vatRegistered })
  const ret = vatReturn(books.sales, books.purchases, from, to)
  const tracker = thresholdTracker(books.sales, today)

  const wb = new ExcelJS.Workbook()
  wb.creator = companyName

  // ── Summary ──
  const s = wb.addWorksheet('Summary')
  header(s, ['Profit and loss', 'GBP'], [44, 18])
  money(s, [2])
  s.addRow(['Company', companyName])
  s.addRow(['Period', `${from} to ${to}`])
  s.addRow([])
  if (ledger) {
    for (const sec of ledger.pnl.sections) {
      s.addRow([sec.label]).font = { bold: true }
      for (const line of sec.lines) s.addRow([`${line.code} ${line.name}`, line.amount])
      s.addRow([`Total ${sec.label.toLowerCase()}`, sec.total]).font = { bold: true }
      s.addRow([])
    }
    s.addRow(['Total income', ledger.pnl.income]).font = { bold: true }
    s.addRow(['Total costs', ledger.pnl.costs]).font = { bold: true }
    s.addRow(['Profit', ledger.pnl.profit]).font = { bold: true }
  } else {
    s.addRow(['Income']).font = { bold: true }
    for (const line of pnl.income) s.addRow([line.label, line.amount])
    s.addRow(['Total income', pnl.totalIncome]).font = { bold: true }
    s.addRow([])
    s.addRow(['Costs']).font = { bold: true }
    for (const line of pnl.costs) s.addRow([line.label, line.amount])
    s.addRow(['Total costs', pnl.totalCosts]).font = { bold: true }
    s.addRow([])
    s.addRow(['Profit before tax', pnl.profit]).font = { bold: true }
  }
  s.addRow([])
  s.addRow(['Month', 'Income', 'Costs', 'Profit']).font = { bold: true }
  s.getColumn(3).width = 18
  s.getColumn(4).width = 18
  money(s, [3, 4])
  for (const m of ledger?.months ?? pnl.months) s.addRow([m.month, m.income, m.costs, m.profit])

  // ── Sales ──
  const sa = wb.addWorksheet('Sales')
  header(
    sa,
    ['Date', 'Invoice', 'Customer', 'Country', 'Status', 'Workstream', 'Currency', 'Net', 'VAT', 'Rate to GBP', 'Net GBP', 'VAT GBP', 'VAT rate %', 'VAT treatment'],
    [12, 12, 30, 16, 12, 20, 10, 14, 12, 12, 14, 12, 11, 30]
  )
  money(sa, [8, 9, 11, 12])
  sa.getColumn(10).numFmt = '0.000000'
  for (const r of sales) {
    sa.addRow([r.date, r.number, r.customer, r.country ?? '', r.status, r.group, r.currency, r.net, r.vat, r.fxRateToGbp, r.netGbp, r.vatGbp, r.vatRate, VAT_CODE_LABELS[r.code] + (r.codeInferred ? ' (automatic)' : '')])
  }
  total(sa, 'Total', [11, 12], 2, sales.length + 1)

  // ── Purchases ──
  const pu = wb.addWorksheet('Purchases')
  header(
    pu,
    ['Date', 'Description', 'Category', 'Gross GBP', 'VAT GBP', 'Net GBP', 'VAT treatment', 'Tax deductible', 'Receipt'],
    [12, 44, 16, 14, 12, 14, 30, 14, 10]
  )
  money(pu, [4, 5, 6])
  purchases.forEach((r, i) => {
    const row = pu.addRow([r.date, r.description, r.category, r.grossGbp, r.vatGbp, null, r.code ? VAT_CODE_LABELS[r.code] : 'Not set', r.taxDeductible ? 'Yes' : 'No', r.hasReceipt ? 'Yes' : 'No'])
    row.getCell(6).value = { formula: `D${i + 2}-E${i + 2}` }
  })
  total(pu, 'Total', [4, 5, 6], 2, purchases.length + 1)

  // ── VAT ──
  const v = wb.addWorksheet('VAT')
  header(v, ['Box', 'What it is', 'GBP'], [8, 44, 18])
  money(v, [3])
  v.addRow([1, 'VAT due on sales', ret.box1])
  v.addRow([2, 'VAT due on EU acquisitions', ret.box2])
  v.addRow([3, 'Total VAT due', { formula: 'C2+C3', result: ret.box3 }])
  v.addRow([4, 'VAT reclaimed on purchases', ret.box4])
  v.addRow([5, 'Net VAT (positive is payable)', { formula: 'C4-C5', result: ret.box5 }])
  v.addRow([6, 'Total sales, excluding VAT', ret.box6])
  v.addRow([7, 'Total purchases, excluding VAT', ret.box7])
  v.addRow([8, 'Goods supplied to the EU', ret.box8])
  v.addRow([9, 'Goods acquired from the EU', ret.box9])
  v.addRow([])
  v.addRow(['', 'Treatment', 'Sales net', 'Sales VAT', 'Purchases net', 'Purchases VAT']).font = { bold: true }
  for (const c of [4, 5, 6]) {
    v.getColumn(c).width = 16
    v.getColumn(c).numFmt = MONEY
  }
  for (const c of ret.byCode) v.addRow(['', VAT_CODE_LABELS[c.code], c.salesNet, c.salesVat, c.purchasesNet, c.purchasesVat])

  // ── Bank ──
  const b = wb.addWorksheet('Bank')
  header(b, ['Date', 'Direction', 'Amount', 'Fee', 'Currency', 'Description', 'Reference', 'State', 'Internal', 'Review'], [20, 10, 14, 10, 10, 40, 28, 12, 10, 12])
  money(b, [3, 4])
  for (const r of bank) {
    b.addRow([r.occurred_at.slice(0, 16).replace('T', ' '), r.direction === 'in' ? 'In' : 'Out', r.direction === 'in' ? r.amount : -r.amount, r.fee, r.currency, r.description ?? '', r.reference ?? '', r.state ?? '', r.internal ? 'Yes' : 'No', r.review_status])
  }

  // ── Assumptions ──
  const a = wb.addWorksheet('Assumptions')
  header(a, ['Assumption', 'Value'], [44, 80])
  a.addRow(['Basis', 'Accrual. Sales count on the invoice date, expenses on the expense date.'])
  a.addRow(['Sales included', 'Invoices that are sent, part paid, paid or overdue. Drafts and cancelled invoices are left out.'])
  a.addRow(['Currency', 'GBP. Foreign invoices use the exchange rate saved on the invoice.'])
  a.addRow(['VAT registered', vatRegistered ? 'Yes. Costs on the summary exclude reclaimable VAT.' : 'No. Costs on the summary include VAT, and the VAT tab is indicative only.'])
  a.addRow(['VAT treatment marked automatic', 'Worked out from the invoice VAT rate and the customer country. Customers outside the UK are treated as outside the scope of UK VAT.'])
  a.addRow(['Expenses with VAT treatment not set', 'Counted in purchases at the gross amount, with no VAT reclaimed.'])
  a.addRow(['Reverse charge purchases', 'VAT at 20% of the amount is added to box 1 and box 4, and the amount to boxes 6 and 7.'])
  a.addRow(['VAT registration threshold', VAT_REGISTRATION_THRESHOLD])
  a.addRow([`Taxable sales, 12 months to ${today.slice(0, 7)}`, tracker.rolling])
  a.addRow(['Expenses in other currencies left out', books.unconverted.filter((u) => inPeriod(u.date)).length])
  a.addRow(['Bank tab', 'Every Revolut line dated in the period, as synced. Internal transfers and exchanges are marked.'])
  a.getColumn(2).alignment = { wrapText: true, vertical: 'top' }

  return Buffer.from(await wb.xlsx.writeBuffer())
}
