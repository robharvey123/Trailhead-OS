// Payroll: PAYE income tax, Class 1 NI and student loans, worked out the way
// HMRC's Basic PAYE Tools does, so the figures match when the FPS is keyed in.
// Pure.
//
// Rates from HMRC "Rates and thresholds for employers" 2025 to 2026 and
// 2026 to 2027, checked on gov.uk on 5 December 2026.

import { roundMoney } from '@/lib/types'
import type { JournalLineInput } from './journals'

export const DIRECTORS_SALARY_CODE = '7000'
export const EMPLOYER_NI_CODE = '7010'
export const STAFF_SALARY_CODE = '7020'
export const PAYE_CODE = '2210'
export const NET_WAGES_CODE = '2230'

interface Band {
  rate: number
  /** Width of the band in taxable pay a year. Infinity for the top band. */
  width: number
}

interface Thresholds {
  annual: number
  monthly: number
  weekly: number
}

export interface TaxYearRates {
  /** The year the tax year starts in: 2026 is 6 April 2026 to 5 April 2027. */
  year: number
  bands: Band[]
  scottishBands: Band[] | null
  lel: Thresholds
  pt: Thresholds
  st: Thresholds
  uel: Thresholds
  employeeMainRate: number
  employeeUpperRate: number
  employerRate: number
  employmentAllowance: number
  studentLoan: Record<'1' | '2' | '4' | '5', number>
  studentLoanRate: number
  postgradThreshold: number
  postgradRate: number
}

const RUK_BANDS: Band[] = [
  { rate: 0.2, width: 37700 },
  { rate: 0.4, width: 125140 - 37700 },
  { rate: 0.45, width: Infinity },
]

export const RATES: Record<number, TaxYearRates> = {
  2025: {
    year: 2025,
    bands: RUK_BANDS,
    scottishBands: [
      { rate: 0.19, width: 2827 },
      { rate: 0.2, width: 12094 },
      { rate: 0.21, width: 16171 },
      { rate: 0.42, width: 31338 },
      { rate: 0.45, width: 50140 },
      { rate: 0.48, width: Infinity },
    ],
    lel: { annual: 6500, monthly: 542, weekly: 125 },
    pt: { annual: 12570, monthly: 1048, weekly: 242 },
    st: { annual: 5000, monthly: 417, weekly: 96 },
    uel: { annual: 50270, monthly: 4189, weekly: 967 },
    employeeMainRate: 0.08,
    employeeUpperRate: 0.02,
    employerRate: 0.15,
    employmentAllowance: 10500,
    studentLoan: { '1': 26065, '2': 28470, '4': 32745, '5': 25000 },
    studentLoanRate: 0.09,
    postgradThreshold: 21000,
    postgradRate: 0.06,
  },
  2026: {
    year: 2026,
    bands: RUK_BANDS,
    scottishBands: [
      { rate: 0.19, width: 3967 },
      { rate: 0.2, width: 16956 - 3967 },
      { rate: 0.21, width: 31092 - 16956 },
      { rate: 0.42, width: 62430 - 31092 },
      { rate: 0.45, width: 125140 - 62430 },
      { rate: 0.48, width: Infinity },
    ],
    lel: { annual: 6708, monthly: 559, weekly: 129 },
    pt: { annual: 12570, monthly: 1048, weekly: 242 },
    st: { annual: 5000, monthly: 417, weekly: 96 },
    uel: { annual: 50270, monthly: 4189, weekly: 967 },
    employeeMainRate: 0.08,
    employeeUpperRate: 0.02,
    employerRate: 0.15,
    employmentAllowance: 10500,
    studentLoan: { '1': 26900, '2': 29385, '4': 33795, '5': 25000 },
    studentLoanRate: 0.09,
    postgradThreshold: 21000,
    postgradRate: 0.06,
  },
}

export function ratesFor(taxYear: number): TaxYearRates | null {
  return RATES[taxYear] ?? null
}

// ── Dates ───────────────────────────────────────────────

/** The year the tax year containing this date starts in. */
export function taxYearOf(date: string): number {
  const y = Number(date.slice(0, 4))
  return date.slice(5) >= '04-06' ? y : y - 1
}

