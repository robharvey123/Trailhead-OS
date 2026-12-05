import type { CompareKind, PeriodKind } from './period'
import type { ReportKey } from './types'

/**
 * How a report reads its dates:
 * - period: a from and to date, with comparison columns
 * - asAt: balances at the end of the period, with comparison dates
 * - today: as things stand now
 */
export type ReportBasis = 'period' | 'asAt' | 'today'

export interface ReportDef {
  key: ReportKey
  title: string
  description: string
  group: string
  basis: ReportBasis
  defaults: { kind: PeriodKind; compare: CompareKind }
  /** Comparisons this report offers. */
  compares: CompareKind[]
  /** The Excel export adds a month by month sheet. */
  monthlySheet: boolean
  /** Can be narrowed to a client, engagement, project or workstream. */
  dimensions?: boolean
}

const ALL: CompareKind[] = ['none', 'prior', 'year', 'months']

export const REPORTS: ReportDef[] = [
  {
    key: 'profit-and-loss',
    title: 'Profit and loss',
    description: 'Income, costs, gross and net profit by nominal account, with margins.',
    group: 'Financial statements',
    basis: 'period',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ALL,
    monthlySheet: true,
    dimensions: true,
  },
  {
    key: 'balance-sheet',
    title: 'Balance sheet',
    description: 'Assets, liabilities and equity at a date, in the UK small company layout.',
    group: 'Financial statements',
    basis: 'asAt',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ALL,
    monthlySheet: false,
  },
  {
    key: 'cash-flow',
    title: 'Cash flow',
    description: 'Where cash came from and went: operating, investing and financing.',
    group: 'Financial statements',
    basis: 'period',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ALL,
    monthlySheet: true,
  },
  {
    key: 'trial-balance',
    title: 'Trial balance',
    description: 'Every account’s balance at a date, debits against credits.',
    group: 'Financial statements',
    basis: 'asAt',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ALL,
    monthlySheet: false,
  },
  {
    key: 'income-by-client',
    title: 'Income by client',
    description: 'Sales net of VAT for each client, with their share of the total.',
    group: 'Analysis',
    basis: 'period',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ALL,
    monthlySheet: true,
    dimensions: true,
  },
  {
    key: 'spend-by-supplier',
    title: 'Spend by supplier',
    description: 'Costs for each supplier or merchant, biggest first.',
    group: 'Analysis',
    basis: 'period',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ALL,
    monthlySheet: true,
    dimensions: true,
  },
  {
    key: 'profitability',
    title: 'Profit by client, engagement or project',
    description: 'Income, costs, margin and hours for each client, engagement, project or workstream.',
    group: 'Analysis',
    basis: 'period',
    defaults: { kind: 'ytd', compare: 'none' },
    compares: ['none'],
    monthlySheet: false,
    dimensions: true,
  },
  {
    key: 'general-ledger',
    title: 'General ledger',
    description: 'Every posting in a period, filterable by account, party or words.',
    group: 'Analysis',
    basis: 'period',
    defaults: { kind: 'month', compare: 'none' },
    compares: ['none'],
    monthlySheet: false,
    dimensions: true,
  },
  {
    key: 'aged',
    title: 'Aged debtors and creditors',
    description: 'Unpaid invoices and bills by how far past due they are.',
    group: 'Tax, directors and balances',
    basis: 'today',
    defaults: { kind: 'month', compare: 'none' },
    compares: ['none'],
    monthlySheet: false,
  },
  {
    key: 'vat',
    title: 'VAT summary',
    description: 'The nine VAT boxes for any period, side by side with another.',
    group: 'Tax, directors and balances',
    basis: 'period',
    defaults: { kind: 'quarter', compare: 'none' },
    compares: ALL,
    monthlySheet: false,
  },
  {
    key: 'director-loans',
    title: 'Director loan accounts',
    description: 'Each director’s loan: opening, taken out, repaid, closing and s455 exposure.',
    group: 'Tax, directors and balances',
    basis: 'period',
    defaults: { kind: 'fy', compare: 'none' },
    compares: ['none'],
    monthlySheet: false,
  },
]

export const reportDef = (key: ReportKey): ReportDef => REPORTS.find((r) => r.key === key) as ReportDef
