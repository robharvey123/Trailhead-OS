'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import type { RunResult } from '@/lib/books/payroll'
import { formatMoney } from '@/lib/money'

async function send<T = Record<string, unknown>>(url: string, method: string, body?: unknown): Promise<{ ok: boolean; error?: string; data: T }> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  return { ok: res.ok, error: data.error, data }
}

/** PAYE references and the Employment Allowance claim. */
export function PayrollSettingsForm({
  payeReference,
  accountsOfficeReference,
  employmentAllowance,
}: {
  payeReference: string | null
  accountsOfficeReference: string | null
  employmentAllowance: boolean
}) {
  const router = useRouter()
  const [paye, setPaye] = useState(payeReference ?? '')
  const [office, setOffice] = useState(accountsOfficeReference ?? '')
  const [ea, setEa] = useState(employmentAllowance)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setSaved(false)
        const r = await send('/api/books/payroll/settings', 'PATCH', { paye_reference: paye, accounts_office_reference: office, employment_allowance: ea })
        setBusy(false)
        if (!r.ok) return setError(r.error ?? 'Could not save')
        setError(null)
        setSaved(true)
        router.refresh()
      }}
    >
      <label className="text-sm">
        <span className="field-label block">Employer PAYE reference</span>
        <input className="os-input w-36" placeholder="123/AB45678" value={paye} onChange={(e) => setPaye(e.target.value)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Accounts Office reference</span>
        <input className="os-input w-44" placeholder="123PA00012345" value={office} onChange={(e) => setOffice(e.target.value)} />
      </label>
      <label className="flex items-center gap-1.5 text-sm" title="£10,500 a year off employer NI. Not available when a sole director is the only person paid above £5,000.">
        <input type="checkbox" checked={ea} onChange={(e) => setEa(e.target.checked)} /> Claim Employment Allowance
      </label>
      <button type="submit" className="btn btn-ghost" disabled={busy}>
        Save
      </button>
      {saved ? <span className="text-sm text-[color:var(--text-3)]">Saved</span> : null}
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
    </form>
  )
}

export interface EmployeeFormValue {
  id?: string
  name: string
  shareholderId: string | null
  niNumber: string | null
  dateOfBirth: string | null
  address: string | null
  payrollId: string | null
  taxCode: string
  week1Month1: boolean
  niCategory: string
  isDirector: boolean
  directorSince: string | null
  studentLoanPlan: string | null
  postgradLoan: boolean
  annualSalary: number
  startDate: string | null
  leaveDate: string | null
  archived: boolean
}

const BLANK: EmployeeFormValue = {
  name: '',
  shareholderId: null,
  niNumber: null,
  dateOfBirth: null,
  address: null,
  payrollId: null,
  taxCode: '1257L',
  week1Month1: false,
  niCategory: 'A',
  isDirector: false,
  directorSince: null,
  studentLoanPlan: null,
  postgradLoan: false,
  annualSalary: 12570,
  startDate: null,
  leaveDate: null,
  archived: false,
}

