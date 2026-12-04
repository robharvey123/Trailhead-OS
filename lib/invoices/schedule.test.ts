import { describe, expect, it } from 'vitest'
import { daysBetween, formatInvoiceDate, nextReminder, reminderCopy, reminderStageFor } from '@/lib/invoices/schedule'

const none = new Set<string>()

describe('reminderStageFor', () => {
  it('fires each stage inside its window', () => {
    expect(reminderStageFor({ today: '2027-01-07', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBe('pre_due')
    expect(reminderStageFor({ today: '2027-01-10', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBe('due')
    expect(reminderStageFor({ today: '2027-01-17', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBe('overdue_7')
    expect(reminderStageFor({ today: '2027-01-24', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBe('overdue_14')
    expect(reminderStageFor({ today: '2027-02-09', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBe('overdue_30')
  })

  it('is quiet between windows and after the last one', () => {
    expect(reminderStageFor({ today: '2027-01-14', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBeNull()
    expect(reminderStageFor({ today: '2027-03-30', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBeNull()
    expect(reminderStageFor({ today: '2026-12-01', dueDate: '2027-01-10', sentStages: none, lastContact: null })).toBeNull()
  })

  it('never repeats a stage', () => {
    expect(reminderStageFor({ today: '2027-01-11', dueDate: '2027-01-10', sentStages: new Set(['due']), lastContact: null })).toBeNull()
  })

  it('holds off for two days after any contact', () => {
    expect(reminderStageFor({ today: '2027-01-08', dueDate: '2027-01-10', sentStages: none, lastContact: '2027-01-07T15:00:00Z' })).toBeNull()
    expect(reminderStageFor({ today: '2027-01-09', dueDate: '2027-01-10', sentStages: none, lastContact: '2027-01-07T15:00:00Z' })).toBe('pre_due')
  })

  it('needs a due date', () => {
    expect(reminderStageFor({ today: '2027-01-10', dueDate: null, sentStages: none, lastContact: null })).toBeNull()
  })
})

describe('nextReminder', () => {
  it('points at the next unsent stage', () => {
    expect(nextReminder('2027-01-10', '2027-01-01', none)).toEqual({ stage: 'pre_due', date: '2027-01-07' })
    expect(nextReminder('2027-01-10', '2027-01-12', new Set(['pre_due', 'due']))).toEqual({ stage: 'overdue_7', date: '2027-01-17' })
    expect(nextReminder('2027-01-10', '2027-01-08', none)).toEqual({ stage: 'pre_due', date: '2027-01-08' })
    expect(nextReminder('2027-01-10', '2027-04-01', none)).toBeNull()
  })
})

describe('copy', () => {
  it('formats dates and days across a clock change', () => {
    expect(formatInvoiceDate('2027-01-04')).toBe('4 Jan 2027')
    expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2)
  })

  it('never uses an em dash', () => {
    for (const stage of ['pre_due', 'due', 'overdue_7', 'overdue_14', 'overdue_30', 'manual'] as const) {
      const c = reminderCopy(stage, { invoice_number: 'TH-0031', due_date: '2027-01-10' }, '£1,200.00')
      expect(c.subject + c.message).not.toContain('—')
      expect(c.message).toContain('TH-0031')
    }
  })
})
