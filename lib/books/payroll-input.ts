// Checks the employee form. Pure.

import { parseTaxCode } from './payroll'

const DATE = /^\d{4}-\d{2}-\d{2}$/
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const date = (v: unknown) => (typeof v === 'string' && DATE.test(v) ? v : null)

export interface EmployeeDbInput {
  name: string
  shareholder_id: string | null
  ni_number: string | null
  date_of_birth: string | null
  address: string | null
  payroll_id: string | null
  tax_code: string
  week1_month1: boolean
  ni_category: string
  is_director: boolean
  director_since: string | null
  student_loan_plan: string | null
  postgrad_loan: boolean
  annual_salary: number
  start_date: string | null
  leave_date: string | null
  archived: boolean
}

export function parseEmployee(body: Record<string, unknown>): EmployeeDbInput | { error: string } {
  const name = text(body.name, 120)
  if (!name) return { error: 'Enter a name' }
  const taxCode = (text(body.tax_code, 20) ?? '1257L').toUpperCase().replace(/\s+/g, '')
  const parsed = parseTaxCode(taxCode)
  if ('error' in parsed) return parsed
  const category = text(body.ni_category, 1)?.toUpperCase() ?? 'A'
  if (!['A', 'C', 'H', 'M', 'X'].includes(category)) return { error: 'NI category must be A, C, H, M or X' }
  const plan = text(body.student_loan_plan, 1)
  if (plan && !['1', '2', '4', '5'].includes(plan)) return { error: 'Student loan plan must be 1, 2, 4 or 5' }
  const salary = Number(body.annual_salary ?? 0)
  if (!Number.isFinite(salary) || salary < 0) return { error: 'Enter the annual salary' }
  const ni = text(body.ni_number, 13)?.toUpperCase().replace(/\s+/g, '') ?? null
  if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return { error: 'That NI number doesn’t look right (like QQ123456C)' }
  const isDirector = Boolean(body.is_director)
  return {
    name,
    shareholder_id: text(body.shareholder_id, 40),
    ni_number: ni,
    date_of_birth: date(body.date_of_birth),
    address: text(body.address, 300),
    payroll_id: text(body.payroll_id, 40),
    tax_code: taxCode,
    week1_month1: Boolean(body.week1_month1),
    ni_category: category,
    is_director: isDirector,
    director_since: isDirector ? date(body.director_since) : null,
    student_loan_plan: plan,
    postgrad_loan: Boolean(body.postgrad_loan),
    annual_salary: Math.round(salary * 100) / 100,
    start_date: date(body.start_date),
    leave_date: date(body.leave_date),
    archived: Boolean(body.archived),
  }
}
