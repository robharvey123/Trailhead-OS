// Payroll reads and the pay run write. Server only; RLS limits these to owner/admin.

import type { SupabaseClient } from '@supabase/supabase-js'
import { roundMoney } from '@/lib/types'
import { insertJournal } from './journal-write'
import {
  EMPTY_YTD,
  calculateRun,
  payRunJournalLines,
  ratesFor,
  taxMonthOf,
  taxYearLabel,
  taxYearOf,
  type Employee,
  type NiCategory,
  type Payslip,
  type RunResult,
  type YearToDate,
} from './payroll'

export interface EmployeeRow extends Employee {
  niNumber: string | null
  dateOfBirth: string | null
  address: string | null
  payrollId: string | null
}

export interface PayslipRow extends Payslip {
  id: string
}

export interface PayRunRow {
  id: string
  taxYear: number
  period: number
  payDate: string
  employmentAllowance: number
  journalId: string | null
  fpsFiledOn: string | null
  note: string | null
  payslips: PayslipRow[]
}

export interface PayrollSettings {
  payeReference: string | null
  accountsOfficeReference: string | null
  employmentAllowance: boolean
}

type EmployeeDb = {
  id: string
  shareholder_id: string | null
  name: string
  ni_number: string | null
  date_of_birth: string | null
  address: string | null
  payroll_id: string | null
  tax_code: string
  week1_month1: boolean
  ni_category: NiCategory
  is_director: boolean
  director_since: string | null
  student_loan_plan: '1' | '2' | '4' | '5' | null
  postgrad_loan: boolean
  annual_salary: number
  start_date: string | null
  leave_date: string | null
  archived: boolean
  shareholders: { dla_code: string | null } | null
}

export async function listEmployees(supabase: SupabaseClient): Promise<EmployeeRow[]> {
  const { data, error } = await supabase
    .from('payroll_employees')
    .select(
      'id, shareholder_id, name, ni_number, date_of_birth, address, payroll_id, tax_code, week1_month1, ni_category, is_director, director_since, student_loan_plan, postgrad_loan, annual_salary, start_date, leave_date, archived, shareholders(dla_code)'
    )
    .order('created_at')
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as EmployeeDb[]).map((r) => ({
    id: r.id,
    name: r.name,
    shareholderId: r.shareholder_id,
    dlaCode: r.shareholders?.dla_code ?? null,
    niNumber: r.ni_number,
    dateOfBirth: r.date_of_birth,
    address: r.address,
    payrollId: r.payroll_id,
    taxCode: r.tax_code,
    week1Month1: r.week1_month1,
    niCategory: r.ni_category,
    isDirector: r.is_director,
    directorSince: r.director_since,
    studentLoanPlan: r.student_loan_plan,
    postgradLoan: r.postgrad_loan,
    annualSalary: Number(r.annual_salary) || 0,
    startDate: r.start_date,
    leaveDate: r.leave_date,
    archived: r.archived,
  }))
}

type SlipDb = {
  id: string
  employee_id: string
  gross: number
  tax: number
  employee_ni: number
  employer_ni: number
  student_loan: number
  postgrad_loan: number
  net: number
  tax_code: string
  ni_category: NiCategory
  details: Payslip['details']
  payroll_employees: { name: string } | null
}

export async function listPayRuns(supabase: SupabaseClient, taxYear?: number): Promise<PayRunRow[]> {
  let q = supabase
    .from('pay_runs')
    .select(
      'id, tax_year, period, pay_date, employment_allowance, journal_id, fps_filed_on, note, payslips(id, employee_id, gross, tax, employee_ni, employer_ni, student_loan, postgrad_loan, net, tax_code, ni_category, details, payroll_employees(name))'
    )
    .order('tax_year', { ascending: false })
    .order('period', { ascending: false })
  if (taxYear != null) q = q.eq('tax_year', taxYear)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return (
    (data ?? []) as unknown as Array<{
      id: string
      tax_year: number
      period: number
      pay_date: string
      employment_allowance: number
      journal_id: string | null
      fps_filed_on: string | null
      note: string | null
      payslips: SlipDb[]
    }>
  ).map((r) => ({
    id: r.id,
    taxYear: r.tax_year,
    period: r.period,
    payDate: r.pay_date,
    employmentAllowance: Number(r.employment_allowance) || 0,
    journalId: r.journal_id,
    fpsFiledOn: r.fps_filed_on,
    note: r.note,
    payslips: r.payslips.map((s) => ({
      id: s.id,
      employeeId: s.employee_id,
      name: s.payroll_employees?.name ?? 'Employee',
      gross: Number(s.gross),
      tax: Number(s.tax),
      employeeNi: Number(s.employee_ni),
      employerNi: Number(s.employer_ni),
      studentLoan: Number(s.student_loan),
      postgradLoan: Number(s.postgrad_loan),
      net: Number(s.net),
      taxCode: s.tax_code,
      niCategory: s.ni_category,
      details: s.details,
    })),
  }))
}