/** Tax month 1 to 12: month 1 is 6 April to 5 May. */
export function taxMonthOf(date: string): number {
  const ty = taxYearOf(date)
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7))
  const d = Number(date.slice(8, 10))
  return (y - ty) * 12 + (m - 4) + (d >= 6 ? 1 : 0)
}

/** Tax week 1 to 53: week 1 is 6 to 12 April. */
export function taxWeekOf(date: string): number {
  const start = Date.UTC(taxYearOf(date), 3, 6)
  const days = Math.floor((Date.parse(`${date}T00:00:00Z`) - start) / 86400000)
  return Math.floor(days / 7) + 1
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)

/** First and last day of a tax month. */
export function taxMonthRange(taxYear: number, period: number): { start: string; end: string } {
  return { start: iso(taxYear, 3 + period, 6), end: iso(taxYear, 4 + period, 5) }
}

/** Pay HMRC by the 22nd after the tax month ends (paying electronically). */
export function p32DueDate(taxYear: number, period: number): string {
  return iso(taxYear, 4 + period, 22)
}

export const taxYearLabel = (y: number) => `${y}/${String((y + 1) % 100).padStart(2, '0')}`

// ── Tax codes ───────────────────────────────────────────

export interface TaxCode {
  scottish: boolean
  /** 'allowance' covers the usual nnnnL style codes and 0T. */
  kind: 'allowance' | 'K' | 'flat' | 'NT'
  /** Allowance (or K addition) a year in pounds. */
  amount: number
  /** For flat codes: which band's rate (BR = 0, D0 = 1, D1 = 2 ...). */
  bandIndex: number
  nonCumulative: boolean
}

export function parseTaxCode(raw: string, week1Month1 = false): TaxCode | { error: string } {
  let code = raw.toUpperCase().replace(/\s+/g, '')
  let nonCumulative = week1Month1
  for (const suffix of ['W1', 'M1', 'X']) {
    if (code.length > suffix.length + 1 && code.endsWith(suffix)) {
      code = code.slice(0, -suffix.length)
      nonCumulative = true
    }
  }
  let scottish = false
  if (code.startsWith('S')) {
    scottish = true
    code = code.slice(1)
  } else if (code.startsWith('C')) {
    code = code.slice(1) // Welsh rates are the same as England's
  }
  const base = { scottish, nonCumulative, amount: 0, bandIndex: 0 }
  if (code === 'NT') return { ...base, kind: 'NT' }
  if (code === 'BR') return { ...base, kind: 'flat', bandIndex: scottish ? 1 : 0 }
  const d = /^D(\d)$/.exec(code)
  if (d) return { ...base, kind: 'flat', bandIndex: Number(d[1]) + (scottish ? 2 : 1) }
  if (code === '0T') return { ...base, kind: 'allowance' }
  const k = /^K(\d+)$/.exec(code)
  if (k) return { ...base, kind: 'K', amount: Number(k[1]) * 10 + 9 }
  const n = /^(\d+)[LMNT]$/.exec(code)
  if (n) return { ...base, kind: 'allowance', amount: Number(n[1]) * 10 + 9 }
  return { error: `Tax code ${raw} is not one this payroll understands` }
}

// ── Income tax ──────────────────────────────────────────

const floorPence = (n: number) => Math.floor(roundMoney(n) * 100 + 1e-6) / 100
const ceilPence = (n: number) => Math.ceil(n * 100 - 1e-6) / 100

export interface TaxResult {
  tax: number
  taxToDate: number
  taxableToDate: number
  freePayToDate: number
}

/**
 * Tax for one monthly period. Cumulative codes look at pay and tax to date;
 * week 1/month 1 codes treat each month on its own.
 */
