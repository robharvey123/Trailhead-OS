// Runs a Books report from the database. Server only.

import type { SupabaseClient } from '@supabase/supabase-js'
import { vatReturn } from '../books'
import { loadBooks, londonToday } from '../data'
import { agedAndForecast } from '../insights'
import { loadLedger, type LedgerContext } from '../ledger-data'
import {
  agedTable,
  balanceSheetReport,
  byPartyReport,
  cashFlowReport,
  directorLoansReport,
  generalLedgerReport,
  profitAndLossReport,
  profitabilityReport,
  trialBalanceReport,
  vatTable,
  withVariance,
} from './build'
import { reportDef } from './catalogue'
import {
  DIMENSIONS,
  describeFilter,
  emptyLookups,
  hasDimensionFilter,
  matchesDimensions,
  tagLedger,
  type Dimension,
  type DimensionFilter,
  type DimensionLookups,
} from './dimensions'
import { loadDimensions, loadTime } from './dimensions-data'
import type { LedgerFilter } from './links'
import { periodColumns, shortDay, type PeriodSpec } from './period'
import type { ReportKey, ReportTable } from './types'

export interface RunOptions {
  spec: PeriodSpec
  filter?: LedgerFilter
  /** Only postings for this client, engagement, project or workstream. */
  dims?: DimensionFilter
  /** What the profitability report groups by. */
  by?: Dimension
  /** Reuse a ledger already loaded, for a workbook with more than one sheet. */
  ctx?: LedgerContext
  lookups?: DimensionLookups
}

export type RunResult =
  | { ok: true; table: ReportTable; ctx: LedgerContext; lookups: DimensionLookups }
  | { ok: false; error: string; ctx: LedgerContext; lookups: DimensionLookups }

export const parseGroupBy = (v: string | undefined): Dimension => ((DIMENSIONS as readonly string[]).includes(v ?? '') ? (v as Dimension) : 'engagement')

/** Reads the general ledger filters from query parameters. */
export function parseLedgerFilter(params: Record<string, string | undefined>): LedgerFilter {
  const clean = (v: string | undefined) => (v ?? '').trim().slice(0, 200) || undefined
  return {
    account: clean(params.account),
    party: clean(params.party),
    type: params.type === 'income' || params.type === 'expense' ? params.type : undefined,
    q: clean(params.q),
  }
}

export async function runReport(supabase: SupabaseClient, key: ReportKey, options: RunOptions): Promise<RunResult> {
  let ctx = options.ctx ?? (await loadLedger(supabase))
  if (!ctx.ready) return { ok: false, error: ctx.error ?? 'Run the ledger migration first', ctx, lookups: emptyLookups() }

  const def = reportDef(key)
  // Tag postings with client, engagement, project and workstream for the
  // reports that use them, then narrow to the filter.
  let lookups = options.lookups ?? emptyLookups()
  const dims = def.dimensions ? options.dims ?? {} : {}
  if (def.dimensions && !options.lookups) {
    const loaded = await loadDimensions(supabase)
    lookups = loaded.lookups
    ctx = { ...ctx, ledger: tagLedger(ctx.ledger, loaded.sources, lookups) }
  }
  const filtered = hasDimensionFilter(dims) ? { ...ctx.ledger, postings: ctx.ledger.postings.filter((p) => matchesDimensions(p, dims)) } : ctx.ledger
  const spec = { ...options.spec, compare: def.compares.includes(options.spec.compare) ? options.spec.compare : 'none' }
  const { main, columns, variance } = periodColumns(spec, ctx.yearEnd)
  const input = { ledger: filtered, accounts: ctx.accounts, yearEnd: ctx.yearEnd }
  const asAtDates = columns.filter((c) => !c.total).map((c) => c.to)
  const asAtLabel = `As at ${shortDay(main.to)}`

  let table: ReportTable
  switch (key) {
    case 'profit-and-loss':
      table = profitAndLossReport(input, columns, main.label)
      break
    case 'balance-sheet':
      table = balanceSheetReport(input, asAtDates, asAtLabel)
      break
    case 'trial-balance':
      table = trialBalanceReport(input, asAtDates, asAtLabel)
      break
    case 'cash-flow':
      table = cashFlowReport(input, columns, main.label)
      break
    case 'general-ledger':
      table = generalLedgerReport(input, main, { ...options.filter, dims }, main.label, lookups)
      break
    case 'income-by-client':
      table = byPartyReport(input, columns, 'income', main.label)
      break
    case 'spend-by-supplier':
      table = byPartyReport(input, columns, 'expense', main.label)
      break
    case 'profitability': {
      const by = options.by ?? 'engagement'
      const time = await loadTime(supabase, main.from, main.to, lookups)
      table = profitabilityReport(input, main, by, lookups, time, dims, main.label)
      break
    }
    case 'director-loans':
      table = directorLoansReport(input, main, main.label)
      break
    case 'aged': {
      const today = londonToday()
      const aged = await agedAndForecast(supabase, ctx, today)
      table = agedTable(aged.debtors, aged.creditors, today)
      break
    }
    case 'vat': {
      const books = await loadBooks(supabase as unknown as Parameters<typeof loadBooks>[0])
      table = vatTable(
        columns.map((c) => vatReturn(books.sales, books.purchases, c.from, c.to)),
        columns,
        main.label,
        ctx.vatRegistered
      )
      break
    }
  }

  // Ledger health that affects every report.
  const suspenseIssues = ctx.ledger.issues.filter((i) => i.kind === 'unconverted' || i.kind === 'unknown_account').length
  if (suspenseIssues > 0 && key !== 'aged' && key !== 'vat') {
    table.warnings.push(`${suspenseIssues} record${suspenseIssues === 1 ? '' : 's'} could not be posted cleanly (no exchange rate or an unknown account). See the Accounts page.`)
  }

  if (hasDimensionFilter(dims)) table.subtitle = `${table.subtitle}, ${describeFilter(dims, lookups)}`
  if (variance) table = withVariance(table)
  return { ok: true, table, ctx, lookups }
}
