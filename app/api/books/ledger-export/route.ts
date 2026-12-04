import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { loadLedger } from '@/lib/books/ledger-data'
import { buildLedgerXlsx } from '@/lib/books/ledger-xlsx'
import { getCompanySettings } from '@/lib/company-settings'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/** Trial balance, balance sheet and nominal ledger as an Excel workbook. */
export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const profile = await getCurrentProfile(supabase)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!roleIsAdmin(profile.role)) return NextResponse.json({ error: 'Admins only' }, { status: 403 })

    const param = new URL(request.url).searchParams.get('date') ?? ''
    const asAt = /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : londonToday()
    const [ctx, settings] = await Promise.all([loadLedger(supabase as unknown as SupabaseClient), getCompanySettings(supabase)])
    if (!ctx.ready) return NextResponse.json({ error: 'Run the ledger migration first' }, { status: 400 })

    const file = await buildLedgerXlsx({
      ledger: ctx.ledger,
      accounts: ctx.accounts,
      asAt,
      yearEnd: ctx.yearEnd,
      companyName: settings.company_name || 'Trailhead Holdings Ltd',
    })
    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="trailhead-ledger-${asAt}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not build the export' }, { status: 500 })
  }
}
