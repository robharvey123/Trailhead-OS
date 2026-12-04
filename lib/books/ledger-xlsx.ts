import ExcelJS from 'exceljs'
import { BRAND_ARGB } from '@/lib/pdf/brand'
import { ACCOUNT_TYPE_LABELS, SUBTYPE_LABELS, balanceSheet, financialYear, trialBalance, type Ledger, type LedgerAccount, type YearEnd } from './ledger'

const MONEY = '#,##0.00;[Red]-#,##0.00'

export const XLSX_MONEY = MONEY

export function header(sheet: ExcelJS.Worksheet, titles: string[], widths: number[]) {
  sheet.columns = widths.map((width) => ({ width }))
  const row = sheet.addRow(titles)
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND_ARGB.navy } }
  })
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
}

/**
 * The year end pack for an accountant: trial balance, balance sheet, every
 * posting in the financial year (the nominal ledger) and the chart of accounts.
 */
export async function buildLedgerXlsx(input: {
  ledger: Ledger
  accounts: LedgerAccount[]
  asAt: string
  yearEnd: YearEnd
  companyName: string
  /** More sheets for the year end pack, added before the notes. */
  extraSheets?: (wb: ExcelJS.Workbook) => void
  /** More lines for the notes sheet. */
  extraNotes?: string[]
}): Promise<Buffer> {
  const { ledger, accounts, asAt, yearEnd } = input
  const fy = financialYear(asAt, yearEnd)
  const wb = new ExcelJS.Workbook()
  wb.creator = input.companyName

  // Trial balance, with SUM formulas so the accountant can see it balance.
  const tbSheet = wb.addWorksheet('Trial balance')
  header(tbSheet, ['Code', 'Account', 'Type', 'Debit', 'Credit'], [10, 40, 18, 16, 16])
  const tb = trialBalance(ledger, accounts, asAt, yearEnd)
  for (const b of tb) {
    tbSheet.addRow([b.account.code, b.account.name, ACCOUNT_TYPE_LABELS[b.account.type], b.balance > 0 ? b.balance : null, b.balance < 0 ? -b.balance : null])
  }
  const last = tb.length + 1
  const totals = tbSheet.addRow(['', `Total at ${asAt}`, '', { formula: `SUM(D2:D${last})` }, { formula: `SUM(E2:E${last})` }])
  totals.font = { bold: true }
  tbSheet.getColumn(4).numFmt = MONEY
  tbSheet.getColumn(5).numFmt = MONEY

  // Balance sheet.
  const bs = balanceSheet(ledger, accounts, asAt, yearEnd)
  const bsSheet = wb.addWorksheet('Balance sheet')
  header(bsSheet, ['Line', 'Amount'], [50, 16])
  for (const section of [bs.fixedAssets, bs.currentAssets, bs.currentLiabilities]) {
    if (section.lines.length === 0) continue
    bsSheet.addRow([section.label]).font = { bold: true }
    for (const l of section.lines) bsSheet.addRow([`${l.code} ${l.name}`, l.amount])
    bsSheet.addRow([`Total ${section.label.toLowerCase()}`, section.total]).font = { bold: true }
  }
  bsSheet.addRow(['Net current assets', bs.netCurrentAssets]).font = { bold: true }
  bsSheet.addRow(['Net assets', bs.netAssets]).font = { bold: true }
  bsSheet.addRow([bs.equity.label]).font = { bold: true }
  for (const l of bs.equity.lines) bsSheet.addRow([`${l.code} ${l.name}`, l.amount])
  bsSheet.addRow([`Profit for the year from ${fy.start}`, bs.profitForYear])
  bsSheet.addRow(['Total equity', bs.totalEquity]).font = { bold: true }
  bsSheet.getColumn(2).numFmt = MONEY

  // Nominal ledger for the financial year.
  const nl = wb.addWorksheet('Nominal ledger')
  header(nl, ['Date', 'Code', 'Account', 'Source', 'Description', 'Debit', 'Credit'], [12, 8, 32, 12, 50, 14, 14])
  const names = new Map(accounts.map((a) => [a.code, a.name]))
  const postings = ledger.postings.filter((p) => p.date >= fy.start && p.date <= asAt).sort((a, b) => a.code.localeCompare(b.code) || a.date.localeCompare(b.date))
  for (const p of postings) {
    nl.addRow([p.date, p.code, names.get(p.code) ?? '', p.source.kind, p.description, p.amount > 0 ? p.amount : null, p.amount < 0 ? -p.amount : null])
  }
  nl.getColumn(6).numFmt = MONEY
  nl.getColumn(7).numFmt = MONEY
  nl.autoFilter = { from: 'A1', to: 'G1' }

  // Chart of accounts.
  const coa = wb.addWorksheet('Chart of accounts')
  header(coa, ['Code', 'Account', 'Type', 'Group', 'Archived'], [10, 40, 14, 30, 10])
  for (const a of accounts) coa.addRow([a.code, a.name, ACCOUNT_TYPE_LABELS[a.type], SUBTYPE_LABELS[a.subtype] ?? a.subtype, a.archived ? 'Yes' : ''])

  input.extraSheets?.(wb)

  // How it is worked out.
  const notes = wb.addWorksheet('Notes')
  notes.columns = [{ width: 110 }]
  for (const line of [
    `${input.companyName}. Ledger at ${asAt}. Financial year ${fy.start} to ${fy.end}.`,
    'Accrual basis. Sales post to Trade debtors on the invoice date; payments clear the debtor on the day the money arrived.',
    'Expenses paid from the bank credit that bank account. Expenses not linked to a bank line are taken as paid personally and credit the director’s loan account.',
    'Bank lines that are not an invoice payment or an expense post to the account they are explained to, or to Suspense (9999) until explained.',
    'Currency exchanges and transfers between own accounts go through 1290, which nets to nil when both sides are present.',
    'Foreign currency is converted at the rate of the exchange, or the invoice rate. Any balance left when a currency account is back to nil is a currency gain or loss (6950).',
    'Income and costs from earlier financial years are rolled into Retained earnings (3100).',
    ...(input.extraNotes ?? []),
  ]) {
    notes.addRow([line])
  }

  return Buffer.from(await wb.xlsx.writeBuffer())
}
