// The shape every Books report comes out in, so one page, one Excel writer and
// one PDF writer can show them all.

import type { Posting, PostingDims } from '../ledger'
import type { Range } from './period'

export const REPORT_KEYS = [
  'profit-and-loss',
  'balance-sheet',
  'cash-flow',
  'trial-balance',
  'general-ledger',
  'income-by-client',
  'spend-by-supplier',
  'aged',
  'vat',
  'director-loans',
  'profitability',
] as const
export type ReportKey = (typeof REPORT_KEYS)[number]

export const isReportKey = (v: unknown): v is ReportKey => typeof v === 'string' && (REPORT_KEYS as readonly string[]).includes(v)

export type Cell = number | string | null

export type ColumnFormat = 'money' | 'pct' | 'text' | 'date' | 'number'

export interface ReportColumn {
  label: string
  /** A second line under the label, such as the dates. */
  sub?: string
  format: ColumnFormat
  /** The period behind a value column, for drilling down. */
  range?: Range
}

export type RowKind = 'heading' | 'line' | 'subtotal' | 'total' | 'spacer'

export interface ReportRow {
  kind: RowKind
  label: string
  /** Nominal code, shown in its own column in Excel. */
  code?: string
  cells: Cell[]
  /** A link for each cell to what is behind it. */
  hrefs?: Array<string | null>
  /** The row's link, on its label. */
  href?: string
  /** Shows every money cell in this row as a percentage instead. */
  format?: 'pct'
  /** The record behind the row can be tagged to a client, engagement or project. */
  tag?: { kind: 'invoice' | 'expense' | 'bill' | 'bank'; id: string; dims: PostingDims }
}

export interface ReportTable {
  key: ReportKey
  title: string
  /** The period or date, in words. */
  subtitle: string
  columns: ReportColumn[]
  rows: ReportRow[]
  /** How the figures are worked out. Shown under the table and on the Excel cover. */
  notes: string[]
  /** Things that make the figures less reliable, such as unexplained bank lines. */
  warnings: string[]
  /** The postings behind the report, for the Excel detail sheet. */
  detail?: Posting[]
}
