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
  trialBalanceReport,
  vatTable,
  withVariance,
} from './build'
import { reportDef } from './catalogue'
import type { LedgerFilter } from './links'
import { periodColumns, shortDay, type PeriodSpec } from './period'
import type { ReportKey, ReportTable } from './types'

export interface RunOptions {
  spec: PeriodSpec
  filter?: LedgerFilter
  /** Reuse a ledger already loaded, for a workbook with more than one sheet. */
  ctx?: LedgerContext
}

export type RunResult = { ok: true; table: ReportTable; ctx: LedgerContext } | { ok: false; error: string; ctx: LedgerContext }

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
  const ctx = options.ctx ?? (await loadLedger(supabase))
  if (!ctx.ready) return { ok: false, error: ctx.error ?? 'Run the ledger migration first', ctx }

  const def = reportDef(key)
  const spec = { ...options.spec, compare: def.compares.includes(options.spec.compare) ? options.spec.compare : 'none' }
  const { main, columns, variance } = periodColumns(spec, ctx.yearEnd)
  const input = { ledger: ctx.ledger, accounts: ctx.accounts, yearEnd: ctx.yearEnd }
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
      table = generalLedgerReport(input, main, options.filter ?? {}, main.label)
      break
    case 'income-by-client':
      table = byPartyReport(input, columns, 'income', main.label)
      break
    case 'spend-by-supplier':
      table = byPartyReport(input, columns, 'expense', main.label)
      break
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

  if (variance) table = withVariance(table)
  return { ok: true, table, ctx }
}
