import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { periodRange } from '@/lib/books/books'
import { loadBooks, londonToday } from '@/lib/books/data'
import { buildBooksXlsx, type BankExportRow } from '@/lib/books/xlsx'
import { ledgerProfitAndLoss } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { monthlyProfit } from '@/lib/books/series'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getCompanySettings } from '@/lib/company-settings'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const DATE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const profile = await getCurrentProfile(supabase)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!roleIsAdmin(profile.role)) return NextResponse.json({ error: 'Admins only' }, { status: 403 })

    const today = londonToday()
    const params = new URL(request.url).searchParams
    const fallback = periodRange(undefined, today)
    const from = DATE.test(params.get('from') ?? '') ? params.get('from')! : fallback.from
    const to = DATE.test(params.get('to') ?? '') ? params.get('to')! : fallback.to
    if (from > to) return NextResponse.json({ error: 'from must be on or before to' }, { status: 400 })

    const [books, settings, bankRes, ledgerCtx] = await Promise.all([
      loadBooks(supabase),
      getCompanySettings(supabase),
      supabase
        .from('bank_transactions')
        .select('occurred_at, direction, amount, fee, currency, description, reference, state, internal, review_status')
        .gte('occurred_at', `${from}T00:00:00Z`)
        .lte('occurred_at', `${to}T23:59:59Z`)
        .order('occurred_at', { ascending: true })
        .limit(10000),
      loadLedger(supabase as unknown as SupabaseClient),
    ])

    const file = await buildBooksXlsx({
      books,
      // The bank feed is optional: the export still works without it.
      bank: (bankRes.data ?? []) as BankExportRow[],
      from,
      to,
      today,
      companyName: settings.company_name || 'Trailhead Holdings Ltd',
      vatRegistered: settings.vat_registered,
      // The summary uses the ledger, so it matches Books and Reports.
      ledger: ledgerCtx.ready
        ? {
            pnl: ledgerProfitAndLoss(ledgerCtx.ledger, ledgerCtx.accounts, from, to),
            months: monthlyProfit(ledgerCtx.ledger, ledgerCtx.accounts, from, to).filter((m) => m.income !== 0 || m.costs !== 0),
          }
        : undefined,
    })

    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="trailhead-books-${from}-to-${to}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not build the export' }, { status: 500 })
  }
}
