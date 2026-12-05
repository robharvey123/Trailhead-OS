import { describe, expect, it } from 'vitest'
import {
  EMPTY_YTD,
  calculatePayslip,
  calculateRun,
  directorThresholds,
  incomeTax,
  p32,
  p32DueDate,
  parseTaxCode,
  payRunJournalLines,
  RATES,
  taxMonthOf,
  taxMonthRange,
  taxYearOf,
  type Employee,
  type TaxCode,
  type YearToDate,
} from '@/lib/books/payroll'
import { journalTotals } from '@/lib/books/journals'

const R = RATES[2026]
const code = (raw: string) => parseTaxCode(raw) as TaxCode

const emp = (over: Partial<Employee> = {}): Employee => ({
  id: 'rob',
  name: 'Rob',
  shareholderId: 'sh-rob',
  dlaCode: '2501',
  taxCode: '1257L',
  week1Month1: false,
  niCategory: 'A',
  isDirector: true,
  directorSince: '2026-01-10',
  studentLoanPlan: null,
  postgradLoan: false,
  annualSalary: 12570,
  startDate: null,
  leaveDate: null,
  archived: false,
  ...over,
})

describe('tax year dates', () => {
  it('works out tax years and months', () => {
    expect(taxYearOf('2026-04-05')).toBe(2025)
    expect(taxYearOf('2026-04-06')).toBe(2026)
    expect(taxMonthOf('2026-04-06')).toBe(1)
    expect(taxMonthOf('2026-05-05')).toBe(1)
    expect(taxMonthOf('2026-05-06')).toBe(2)
    expect(taxMonthOf('2026-12-31')).toBe(9)
    expect(taxMonthOf('2027-04-05')).toBe(12)
    expect(taxMonthRange(2026, 9)).toEqual({ start: '2026-12-06', end: '2027-01-05' })
    expect(p32DueDate(2026, 9)).toBe('2027-01-22')
    expect(p32DueDate(2026, 12)).toBe('2027-04-22')
  })
})

describe('tax codes', () => {
  it('parses the usual codes', () => {
    expect(code('1257L')).toMatchObject({ kind: 'allowance', amount: 12579, scottish: false, nonCumulative: false })
    expect(code('S1257L')).toMatchObject({ scottish: true })
    expect(code('C1257L')).toMatchObject({ scottish: false })
    expect(code('1257L M1')).toMatchObject({ nonCumulative: true })
    expect(code('K100')).toMatchObject({ kind: 'K', amount: 1009 })
    expect(code('BR')).toMatchObject({ kind: 'flat', bandIndex: 0 })
    expect(code('D0')).toMatchObject({ kind: 'flat', bandIndex: 1 })
    expect(code('NT')).toMatchObject({ kind: 'NT' })
    expect(parseTaxCode('ZZ9')).toHaveProperty('error')
  })
})

describe('income tax', () => {
  it('matches HMRC tables for 1257L on £3,000 in month 1', () => {
    const r = incomeTax({ code: code('1257L'), rates: R, period: 1, pay: 3000, payToDate: 0, taxPaidToDate: 0 })
    expect(r).toMatchObject({ tax: 390.2, taxableToDate: 1951 })
  })
  it('takes no tax on £1,047.50 a month all year', () => {
    let paid = 0
    for (let m = 1; m <= 12; m++) {
      const r = incomeTax({ code: code('1257L'), rates: R, period: m, pay: 1047.5, payToDate: 1047.5 * (m - 1), taxPaidToDate: paid })
      if ('error' in r) throw new Error(r.error)
      paid += r.tax
    }
    expect(paid).toBe(0)
  })
  it('refunds through cumulative tax after a high month', () => {
    const r = incomeTax({ code: code('1257L'), rates: R, period: 2, pay: 0, payToDate: 3000, taxPaidToDate: 390.2 })
    if ('error' in r) throw new Error(r.error)
    expect(r.tax).toBeLessThan(0)
  })
  it('caps K code tax at half the pay', () => {
    const r = incomeTax({ code: code('K500'), rates: R, period: 1, pay: 100, payToDate: 0, taxPaidToDate: 0 })
    expect(r).toMatchObject({ tax: 50 })
  })
  it('flat rates BR and D0', () => {
    expect(incomeTax({ code: code('BR'), rates: R, period: 1, pay: 1000, payToDate: 0, taxPaidToDate: 0 })).toMatchObject({ tax: 200 })
    expect(incomeTax({ code: code('D0'), rates: R, period: 1, pay: 1000, payToDate: 0, taxPaidToDate: 0 })).toMatchObject({ tax: 400 })
  })
})

