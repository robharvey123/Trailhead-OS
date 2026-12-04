import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { agedReport, billState } from '@/lib/books/bills'
import { listBillPayments, listOpenInvoiceItems } from '@/lib/books/bills-data'
import { londonToday } from '@/lib/books/data'
import { financialYear } from '@/lib/books/ledger'
import { loadLedger } from '@/lib/books/ledger-data'
import { buildLedgerXlsx } from '@/lib/books/ledger-xlsx'
import { taxComputation } from '@/lib/books/year-end'
import { yearEndSheets } from '@/lib/books/year-end-xlsx'
import { getCompanySettings } from '@/lib/company-settings'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/** Everything the accountant needs for a year end, as one Excel workbook. */
export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const profile = await getCurrentProfile(supabase)
    if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!roleIsAdmin(profile.role)) return NextResponse.json({ error: 'Admins only' }, { status: 403 })

    const db = supabase as unknown as SupabaseClient
    const today = londonToday()
    const param = new URL(request.url).searchParams.get('date') ?? ''
    const [ctx, settings, invoices, payments] = await Promise.all([loadLedger(db), getCompanySettings(supabase), listOpenInvoiceItems(db), listBillPayments(db)])
    if (!ctx.ready) return NextResponse.json({ error: 'Run the ledger migration first' }, { status: 400 })
    const fy = financialYear(/^\d{4}-\d{2}-\d{2}$/.test(param) ? param : today, ctx.yearEnd)
    const asAt = fy.end < today ? fy.end : today

    const tax = taxComputation({ ledger: ctx.ledger, accounts: ctx.accounts, assets: ctx.fixedAssets, yearEnd: ctx.yearEnd, date: fy.end })
    const bills = ctx.bills
      .map((b) => billState(b, payments, today))
      .filter((s) => s.status !== 'paid' && s.status !== 'void')
      .map((s) => ({
        id: s.bill.id,
        party: s.bill.supplier,
        reference: s.bill.reference ?? '',
        dueDate: s.bill.dueDate,
        currency: s.bill.currency,
        outstanding: s.outstanding,
        outstandingGbp: s.outstandingGbp,
        href: '',
      }))

    const file = await buildLedgerXlsx({
      ledger: ctx.ledger,
      accounts: ctx.accounts,
      asAt,
      yearEnd: ctx.yearEnd,
      companyName: settings.company_name || 'Trailhead Holdings Ltd',
      extraSheets: yearEndSheets({
        ledger: ctx.ledger,
        accounts: ctx.accounts,
        from: fy.start,
        to: asAt,
        assets: ctx.fixedAssets,
        adjustments: ctx.adjustments,
        tax,
        debtors: agedReport(invoices, today),
        creditors: agedReport(bills, today),
      }),
      extraNotes: [
        'Fixed assets depreciate at each month end from the month of purchase (7100). Disposals clear cost and depreciation; what is left goes to 7100.',
        'Accruals and prepayments post on their date and reverse the next day.',
        `Aged debtors and creditors are as at ${today}, the day this pack was made.`,
        ctx.lockDate ? `The books are locked up to ${ctx.lockDate}.` : 'The books are not locked.',
      ],
    })
    return new NextResponse(new Uint8Array(file), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="trailhead-year-end-${fy.end}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not build the pack' }, { status: 500 })
  }
}