export async function getPayrollSettings(supabase: SupabaseClient): Promise<PayrollSettings> {
  const { data } = await supabase
    .from('os_company_settings')
    .select('paye_reference, accounts_office_reference, employment_allowance')
    .eq('key', 'default')
    .maybeSingle<{ paye_reference: string | null; accounts_office_reference: string | null; employment_allowance: boolean | null }>()
  return {
    payeReference: data?.paye_reference ?? null,
    accountsOfficeReference: data?.accounts_office_reference ?? null,
    employmentAllowance: Boolean(data?.employment_allowance),
  }
}

/** Each employee's totals from the pay runs before this period in the tax year. */
export function yearToDate(runs: PayRunRow[], taxYear: number, beforePeriod: number): Map<string, YearToDate> {
  const out = new Map<string, YearToDate>()
  for (const r of runs) {
    if (r.taxYear !== taxYear || r.period >= beforePeriod) continue
    for (const s of r.payslips) {
      const y = out.get(s.employeeId) ?? { ...EMPTY_YTD }
      out.set(s.employeeId, {
        gross: roundMoney(y.gross + s.gross),
        tax: roundMoney(y.tax + s.tax),
        employeeNi: roundMoney(y.employeeNi + s.employeeNi),
        employerNi: roundMoney(y.employerNi + s.employerNi),
        studentLoan: roundMoney(y.studentLoan + s.studentLoan),
        postgradLoan: roundMoney(y.postgradLoan + s.postgradLoan),
      })
    }
  }
  return out
}

/** Works out a pay run from what is in the database, without saving it. */
export async function previewPayRun(
  supabase: SupabaseClient,
  payDate: string,
  overrides?: Record<string, number>
): Promise<{ run: RunResult; employees: EmployeeRow[]; runs: PayRunRow[] } | { error: string }> {
  const [employees, runs, settings] = await Promise.all([listEmployees(supabase), listPayRuns(supabase), getPayrollSettings(supabase)])
  const taxYear = taxYearOf(payDate)
  const period = taxMonthOf(payDate)
  const same = runs.find((r) => r.taxYear === taxYear && r.period === period)
  if (same) return { error: `Month ${period} of ${taxYearLabel(taxYear)} is already run, paid ${same.payDate}. Delete it first to run it again.` }
  const later = runs.find((r) => r.taxYear === taxYear && r.period > period)
  if (later) return { error: `Month ${later.period} of ${taxYearLabel(taxYear)} is already run. Pay runs go in order.` }
  const rates = ratesFor(taxYear)
  const used = runs.filter((r) => r.taxYear === taxYear).reduce((s, r) => s + r.employmentAllowance, 0)
  const allowanceLeft = settings.employmentAllowance && rates ? roundMoney(rates.employmentAllowance - used) : 0
  const run = calculateRun({ payDate, employees, ytd: yearToDate(runs, taxYear, period), allowanceLeft, overrides })
  if ('error' in run) return run
  return { run, employees, runs }
}

/** Saves a pay run, its payslips and its journal. */
export async function postPayRun(
  supabase: SupabaseClient,
  userId: string,
  payDate: string,
  overrides?: Record<string, number>
): Promise<{ id: string } | { error: string }> {
  const preview = await previewPayRun(supabase, payDate, overrides)
  if ('error' in preview) return preview
  const { run, employees } = preview
  const lines = payRunJournalLines(run, employees)
  const { data: payRun, error } = await supabase
    .from('pay_runs')
    .insert({ tax_year: run.taxYear, period: run.period, pay_date: payDate, employment_allowance: run.employmentAllowance, created_by: userId })
    .select('id')
    .single<{ id: string }>()
  if (error) return { error: error.message }
  const { error: slipsErr } = await supabase.from('payslips').insert(
    run.payslips.map((p) => ({
      pay_run_id: payRun.id,
      employee_id: p.employeeId,
      gross: p.gross,
      tax: p.tax,
      employee_ni: p.employeeNi,
      employer_ni: p.employerNi,
      student_loan: p.studentLoan,
      postgrad_loan: p.postgradLoan,
      net: p.net,
      tax_code: p.taxCode,
      ni_category: p.niCategory,
      details: p.details,
    }))
  )
  if (slipsErr) {
    await supabase.from('pay_runs').delete().eq('id', payRun.id)
    return { error: slipsErr.message }
  }
  if (lines.length > 0) {
    try {
      const journalId = await insertJournal(supabase, userId, {
        date: payDate,
        kind: 'salary',
        reference: `PAY-${taxYearLabel(run.taxYear)}-M${run.period}`,
        description: `Payroll, month ${run.period} ${taxYearLabel(run.taxYear)}`,
        lines,
      })
      await supabase.from('pay_runs').update({ journal_id: journalId }).eq('id', payRun.id)
    } catch (err) {
      await supabase.from('pay_runs').delete().eq('id', payRun.id)
      return { error: err instanceof Error ? err.message : 'Could not post the journal' }
    }
  }
  return { id: payRun.id }
}
