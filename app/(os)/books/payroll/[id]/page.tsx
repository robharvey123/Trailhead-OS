import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import { FpsFiledButton } from '@/components/os/PayrollClient'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { p32, taxYearLabel } from '@/lib/books/payroll'
import { getPayrollSettings, listEmployees, listPayRuns } from '@/lib/books/payroll-data'
import { formatMoney } from '@/lib/money'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Pay run' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-[color:var(--border)] py-1 last:border-0">
      <span className="text-[color:var(--text-2)]">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}

export default async function PayRunPage({ params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')
  const { id } = await params
  const db = supabase as unknown as SupabaseClient
  const [runs, employees, settings] = await Promise.all([listPayRuns(db), listEmployees(db), getPayrollSettings(db)])
  const run = runs.find((r) => r.id === id)
  if (!run) notFound()
  const due = p32(run.taxYear, [run])[0]
  const byId = new Map(employees.map((e) => [e.id, e]))

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Payroll"
        title={`Month ${run.period}, ${taxYearLabel(run.taxYear)}`}
        description={`Paid ${longDate(run.payDate)}. Key these into Basic PAYE Tools for the FPS.`}
        tabs={<BooksTabs active="/books/payroll" />}
      />

      <div className="os-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <span>
          {run.fpsFiledOn ? `FPS filed ${longDate(run.fpsFiledOn)}.` : 'FPS not marked filed yet.'} Pay HMRC {formatMoney(due.due)} by {longDate(due.dueDate)}
          {settings.accountsOfficeReference
            ? `, reference ${settings.accountsOfficeReference}${String((run.taxYear + 1) % 100).padStart(2, '0')}${String(run.period).padStart(2, '0')}`
            : ''}
          .
        </span>
        <span className="flex gap-2">
          <FpsFiledButton id={run.id} filedOn={run.fpsFiledOn} today={londonToday()} />
          <Link href="/books/payroll" className="btn btn-ghost btn-sm">
            Back to payroll
          </Link>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {run.payslips.map((s) => {
          const e = byId.get(s.employeeId)
          const y = s.details.ytd
          const b = s.details.niBands
          return (
            <div key={s.id} className="os-card space-y-3 p-6 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-base font-semibold text-[color:var(--text)]">{s.name}</h2>
                <a href={`/api/books/payroll/payslips/${s.id}`} target="_blank" rel="noreferrer" className="text-[color:var(--accent-strong)]">
                  Payslip PDF
                </a>
              </div>
              <div>
                <h3 className="field-label mb-1">Enter in Basic PAYE Tools</h3>
                <Row label="Pay frequency" value="Monthly" />
                <Row label="Payment date" value={longDate(run.payDate)} />
                <Row label="Tax code" value={s.taxCode} />
                <Row label="NI category" value={s.niCategory} />
                <Row label="Gross pay this period" value={formatMoney(s.gross)} />
                {e?.isDirector ? <Row label="Director's NI" value="Annual earnings period" /> : null}
                {e?.studentLoanPlan ? <Row label="Student loan" value={`Plan ${e.studentLoanPlan}`} /> : null}
              </div>
              <div>
                <h3 className="field-label mb-1">Check BPT works out the same</h3>
                <Row label="Tax this period" value={formatMoney(s.tax)} />
                <Row label="Employee NI this period" value={formatMoney(s.employeeNi)} />
                <Row label="Employer NI this period" value={formatMoney(s.employerNi)} />
                {s.studentLoan ? <Row label="Student loan this period" value={formatMoney(s.studentLoan)} /> : null}
                {s.postgradLoan ? <Row label="Postgraduate loan this period" value={formatMoney(s.postgradLoan)} /> : null}
                <Row label="Net pay" value={formatMoney(s.net)} />
                <Row label="Earnings up to LEL" value={formatMoney(b.toLel)} />
                <Row label="Earnings LEL to PT" value={formatMoney(b.lelToPt)} />
                <Row label="Earnings PT to UEL" value={formatMoney(b.ptToUel)} />
              </div>
              <div>
                <h3 className="field-label mb-1">Year to date</h3>
                <Row label="Taxable pay" value={formatMoney(y.gross)} />
                <Row label="Tax" value={formatMoney(y.tax)} />
                <Row label="Employee NI" value={formatMoney(y.employeeNi)} />
                <Row label="Employer NI" value={formatMoney(y.employerNi)} />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