export function incomeTax(input: {
  code: TaxCode
  rates: TaxYearRates
  period: number
  pay: number
  payToDate: number
  taxPaidToDate: number
}): TaxResult | { error: string } {
  const { code, rates, pay } = input
  const bands = code.scottish ? rates.scottishBands : rates.bands
  if (!bands) return { error: `No Scottish rates for ${taxYearLabel(rates.year)}` }
  const n = code.nonCumulative ? 1 : input.period
  const grossToDate = code.nonCumulative ? pay : input.payToDate + pay
  const paidToDate = code.nonCumulative ? 0 : input.taxPaidToDate

  if (code.kind === 'NT') return { tax: 0, taxToDate: paidToDate, taxableToDate: 0, freePayToDate: 0 }

  if (code.kind === 'flat') {
    const band = bands[Math.min(code.bandIndex, bands.length - 1)]
    const taxable = Math.floor(grossToDate)
    const due = floorPence(taxable * band.rate)
    return { tax: roundMoney(due - paidToDate), taxToDate: due, taxableToDate: taxable, freePayToDate: 0 }
  }

  const freePay = code.kind === 'allowance' ? ceilPence((code.amount * n) / 12) : 0
  const addPay = code.kind === 'K' ? ceilPence((code.amount * n) / 12) : 0
  const taxable = Math.max(0, Math.floor(grossToDate - freePay + addPay + 1e-6))
  let left = taxable
  let due = 0
  for (const b of bands) {
    if (left <= 0) break
    const limit = b.width === Infinity ? Infinity : Math.ceil((b.width * n) / 12)
    const slice = Math.min(left, limit)
    due += slice * b.rate
    left -= slice
  }
  due = floorPence(due)
  let tax = roundMoney(due - paidToDate)
  // K codes: never take more than half the pay in tax (the regulatory limit).
  if (code.kind === 'K') tax = Math.min(tax, floorPence(pay * 0.5))
  return { tax, taxToDate: roundMoney(paidToDate + tax), taxableToDate: taxable, freePayToDate: freePay }
}

// ── National Insurance ──────────────────────────────────

export type NiCategory = 'A' | 'C' | 'H' | 'M' | 'X'

export interface NiThresholds {
  lel: number
  pt: number
  st: number
  uel: number
}

export interface NiResult {
  employee: number
  employer: number
  /** Earnings in each band, as on a payslip and the FPS. */
  bands: { toLel: number; lelToPt: number; ptToUel: number; aboveUel: number }
}

const pos = (n: number) => Math.max(0, n)

/** HMRC's exact percentage method: to the nearest penny, half a penny rounds down. */
const roundNi = (n: number) => Math.max(0, Math.ceil(n * 100 - 0.5 - 1e-9) / 100)

/** Class 1 NI on earnings for an earnings period with these thresholds. */
export function niOn(earnings: number, t: NiThresholds, category: NiCategory, rates: TaxYearRates): NiResult {
  const bands = {
    toLel: roundMoney(Math.min(earnings, t.lel)),
    lelToPt: roundMoney(pos(Math.min(earnings, t.pt) - t.lel)),
    ptToUel: roundMoney(pos(Math.min(earnings, t.uel) - t.pt)),
    aboveUel: roundMoney(pos(earnings - t.uel)),
  }
  if (earnings < t.lel || category === 'X') return { employee: 0, employer: 0, bands }
  const employee =
    category === 'C' ? 0 : roundNi(pos(Math.min(earnings, t.uel) - t.pt) * rates.employeeMainRate + pos(earnings - t.uel) * rates.employeeUpperRate)
  // Under 21s (M) and apprentices under 25 (H): employer pays nothing up to the upper secondary threshold (the UEL).
  const employerFrom = category === 'M' || category === 'H' ? t.uel : t.st
  const employer = roundNi(pos(earnings - employerFrom) * rates.employerRate)
  return { employee, employer, bands }
}

/**
 * The thresholds a director's NI is worked out against: the whole year, or
 * pro rata from the tax week they were appointed when that was this year.
 */
export function directorThresholds(rates: TaxYearRates, directorSince: string | null): { t: NiThresholds; weeks: number } {
  const annual = { lel: rates.lel.annual, pt: rates.pt.annual, st: rates.st.annual, uel: rates.uel.annual }
  if (!directorSince || taxYearOf(directorSince) !== rates.year) return { t: annual, weeks: 52 }
  const week = taxWeekOf(directorSince)
  const weeks = Math.max(1, 53 - week)
  if (weeks >= 52) return { t: annual, weeks: 52 }
  return {
    t: { lel: rates.lel.weekly * weeks, pt: rates.pt.weekly * weeks, st: rates.st.weekly * weeks, uel: rates.uel.weekly * weeks },
    weeks,
  }
}

