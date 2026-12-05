import type { Cell, ColumnFormat, ReportRow } from './types'

const money = (n: number) => {
  const s = Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n < 0 ? `(${s})` : s
}
const pct = (n: number) => `${(n * 100).toFixed(1)}%`
const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** A report cell as text: money with negatives in brackets, percentages to one place. */
export function formatCell(c: Cell, format: ColumnFormat, row?: Pick<ReportRow, 'format'>): string {
  if (c === null || c === '') return ''
  if (typeof c === 'string') return format === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(c) ? dateFmt.format(new Date(`${c}T00:00:00Z`)) : c
  if (format === 'pct' || (row?.format === 'pct' && format === 'money')) return pct(c)
  if (format === 'money') return money(c)
  if (format === 'number') return c.toLocaleString('en-GB', { maximumFractionDigits: 2 })
  return String(c)
}
