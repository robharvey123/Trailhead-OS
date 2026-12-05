import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { getCompanySettings } from '@/lib/company-settings'
import { getPayrollSettings, listEmployees, listPayRuns } from '@/lib/books/payroll-data'
import { taxYearLabel } from '@/lib/books/payroll'
import { renderPayslipPdf } from '@/lib/books/payslip-pdf'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** A payslip as a PDF. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const supabase = auth.supabase as unknown as SupabaseClient
  const [runs, employees, company, payroll] = await Promise.all([listPayRuns(supabase), listEmployees(supabase), getCompanySettings(supabase), getPayrollSettings(supabase)])
  const run = runs.find((r) => r.payslips.some((s) => s.id === id))
  const slip = run?.payslips.find((s) => s.id === id)
  const employee = employees.find((e) => e.id === slip?.employeeId)
  if (!run || !slip || !employee) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const pdf = await renderPayslipPdf({
    companyName: company.company_name,
    payeReference: payroll.payeReference,
    payDate: run.payDate,
    taxYear: taxYearLabel(run.taxYear),
    period: run.period,
    employee: { name: employee.name, niNumber: employee.niNumber, payrollId: employee.payrollId, address: employee.address, isDirector: employee.isDirector },
    slip,
  })
  const file = `Payslip-${employee.name.replace(/[^a-z0-9]+/gi, '-')}-${run.payDate}.pdf`
  return new NextResponse(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${file}"`, 'Cache-Control': 'no-store' },
  })
}