// ── A pay run ───────────────────────────────────────────

export interface Employee {
  id: string
  name: string
  shareholderId: string | null
  /** Net pay goes to the director's loan account when they have one. */
  dlaCode: string | null
  taxCode: string
  week1Month1: boolean
  niCategory: NiCategory
  isDirector: boolean
  directorSince: string | null
  studentLoanPlan: '1' | '2' | '4' | '5' | null
  postgradLoan: boolean
  annualSalary: number
  startDate: string | null
  leaveDate: string | null
  archived: boolean
}

export interface YearToDate {
  gross: number
  tax: number
  employeeNi: number
  employerNi: number
  studentLoan: number
  postgradLoan: number
}

export const EMPTY_YTD: YearToDate = { gross: 0, tax: 0, employeeNi: 0, employerNi: 0, studentLoan: 0, postgradLoan: 0 }

export interface Payslip {
  employeeId: string
  name: string
  gross: number
  tax: number
  employeeNi: number
  employerNi: number
  studentLoan: number
  postgradLoan: number
  net: number
  taxCode: string
  niCategory: NiCategory
  details: {
    taxableToDate: number
    freePayToDate: number
    niBands: NiResult['bands']
    /** Year to date after this payslip. */
    ytd: YearToDate
    directorWeeks: number | null
  }
}

/** Whether someone is on the payroll in this tax month. */
export function onPayroll(e: Employee, taxYear: number, period: number): boolean {
  if (e.archived) return false
  const { start, end } = taxMonthRange(taxYear, period)
  if (e.startDate && e.startDate > end) return false
  if (e.leaveDate && e.leaveDate < start) return false
  return true
}

export function monthlyPay(e: Employee): number {
  return roundMoney(e.annualSalary / 12)
}

export function calculatePayslip(input: {
  employee: Employee
  rates: TaxYearRates
  period: number
  gross: number
  ytd: YearToDate
}): Payslip | { error: string } {
  const { employee: e, rates, period, ytd } = input
  const gross = roundMoney(input.gross)
  if (gross < 0) return { error: `${e.name}: pay can't be negative` }
  const code = parseTaxCode(e.taxCode, e.week1Month1)
  if ('error' in code) return { error: `${e.name}: ${code.error}` }
  const tax = incomeTax({ code, rates, period, pay: gross, payToDate: ytd.gross, taxPaidToDate: ytd.tax })
  if ('error' in tax) return { error: `${e.name}: ${tax.error}` }

  let employeeNi: number
  let employerNi: number
  let bands: NiResult['bands']
  let directorWeeks: number | null = null
  let studentLoan = 0
  let postgradLoan = 0
  if (e.isDirector) {
    // Annual earnings period: NI on pay to date against the year's thresholds,
    // less what has already been taken.
    const { t, weeks } = directorThresholds(rates, e.directorSince)
    directorWeeks = weeks
    const toDate = niOn(ytd.gross + gross, t, e.niCategory, rates)
    const before = niOn(ytd.gross, t, e.niCategory, rates)
    employeeNi = roundMoney(toDate.employee - ytd.employeeNi)
    employerNi = roundMoney(toDate.employer - ytd.employerNi)
    bands = {
      toLel: roundMoney(toDate.bands.toLel - before.bands.toLel),
      lelToPt: roundMoney(toDate.bands.lelToPt - before.bands.lelToPt),
      ptToUel: roundMoney(toDate.bands.ptToUel - before.bands.ptToUel),
      aboveUel: roundMoney(toDate.bands.aboveUel - before.bands.aboveUel),
    }
    const share = weeks / 52
    if (e.studentLoanPlan) {
      const due = Math.floor(pos(ytd.gross + gross - rates.studentLoan[e.studentLoanPlan] * share) * rates.studentLoanRate)
      studentLoan = pos(roundMoney(due - ytd.studentLoan))
    }
    if (e.postgradLoan) {
      const due = Math.floor(pos(ytd.gross + gross - rates.postgradThreshold * share) * rates.postgradRate)
      postgradLoan = pos(roundMoney(due - ytd.postgradLoan))
    }
  } else {
    const ni = niOn(gross, { lel: rates.lel.monthly, pt: rates.pt.monthly, st: rates.st.monthly, uel: rates.uel.monthly }, e.niCategory, rates)
    employeeNi = ni.employee
    employerNi = ni.employer
    bands = ni.bands
    if (e.studentLoanPlan) studentLoan = Math.floor(pos(gross - rates.studentLoan[e.studentLoanPlan] / 12) * rates.studentLoanRate)
    if (e.postgradLoan) postgradLoan = Math.floor(pos(gross - rates.postgradThreshold / 12) * rates.postgradRate)
  }

  const net = roundMoney(gross - tax.tax - employeeNi - studentLoan - postgradLoan)
  return {
    employeeId: e.id,
    name: e.name,
    gross,
    tax: tax.tax,
    employeeNi,
    employerNi,
    studentLoan,
    postgradLoan,
    net,
    taxCode: e.taxCode.toUpperCase().replace(/\s+/g, '') + (e.week1Month1 ? ' M1' : ''),
    niCategory: e.niCategory,
    details: {
      taxableToDate: tax.taxableToDate,
      freePayToDate: tax.freePayToDate,
      niBands: bands,
      ytd: {
        gross: roundMoney(ytd.gross + gross),
        tax: roundMoney(ytd.tax + tax.tax),
        employeeNi: roundMoney(ytd.employeeNi + employeeNi),
        employerNi: roundMoney(ytd.employerNi + employerNi),
        studentLoan: roundMoney(ytd.studentLoan + studentLoan),
        postgradLoan: roundMoney(ytd.postgradLoan + postgradLoan),
      },
      directorWeeks,
    },
  }
}

