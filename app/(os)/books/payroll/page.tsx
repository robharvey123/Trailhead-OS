import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import BooksTabs from '@/components/os/BooksTabs'
import { DeletePayRunButton, EmployeeForm, FpsFiledButton, RunPayrollForm } from '@/components/os/PayrollClient'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { londonToday } from '@/lib/books/data'
import { listShareholders } from '@/lib/books/directors-data'
import { loadLedger } from '@/lib/books/ledger-data'
import { PAYE_CODE, p32, ratesFor, taxMonthOf, taxYearLabel, taxYearOf } from '@/lib/books/payroll'
import { getPayrollSettings, listEmployees, listPayRuns } from '@/lib/books/payroll-data'
import { formatMoney } from '@/lib/money'
import { roundMoney } from '@/lib/types'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Payroll' }
export const dynamic = 'force-dynamic'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))

export default async function PayrollPage({ searchParams }: { searchParams?: Promise<{ year?: string }> }) {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const header = (
    <PageHeader
      eyebrow="Finance"
      title="Payroll"
      description="Pay runs, payslips and what is owed to HMRC. File each month's FPS in HMRC's free Basic PAYE Tools using the figures here."
      tabs={<BooksTabs active="/books/payroll" />}
    />
  )

  const db = supabase as unknown as SupabaseClient
  const today = londonToday()
  const resolved = searchParams ? await searchParams : undefined
  const currentYear = taxYearOf(today)
  const taxYear = Number(resolved?.year) || currentYear

  let employees, runs, settings, holders
  try {
    ;[employees, runs, settings, holders] = await Promise.all([listEmployees(db), listPayRuns(db), getPayrollSettings(db), listShareholders(db)])
  } catch (err) {
    return (
      <div className="space-y-6">
        {header}
        <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
          Run <code>supabase/migrations/20261205140000_books_payroll.sql</code> in the Supabase SQL editor, then reload this page.
          <p className="mt-2 text-xs text-[color:var(--text-3)]">{err instanceof Error ? err.message : ''}</p>
        </div>
      </div>
    )
  }

  const ctx = await loadLedger(db)
  const owedToHmrc = ctx.ready ? roundMoney(-ctx.ledger.postings.filter((p) => p.code === PAYE_CODE && p.date <= today).reduce((s, p) => s + p.amount, 0)) : null

  const yearRuns = runs.filter((r) => r.taxYear === taxYear).sort((a, b) => a.period - b.period)
  const months = p32(taxYear, yearRuns)
  const rates = ratesFor(taxYear)
  const eaUsed = roundMoney(yearRuns.reduce((s, r) => s + r.employmentAllowance, 0))
  const years = [...new Set([currentYear, ...runs.map((r) => r.taxYear)])].sort((a, b) => b - a)
  const latestId = yearRuns.at(-1)?.id
  const shareholders = holders.filter((h) => !h.archived).map((h) => ({ id: h.id, name: h.name, isDirector: h.isDirector, address: h.address }))

  // Months with no pay run between the first run and now need an EPS saying nothing was paid.
  const thisMonth = taxYear === currentYear ? taxMonthOf(today) : 12
  const firstPeriod = yearRuns[0]?.period
  const gaps = firstPeriod ? Array.from({ length: thisMonth - firstPeriod }, (_, i) => firstPeriod + i + 1).filter((m) => m < thisMonth && !yearRuns.some((r) => r.period === m)) : []
  const unfiled = yearRuns.filter((r) => !r.fpsFiledOn)

  return (
    <div className="space-y-6">
      {header}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="os-card space-y-3 p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[color:var(--text)]">PAYE scheme</h2>
            <Link href="/settings/payroll" className="btn btn-ghost btn-sm">
              Change in Settings
            </Link>
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-[color:var(--text-3)]">Employer PAYE reference</dt>
            <dd className="text-[color:var(--text)]">{settings.payeReference ?? 'Not set'}</dd>
            <dt className="text-[color:var(--text-3)]">Accounts Office reference</dt>
            <dd className="text-[color:var(--text)]">{settings.accountsOfficeReference ?? 'Not set'}</dd>
            <dt className="text-[color:var(--text-3)]">Employment Allowance</dt>
            <dd className="text-[color:var(--text)]">{settings.employmentAllowance ? 'Claimed' : 'Not claimed'}</dd>
          </dl>
          {settings.employmentAllowance && rates ? (
            <p className="text-sm text-[color:var(--text-2)]">
              Employment Allowance {taxYearLabel(taxYear)}: {formatMoney(eaUsed)} of {formatMoney(rates.employmentAllowance)} used. Claim it once a year on an EPS in Basic PAYE
              Tools before or with the first FPS.
            </p>
          ) : null}
        </div>

        <div className="os-card space-y-2 p-6 text-sm">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Each month</h2>
          <ol className="list-decimal space-y-1 pl-5 text-[color:var(--text-2)]">
            <li>Run payroll here on or before the pay date and post it.</li>
            <li>
              In{' '}
              <a href="https://www.gov.uk/basic-paye-tools" target="_blank" rel="noreferrer" className="text-[color:var(--accent-strong)]">
                Basic PAYE Tools
              </a>
              , enter the same gross pay for each person, check its tax and NI match the FPS figures, and send the FPS on or before the pay date. Then mark it filed here.
            </li>
            <li>Pay each person their net pay. Explain the bank payment to their loan account, or to 2230 for staff.</li>
            <li>Pay HMRC the month&apos;s P32 total by the 22nd. Explain that payment to {PAYE_CODE} PAYE and NI.</li>
          </ol>
          {owedToHmrc != null ? (
            <p className="pt-2 font-medium">
              Owed to HMRC per the ledger today:{' '}
              <Link href={`/books/accounts/${PAYE_CODE}`} className="hover:text-[color:var(--accent-strong)]">
                {formatMoney(owedToHmrc)}
              </Link>
            </p>
          ) : null}
          {unfiled.length > 0 ? <p className="text-[var(--amber-strong)]">FPS not marked filed for month {unfiled.map((r) => r.period).join(', ')}.</p> : null}
          {gaps.length > 0 ? (
            <p className="text-[var(--amber-strong)]">No pay run for month {gaps.join(', ')}: send an EPS for each saying no employees were paid, or HMRC will estimate a bill.</p>
          ) : null}
        </div>
      </div>

      <div className="os-card overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-base font-semibold text-[color:var(--text)]">People on the payroll</h2>
          <EmployeeForm shareholders={shareholders} label="Add person" />
        </div>
        {employees.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">Nobody yet. Add each director you pay a salary, with their tax code from HMRC (1257L if they have no other job).</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Tax code</th>
                <th>NI</th>
                <th className="text-right">Salary a year</th>
                <th>Net pay goes to</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id} className={e.archived ? 'opacity-50' : undefined}>
                  <td>
                    {e.name}
                    {e.isDirector ? <span className="ml-2 text-xs text-[color:var(--text-3)]">Director, annual NI</span> : null}
                  </td>
                  <td>
                    {e.taxCode}
                    {e.week1Month1 ? ' M1' : ''}
                  </td>
                  <td>
                    {e.niCategory}
                    {e.niNumber ? <span className="ml-2 text-xs text-[color:var(--text-3)]">{e.niNumber}</span> : null}
                  </td>
                  <td className="text-right tabular-nums">{formatMoney(e.annualSalary)}</td>
                  <td>{e.dlaCode ? `${e.dlaCode} loan account` : '2230 Net wages payable'}</td>
                  <td className="text-right">
                    <EmployeeForm
                      shareholders={shareholders}
                      label="Edit"
                      initial={{
                        id: e.id,
                        name: e.name,
                        shareholderId: e.shareholderId,
                        niNumber: e.niNumber,
                        dateOfBirth: e.dateOfBirth,
                        address: e.address,
                        payrollId: e.payrollId,
                        taxCode: e.taxCode,
                        week1Month1: e.week1Month1,
                        niCategory: e.niCategory,
                        isDirector: e.isDirector,
                        directorSince: e.directorSince,
                        studentLoanPlan: e.studentLoanPlan,
                        postgradLoan: e.postgradLoan,
                        annualSalary: e.annualSalary,
                        startDate: e.startDate,
                        leaveDate: e.leaveDate,
                        archived: e.archived,
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <RunPayrollForm today={today} employees={employees.filter((e) => !e.archived).map((e) => ({ id: e.id, name: e.name }))} />

      <div className="os-card overflow-x-auto p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
          <h2 className="text-base font-semibold text-[color:var(--text)]">Pay runs and P32, {taxYearLabel(taxYear)}</h2>
          {years.length > 1 ? (
            <div className="flex gap-2 text-sm">
              {years.map((y) => (
                <Link key={y} href={`/books/payroll?year=${y}`} className={y === taxYear ? 'font-semibold' : 'text-[color:var(--accent-strong)]'}>
                  {taxYearLabel(y)}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
        {yearRuns.length === 0 ? (
          <p className="p-4 text-sm text-[color:var(--text-3)]">No pay runs this tax year.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th>Paid</th>
                <th className="text-right">Gross</th>
                <th className="text-right">Tax</th>
                <th className="text-right">Employee NI</th>
                <th className="text-right">Employer NI</th>
                <th className="text-right">Loans</th>
                <th className="text-right">Allowance</th>
                <th className="text-right">Due to HMRC</th>
                <th>Pay by</th>
                <th>FPS</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {yearRuns.map((r) => {
                const m = months.find((x) => x.period === r.period)
                return (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/books/payroll/${r.id}`} className="text-[color:var(--accent-strong)]">
                        Month {r.period}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap">{shortDate(r.payDate)}</td>
                    <td className="text-right tabular-nums">{formatMoney(roundMoney(r.payslips.reduce((s, p) => s + p.gross, 0)))}</td>
                    <td className="text-right tabular-nums">{formatMoney(m?.tax ?? 0)}</td>
                    <td className="text-right tabular-nums">{formatMoney(m?.employeeNi ?? 0)}</td>
                    <td className="text-right tabular-nums">{formatMoney(m?.employerNi ?? 0)}</td>
                    <td className="text-right tabular-nums">{formatMoney(m?.studentLoans ?? 0)}</td>
                    <td className="text-right tabular-nums">{formatMoney(-(m?.employmentAllowance ?? 0))}</td>
                    <td className="text-right font-medium tabular-nums">{formatMoney(m?.due ?? 0)}</td>
                    <td className="whitespace-nowrap">{m ? shortDate(m.dueDate) : ''}</td>
                    <td className="whitespace-nowrap text-sm">
                      {r.fpsFiledOn ? `Filed ${shortDate(r.fpsFiledOn)} ` : ''}
                      <FpsFiledButton id={r.id} filedOn={r.fpsFiledOn} today={today} />
                    </td>
                    <td className="text-right">{r.id === latestId ? <DeletePayRunButton id={r.id} /> : null}</td>
                  </tr>
                )
              })}
              <tr className="font-semibold">
                <td colSpan={8}>Total for the year</td>
                <td className="text-right tabular-nums">{formatMoney(roundMoney(months.reduce((s, m) => s + m.due, 0)))}</td>
                <td colSpan={3} />
              </tr>
            </tbody>
          </table>
        )}
        <p className="px-4 pb-4 pt-2 text-xs text-[color:var(--text-3)]">
          If you expect to owe HMRC less than £1,500 a month on average you can pay quarterly instead, by the 22nd after each quarter ends (5 July, 5 October, 5 January, 5
          April).
        </p>
      </div>
    </div>
  )
}
