import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { reportDef } from '@/lib/books/reports/catalogue'
import { mainRange, parsePeriodSpec } from '@/lib/books/reports/period'
import { renderReportPdf } from '@/lib/books/reports/pdf'
import { parseDimensionFilter } from '@/lib/books/reports/dimensions'
import { parseGroupBy, parseLedgerFilter, runReport } from '@/lib/books/reports/run'
import { isReportKey } from '@/lib/books/reports/types'
import { buildReportXlsx } from '@/lib/books/reports/xlsx'
import { monthsBetween } from '@/lib/books/series'
import { getCompanySettings } from '@/lib/company-settings'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const stamp = () =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }).format(new Date())

/** A Books report as JSON, Excel (?format=xlsx) or PDF (?format=pdf). Takes the same query as the report page. */
export async function GET(request: Request, { params }: { params: Promise<{ report: string }> }) {
  try {
    const supabase = await createClient()
    const profile = await getCurrentProfile(supabase)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!roleIsAdmin(profile.role)) return NextResponse.json({ error: 'Admins only' }, { status: 403 })

    const { report } = await params
    if (!isReportKey(report)) return NextResponse.json({ error: 'Unknown report' }, { status: 404 })
    const def = reportDef(report)
    const query = Object.fromEntries(new URL(request.url).searchParams.entries())
    const spec = parsePeriodSpec(query, londonToday(), def.defaults)
    const db = supabase as unknown as SupabaseClient

    const [result, settings] = await Promise.all([runReport(db, report, { spec, filter: parseLedgerFilter(query), dims: parseDimensionFilter(query), by: parseGroupBy(query.by) }), getCompanySettings(supabase)])
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
    const { table, ctx, lookups } = result
    const companyName = settings.company_name || 'Trailhead Holdings Ltd'
    const range = mainRange(spec, ctx.yearEnd)
    const fileBase = `trailhead-${report}-${def.basis === 'period' ? `${range.from}-to-${range.to}` : range.to}`

    if (query.format === 'xlsx') {
      let monthly = null
      if (def.monthlySheet && spec.compare !== 'months' && monthsBetween(range.from, range.to).length > 1) {
        const m = await runReport(db, report, { spec: { ...spec, compare: 'months' }, filter: parseLedgerFilter(query), dims: parseDimensionFilter(query), ctx, lookups })
        if (m.ok) monthly = m.table
      }
      const file = await buildReportXlsx({ table, monthly, accounts: ctx.accounts, companyName, generatedAt: stamp() })
      return new NextResponse(new Uint8Array(file), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${fileBase}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    if (query.format === 'pdf') {
      const file = await renderReportPdf(table, companyName, stamp())
      return new NextResponse(new Uint8Array(file), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${fileBase}.pdf"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    return NextResponse.json({ report: { ...table, detail: undefined } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not build the report' }, { status: 500 })
  }
}