export interface RunResult {
  taxYear: number
  period: number
  payslips: Payslip[]
  /** Employment Allowance set against this month's employer NI. */
  employmentAllowance: number
  totals: { gross: number; tax: number; employeeNi: number; employerNi: number; studentLoans: number; net: number; dueToHmrc: number }
  warnings: string[]
}

/**
 * Works out a month's pay run.
 * ytd: each employee's totals from earlier pay runs in the same tax year.
 * allowanceLeft: Employment Allowance not yet used this tax year (0 when not claimed).
 */
export function calculateRun(input: {
  payDate: string
  employees: Employee[]
  ytd: Map<string, YearToDate>
  overrides?: Record<string, number>
  allowanceLeft: number
}): RunResult | { error: string } {
  const taxYear = taxYearOf(input.payDate)
  const period = taxMonthOf(input.payDate)
  const rates = ratesFor(taxYear)
  if (!rates) return { error: `Payroll rates for ${taxYearLabel(taxYear)} aren't loaded yet` }
  const people = input.employees.filter((e) => onPayroll(e, taxYear, period))
  if (people.length === 0) return { error: 'Nobody is on the payroll for that month' }
  const payslips: Payslip[] = []
  for (const e of people) {
    const gross = input.overrides?.[e.id] ?? monthlyPay(e)
    const slip = calculatePayslip({ employee: e, rates, period, gross, ytd: input.ytd.get(e.id) ?? EMPTY_YTD })
    if ('error' in slip) return slip
    payslips.push(slip)
  }
  const sum = (f: (p: Payslip) => number) => roundMoney(payslips.reduce((s, p) => s + f(p), 0))
  const employerNi = sum((p) => p.employerNi)
  const employmentAllowance = roundMoney(Math.min(pos(input.allowanceLeft), pos(employerNi)))
  const tax = sum((p) => p.tax)
  const employeeNi = sum((p) => p.employeeNi)
  const studentLoans = sum((p) => p.studentLoan + p.postgradLoan)

  const warnings: string[] = []
  if (input.allowanceLeft > 0) {
    const aboveSt = payslips.filter((p) => p.details.ytd.gross > rates.st.annual * (period / 12))
    const directorsOnly = aboveSt.length === 1 && people.find((e) => e.id === aboveSt[0].employeeId)?.isDirector
    if (directorsOnly) warnings.push(`Only one person, a director, is paid above the secondary threshold. The company can't claim Employment Allowance like that.`)
  }
  for (const p of payslips) {
    const e = people.find((x) => x.id === p.employeeId)
    if (e && !e.dlaCode && e.shareholderId) warnings.push(`${p.name} has no loan account, so their net pay goes to ${NET_WAGES_CODE} Net wages payable.`)
    if (p.net < 0) warnings.push(`${p.name}'s net pay is negative. Check the tax code.`)
  }

  return {
    taxYear,
    period,
    payslips,
    employmentAllowance,
    totals: {
      gross: sum((p) => p.gross),
      tax,
      employeeNi,
      employerNi,
      studentLoans,
      net: sum((p) => p.net),
      dueToHmrc: roundMoney(tax + employeeNi + employerNi + studentLoans - employmentAllowance),
    },
    warnings,
  }
}