/** Add or edit someone on the payroll. */
export function EmployeeForm({
  initial,
  shareholders,
  label,
}: {
  initial?: EmployeeFormValue
  shareholders: Array<{ id: string; name: string; isDirector: boolean; address: string | null }>
  label: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [v, setV] = useState<EmployeeFormValue>(initial ?? BLANK)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof EmployeeFormValue>(k: K, value: EmployeeFormValue[K]) => setV((x) => ({ ...x, [k]: value }))

  if (!open) {
    return (
      <button type="button" className={initial ? 'btn btn-ghost btn-sm' : 'btn btn-primary'} onClick={() => setOpen(true)}>
        {label}
      </button>
    )
  }
  return (
    <form
      className="os-card flex flex-wrap items-end gap-3 p-4 text-left"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        const body = {
          name: v.name,
          shareholder_id: v.shareholderId,
          ni_number: v.niNumber,
          date_of_birth: v.dateOfBirth,
          address: v.address,
          payroll_id: v.payrollId,
          tax_code: v.taxCode,
          week1_month1: v.week1Month1,
          ni_category: v.niCategory,
          is_director: v.isDirector,
          director_since: v.directorSince,
          student_loan_plan: v.studentLoanPlan,
          postgrad_loan: v.postgradLoan,
          annual_salary: v.annualSalary,
          start_date: v.startDate,
          leave_date: v.leaveDate,
          archived: v.archived,
        }
        const r = v.id ? await send(`/api/books/payroll/employees/${v.id}`, 'PATCH', body) : await send('/api/books/payroll/employees', 'POST', body)
        setBusy(false)
        if (!r.ok) return setError(r.error ?? 'Could not save')
        setOpen(false)
        if (!v.id) setV(BLANK)
        router.refresh()
      }}
    >
      {shareholders.length > 0 ? (
        <label className="text-sm">
          <span className="field-label block">Director or shareholder</span>
          <select
            className="os-input"
            value={v.shareholderId ?? ''}
            onChange={(e) => {
              const h = shareholders.find((x) => x.id === e.target.value)
              setV((x) => ({
                ...x,
                shareholderId: h?.id ?? null,
                name: h && !x.name ? h.name : x.name,
                isDirector: h ? h.isDirector : x.isDirector,
                address: h && !x.address ? h.address : x.address,
              }))
            }}
          >
            <option value="">Not a shareholder</option>
            {shareholders.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="text-sm">
        <span className="field-label block">Name</span>
        <input className="os-input" value={v.name} onChange={(e) => set('name', e.target.value)} required />
      </label>
      <label className="text-sm">
        <span className="field-label block">NI number</span>
        <input className="os-input w-32" value={v.niNumber ?? ''} onChange={(e) => set('niNumber', e.target.value || null)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Date of birth</span>
        <input type="date" className="os-input" value={v.dateOfBirth ?? ''} onChange={(e) => set('dateOfBirth', e.target.value || null)} />
      </label>
      <label className="min-w-[14rem] flex-1 text-sm">
        <span className="field-label block">Address (for payslips)</span>
        <input className="os-input w-full" value={v.address ?? ''} onChange={(e) => set('address', e.target.value || null)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Annual salary (£)</span>
        <input
          className="os-input w-28 text-right"
          inputMode="decimal"
          value={String(v.annualSalary)}
          onChange={(e) => set('annualSalary', Number(e.target.value) || 0)}
        />
      </label>
      <label className="text-sm">
        <span className="field-label block">Tax code</span>
        <input className="os-input w-24" value={v.taxCode} onChange={(e) => set('taxCode', e.target.value)} />
      </label>
      <label className="flex items-center gap-1.5 text-sm" title="Non-cumulative: each month on its own. HMRC tells you when.">
        <input type="checkbox" checked={v.week1Month1} onChange={(e) => set('week1Month1', e.target.checked)} /> Month 1 basis
      </label>
      <label className="text-sm">
        <span className="field-label block">NI category</span>
        <select className="os-input" value={v.niCategory} onChange={(e) => set('niCategory', e.target.value)}>
          <option value="A">A, standard</option>
          <option value="M">M, under 21</option>
          <option value="H">H, apprentice under 25</option>
          <option value="C">C, over State Pension age</option>
          <option value="X">X, no NI (under 16)</option>
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={v.isDirector} onChange={(e) => set('isDirector', e.target.checked)} /> Director
      </label>
      {v.isDirector ? (
        <label className="text-sm" title="Only matters if they became a director during this tax year: their NI thresholds are then pro rata">
          <span className="field-label block">Director since</span>
          <input type="date" className="os-input" value={v.directorSince ?? ''} onChange={(e) => set('directorSince', e.target.value || null)} />
        </label>
      ) : null}
      <label className="text-sm">
        <span className="field-label block">Student loan</span>
        <select className="os-input" value={v.studentLoanPlan ?? ''} onChange={(e) => set('studentLoanPlan', e.target.value || null)}>
          <option value="">None</option>
          <option value="1">Plan 1</option>
          <option value="2">Plan 2</option>
          <option value="4">Plan 4</option>
          <option value="5">Plan 5</option>
        </select>
      </label>
      <label className="flex items-center gap-1.5 text-sm">
        <input type="checkbox" checked={v.postgradLoan} onChange={(e) => set('postgradLoan', e.target.checked)} /> Postgraduate loan
      </label>
      <label className="text-sm">
        <span className="field-label block">Start date</span>
        <input type="date" className="os-input" value={v.startDate ?? ''} onChange={(e) => set('startDate', e.target.value || null)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Leaving date</span>
        <input type="date" className="os-input" value={v.leaveDate ?? ''} onChange={(e) => set('leaveDate', e.target.value || null)} />
      </label>
      <label className="text-sm">
        <span className="field-label block">Payroll ID</span>
        <input className="os-input w-24" value={v.payrollId ?? ''} onChange={(e) => set('payrollId', e.target.value || null)} />
      </label>
      {v.id ? (
        <label className="flex items-center gap-1.5 text-sm">
          <input type="checkbox" checked={v.archived} onChange={(e) => set('archived', e.target.checked)} /> Off the payroll
        </label>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        Save
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      <p className="w-full text-xs text-[color:var(--text-3)]">
        Use the same details as in Basic PAYE Tools. Linking a director or shareholder puts their net pay on their loan account; anyone else goes to 2230 Net wages payable.
      </p>
      {error ? <p className="w-full text-sm text-[var(--red-strong)]">{error}</p> : null}
    </form>
  )
}

/** Run a month's payroll: check the figures, then post. */
export function RunPayrollForm({ today, employees }: { today: string; employees: Array<{ id: string; name: string }> }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [payDate, setPayDate] = useState(today)
  const [overrides, setOverrides] = useState<Record<string, string>>({})
  const [run, setRun] = useState<RunResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const body = () => ({ pay_date: payDate, overrides })
  const preview = async () => {
    setBusy(true)
    const r = await send<{ run: RunResult }>('/api/books/payroll/runs', 'POST', { ...body(), preview: true })
    setBusy(false)
    if (!r.ok) {
      setRun(null)
      return setError(r.error ?? 'Could not work out the pay run')
    }
    setError(null)
    setRun(r.data.run)
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)} disabled={employees.length === 0}>
        Run payroll
      </button>
    )
  }
  return (
    <div className="os-card space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="field-label block">Pay date</span>
          <input
            type="date"
            className="os-input"
            value={payDate}
            onChange={(e) => {
              setPayDate(e.target.value)
              setRun(null)
            }}
          />
        </label>
        <button type="button" className="btn btn-ghost" disabled={busy || !payDate} onClick={preview}>
          Work it out
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {run ? (
        <>
          <p className="text-sm text-[color:var(--text-2)]">
            Tax month {run.period}. Change anyone&apos;s gross for this month (a bonus, or nothing) and work it out again.
          </p>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th className="text-right">Gross</th>
                  <th className="text-right">Tax</th>
                  <th className="text-right">Employee NI</th>
                  <th className="text-right">Loans</th>
                  <th className="text-right">Net</th>
                  <th className="text-right">Employer NI</th>
                </tr>
              </thead>
              <tbody>
                {run.payslips.map((p) => (
                  <tr key={p.employeeId}>
                    <td>
                      {p.name} <span className="text-xs text-[color:var(--text-3)]">{p.taxCode}</span>
                    </td>
                    <td className="text-right">
                      <input
                        className="os-input w-28 text-right"
                        inputMode="decimal"
                        value={overrides[p.employeeId] ?? String(p.gross)}
                        onChange={(e) => {
                          setOverrides((o) => ({ ...o, [p.employeeId]: e.target.value }))
                        }}
                        aria-label={`Gross for ${p.name}`}
                      />
                    </td>
                    <td className="text-right tabular-nums">{formatMoney(p.tax)}</td>
                    <td className="text-right tabular-nums">{formatMoney(p.employeeNi)}</td>
                    <td className="text-right tabular-nums">{formatMoney(p.studentLoan + p.postgradLoan)}</td>
                    <td className="text-right font-medium tabular-nums">{formatMoney(p.net)}</td>
                    <td className="text-right tabular-nums">{formatMoney(p.employerNi)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-1 text-sm">
            {run.employmentAllowance > 0 ? <p>Employment Allowance used this month: {formatMoney(run.employmentAllowance)}</p> : null}
            <p className="font-medium">
              Due to HMRC for month {run.period}: {formatMoney(run.totals.dueToHmrc)}
            </p>
            {run.warnings.map((w) => (
              <p key={w} className="text-[var(--amber-strong)]">
                {w}
              </p>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={preview}>
              Work it out again
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                const r = await send<{ id: string }>('/api/books/payroll/runs', 'POST', body())
                setBusy(false)
                if (!r.ok) return setError(r.error ?? 'Could not post the pay run')
                setOpen(false)
                setRun(null)
                setOverrides({})
                router.push(`/books/payroll/${r.data.id}`)
                router.refresh()
              }}
            >
              Post pay run
            </button>
          </div>
        </>
      ) : null}
      {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
    </div>
  )
}

/** Mark or unmark the FPS as filed. */
export function FpsFiledButton({ id, filedOn, today }: { id: string; filedOn: string | null; today: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        await send(`/api/books/payroll/runs/${id}`, 'PATCH', { fps_filed_on: filedOn ? null : today })
        setBusy(false)
        router.refresh()
      }}
    >
      {filedOn ? 'Unmark FPS' : 'Mark FPS filed'}
    </button>
  )
}

/** Delete the latest pay run, after a second click. */
export function DeletePayRunButton({ id }: { id: string }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        className="btn btn-ghost btn-sm text-[var(--red-strong)]"
        disabled={busy}
        onClick={async () => {
          if (!confirm) return setConfirm(true)
          setBusy(true)
          const r = await send(`/api/books/payroll/runs/${id}`, 'DELETE')
          setBusy(false)
          setConfirm(false)
          if (!r.ok) return setError(r.error ?? 'Could not delete')
          router.push('/books/payroll')
          router.refresh()
        }}
      >
        {confirm ? 'Click again to delete' : 'Delete'}
      </button>
      {error ? <span className="text-xs text-[var(--red-strong)]">{error}</span> : null}
    </span>
  )
}
