// Any Books report as an Excel workbook: a cover, the report, a month by
// month sheet where it helps, and the postings behind it.

import ExcelJS from 'exceljs'
import { BRAND_ARGB } from '@/lib/pdf/brand'
import type { LedgerAccount } from '../ledger'
import { XLSX_MONEY, header } from '../ledger-xlsx'
import { SOURCE_LABEL } from './links'
import type { ReportTable } from './types'

const PCT = '0.0%;[Red]-0.0%'

function sheetName(name: string): string {
  return name.replace(/[[\]*?/\\:]/g, ' ').slice(0, 31)
}

/** Writes a report table to a sheet. Numbers stay numbers; totals use SUM where the rows above add up to them. */
function writeTable(wb: ExcelJS.Workbook, name: string, table: ReportTable) {
  const sheet = wb.addWorksheet(sheetName(name))
  const hasCodes = table.rows.some((r) => r.code)
  const lead = hasCodes ? ['Code', 'Line'] : ['Line']
  const titles = [...lead, ...table.columns.map((c) => (c.sub && !c.sub.startsWith('As at') ? `${c.label} (${c.sub})` : c.label))]
  header(sheet, titles, [...(hasCodes ? [10] : []), 48, ...table.columns.map((c) => (c.format === 'text' ? 28 : c.format === 'date' ? 12 : 16))])
  const offset = lead.length

  for (const row of table.rows) {
    if (row.kind === 'spacer') {
      sheet.addRow([])
      continue
    }
    const values = [...(hasCodes ? [row.code ?? ''] : []), row.label, ...row.cells.map((c) => (c === null ? null : c))]
    const added = sheet.addRow(values)
    if (row.kind === 'heading') added.font = { bold: true, color: { argb: BRAND_ARGB.navy } }
    if (row.kind === 'subtotal' || row.kind === 'total') added.font = { bold: true }
    if (row.kind === 'total') {
      added.eachCell((cell) => {
        cell.border = { top: { style: 'thin' } }
      })
    }
    table.columns.forEach((col, i) => {
      const cell = added.getCell(offset + i + 1)
      const pct = col.format === 'pct' || (row.format === 'pct' && col.format === 'money')
      if (pct) cell.numFmt = PCT
      else if (col.format === 'money') cell.numFmt = XLSX_MONEY
      else if (col.format === 'number') cell.numFmt = '#,##0.00'
    })
  }
  return sheet
}

function writeCover(wb: ExcelJS.Workbook, table: ReportTable, companyName: string, generatedAt: string) {
  const cover = wb.addWorksheet('Cover')
  cover.columns = [{ width: 24 }, { width: 90 }]
  const title = cover.addRow([companyName])
  title.font = { bold: true, size: 16, color: { argb: BRAND_ARGB.navy } }
  cover.addRow([table.title]).font = { bold: true, size: 13 }
  cover.addRow([table.subtitle])
  cover.addRow([])
  cover.addRow(['Generated', generatedAt])
  cover.addRow(['Currency', 'GBP'])
  cover.addRow(['Sheets', ''])
  cover.addRow([])
  if (table.warnings.length > 0) {
    cover.addRow(['Check']).font = { bold: true, color: { argb: 'FFB45309' } }
    for (const w of table.warnings) cover.addRow(['', w])
    cover.addRow([])
  }
  cover.addRow(['How it is worked out']).font = { bold: true }
  for (const n of table.notes) cover.addRow(['', n])
  cover.getColumn(2).alignment = { wrapText: true, vertical: 'top' }
  return cover
}

function writeDetail(wb: ExcelJS.Workbook, table: ReportTable, accounts: LedgerAccount[]) {
  if (!table.detail || table.detail.length === 0) return
  const names = new Map(accounts.map((a) => [a.code, a.name]))
  const sheet = wb.addWorksheet('Postings')
  header(sheet, ['Date', 'Code', 'Account', 'Source', 'Party', 'Description', 'Debit', 'Credit', 'Net'], [12, 8, 30, 12, 28, 50, 14, 14, 14])
  const sorted = [...table.detail].sort((a, b) => a.date.localeCompare(b.date) || a.code.localeCompare(b.code))
  for (const p of sorted) {
    sheet.addRow([
      p.date,
      p.code,
      names.get(p.code) ?? '',
      SOURCE_LABEL[p.source.kind],
      p.party ?? '',
      p.description,
      p.amount > 0 ? p.amount : null,
      p.amount < 0 ? -p.amount : null,
      p.amount,
    ])
  }
  const last = sorted.length + 1
  const totals = sheet.addRow(['', '', '', '', '', 'Total', { formula: `SUM(G2:G${last})` }, { formula: `SUM(H2:H${last})` }, { formula: `SUM(I2:I${last})` }])
  totals.font = { bold: true }
  for (const c of [7, 8, 9]) sheet.getColumn(c).numFmt = XLSX_MONEY
  sheet.autoFilter = { from: 'A1', to: 'I1' }
}

export async function buildReportXlsx(input: {
  table: ReportTable
  /** The same report month by month, for a second sheet. */
  monthly?: ReportTable | null
  accounts: LedgerAccount[]
  companyName: string
  generatedAt: string
}): Promise<Buffer> {
  const { table } = input
  const wb = new ExcelJS.Workbook()
  wb.creator = input.companyName
  const cover = writeCover(wb, table, input.companyName, input.generatedAt)
  writeTable(wb, table.title, table)
  if (input.monthly) writeTable(wb, 'Month by month', input.monthly)
  writeDetail(wb, table, input.accounts)

  // List the sheets on the cover now they exist.
  const sheetsRow = cover.getRow(7)
  sheetsRow.getCell(2).value = wb.worksheets.map((s) => s.name).join(', ')
  return Buffer.from(await wb.xlsx.writeBuffer())
}