/**
 * The journal for a pay run. Gross pay to salaries, employer NI to its cost,
 * deductions and employer NI owed to HMRC (less Employment Allowance), and
 * net pay owed to each person: their loan account or net wages payable.
 */
export function payRunJournalLines(run: RunResult, employees: Employee[]): JournalLineInput[] {
  const byId = new Map(employees.map((e) => [e.id, e]))
  const lines: JournalLineInput[] = []
  for (const p of run.payslips) {
    const e = byId.get(p.employeeId)
    if (p.gross > 0) lines.push({ accountCode: e?.isDirector ? DIRECTORS_SALARY_CODE : STAFF_SALARY_CODE, debit: p.gross, credit: 0, description: `Salary, ${p.name}` })
    if (p.employerNi > 0) lines.push({ accountCode: EMPLOYER_NI_CODE, debit: p.employerNi, credit: 0, description: `Employer's NI, ${p.name}` })
    if (p.net > 0) lines.push({ accountCode: e?.dlaCode ?? NET_WAGES_CODE, debit: 0, credit: p.net, description: `Net pay, ${p.name}` })
    if (p.net < 0) lines.push({ accountCode: e?.dlaCode ?? NET_WAGES_CODE, debit: -p.net, credit: 0, description: `Net pay, ${p.name}` })
    const toHmrc = roundMoney(p.tax + p.employeeNi + p.studentLoan + p.postgradLoan + p.employerNi)
    if (toHmrc > 0) lines.push({ accountCode: PAYE_CODE, debit: 0, credit: toHmrc, description: `PAYE and NI, ${p.name}` })
    if (toHmrc < 0) lines.push({ accountCode: PAYE_CODE, debit: -toHmrc, credit: 0, description: `Tax refund, ${p.name}` })
  }
  if (run.employmentAllowance > 0) {
    lines.push({ accountCode: PAYE_CODE, debit: run.employmentAllowance, credit: 0, description: 'Employment Allowance' })
    lines.push({ accountCode: EMPLOYER_NI_CODE, debit: 0, credit: run.employmentAllowance, description: 'Employment Allowance' })
  }
  return lines
}

// ── P32 ─────────────────────────────────────────────────

export interface P32Month {
  period: number
  tax: number
  employeeNi: number
  employerNi: number
  studentLoans: number
  employmentAllowance: number
  due: number
  dueDate: string
}

export function p32(taxYear: number, runs: Array<{ period: number; employmentAllowance: number; payslips: Array<Pick<Payslip, 'tax' | 'employeeNi' | 'employerNi' | 'studentLoan' | 'postgradLoan'>> }>): P32Month[] {
  return runs
    .map((r) => {
      const sum = (f: (p: (typeof r.payslips)[number]) => number) => roundMoney(r.payslips.reduce((s, p) => s + f(p), 0))
      const tax = sum((p) => p.tax)
      const employeeNi = sum((p) => p.employeeNi)
      const employerNi = sum((p) => p.employerNi)
      const studentLoans = sum((p) => p.studentLoan + p.postgradLoan)
      return {
        period: r.period,
        tax,
        employeeNi,
        employerNi,
        studentLoans,
        employmentAllowance: r.employmentAllowance,
        due: roundMoney(tax + employeeNi + employerNi + studentLoans - r.employmentAllowance),
        dueDate: p32DueDate(taxYear, r.period),
      }
    })
    .sort((a, b) => a.period - b.period)
}