describe('national insurance', () => {
  it('runs a director on the annual earnings period', () => {
    let ytd: YearToDate = EMPTY_YTD
    const er: number[] = []
    for (let m = 1; m <= 12; m++) {
      const s = calculatePayslip({ employee: emp(), rates: R, period: m, gross: 1047.5, ytd })
      if ('error' in s) throw new Error(s.error)
      expect(s.employeeNi).toBe(0)
      er.push(s.employerNi)
      ytd = s.details.ytd
    }
    // Nothing until pay to date passes the £6,708 lower earnings limit in month 7,
    // then employer NI on everything above £5,000 at once.
    expect(er.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0])
    expect(er[6]).toBe(349.87)
    expect(ytd.employerNi).toBe(1135.5)
    expect(ytd.gross).toBe(12570)
  })
  it('runs staff month by month', () => {
    const s = calculatePayslip({ employee: emp({ isDirector: false }), rates: R, period: 1, gross: 1047.5, ytd: EMPTY_YTD })
    if ('error' in s) throw new Error(s.error)
    expect(s.employeeNi).toBe(0)
    expect(s.employerNi).toBe(94.57)
  })
  it('takes employee NI above the primary threshold', () => {
    const s = calculatePayslip({ employee: emp({ isDirector: false }), rates: R, period: 1, gross: 2048, ytd: EMPTY_YTD })
    if ('error' in s) throw new Error(s.error)
    expect(s.employeeNi).toBe(80)
  })
  it('pro rates a director appointed in the year', () => {
    const { t, weeks } = directorThresholds(R, '2026-10-06')
    // Appointed in tax week 27: weeks 27 to 52.
    expect(weeks).toBe(26)
    expect(t.pt).toBe(242 * 26)
    expect(directorThresholds(R, '2025-06-01').weeks).toBe(52)
  })
  it('charges no employer NI under 21 below the UEL', () => {
    const s = calculatePayslip({ employee: emp({ isDirector: false, niCategory: 'M' }), rates: R, period: 1, gross: 2000, ytd: EMPTY_YTD })
    if ('error' in s) throw new Error(s.error)
    expect(s.employerNi).toBe(0)
  })
})

describe('student loans', () => {
  it('deducts plan 2 in whole pounds', () => {
    const s = calculatePayslip({ employee: emp({ isDirector: false, studentLoanPlan: '2' }), rates: R, period: 1, gross: 3000, ytd: EMPTY_YTD })
    if ('error' in s) throw new Error(s.error)
    // 9% of (3000 - 29385 / 12) = 9% of 551.25 = 49.61, rounded down
    expect(s.studentLoan).toBe(49)
  })
})

describe('pay run', () => {
  const fran = emp({ id: 'fran', name: 'Francesca', shareholderId: 'sh-fran', dlaCode: '2502' })
  it('claims Employment Allowance and posts a balanced journal', () => {
    const r = calculateRun({ payDate: '2026-12-31', employees: [emp(), fran], ytd: new Map(), allowanceLeft: 10500 })
    if ('error' in r) throw new Error(r.error)
    expect(r.period).toBe(9)
    // No earlier runs this year, so pay to date is still under the annual thresholds.
    expect(r.totals.employerNi).toBe(0)
    const lines = payRunJournalLines(r, [emp(), fran])
    expect(journalTotals(lines).difference).toBe(0)
  })
  it('sets Employment Allowance against employer NI', () => {
    const ytd = new Map<string, YearToDate>([
      ['rob', { ...EMPTY_YTD, gross: 8380 }],
      ['fran', { ...EMPTY_YTD, gross: 8380 }],
    ])
    const r = calculateRun({ payDate: '2026-12-31', employees: [emp(), fran], ytd, allowanceLeft: 10500 })
    if ('error' in r) throw new Error(r.error)
    // (9427.50 - 5000) x 15% = 664.12 each, on the annual method
    expect(r.payslips[0].employerNi).toBe(664.12)
    expect(r.employmentAllowance).toBe(1328.24)
    expect(r.totals.dueToHmrc).toBe(0)
    expect(r.warnings).toEqual([])
    const lines = payRunJournalLines(r, [emp(), fran])
    expect(journalTotals(lines).difference).toBe(0)
    expect(lines.find((l) => l.accountCode === '2501')?.credit).toBe(1047.5)
  })
  it('warns when a sole director would claim Employment Allowance', () => {
    const r = calculateRun({ payDate: '2026-12-31', employees: [emp()], ytd: new Map([['rob', { ...EMPTY_YTD, gross: 8380 }]]), allowanceLeft: 10500 })
    if ('error' in r) throw new Error(r.error)
    expect(r.warnings[0]).toMatch(/Employment Allowance/)
  })
  it('leaves out people who have not started', () => {
    const r = calculateRun({ payDate: '2026-12-31', employees: [emp({ startDate: '2027-02-01' })], ytd: new Map(), allowanceLeft: 0 })
    expect(r).toHaveProperty('error')
  })
  it('builds a P32', () => {
    const rows = p32(2026, [{ period: 9, employmentAllowance: 10, payslips: [{ tax: 5, employeeNi: 3, employerNi: 10, studentLoan: 1, postgradLoan: 0 }] }])
    expect(rows[0]).toMatchObject({ due: 9, dueDate: '2027-01-22' })
  })
})
