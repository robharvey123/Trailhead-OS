import { describe, expect, it } from 'vitest'
import {
  daysUntil,
  formatDate,
  formatDateShort,
  formatDateTime,
  formatDuration,
  formatHours,
  formatMoney,
  formatOverdue,
  formatTime,
  formatWeekday,
  toDateInputValue,
  todayIso,
} from './format'

const NOW = new Date('2026-11-14T09:00:00Z')

describe('dates', () => {
  it('formats a calendar date without shifting it', () => {
    expect(formatDate('2026-11-13')).toBe('13 Nov 2026')
    expect(formatDate('2026-06-07')).toBe('7 Jun 2026')
  })

  it('prints September as Sep', () => {
    expect(formatDate('2026-09-22')).toBe('22 Sep 2026')
    expect(formatDateShort('2026-09-22', '—', NOW)).toBe('22 Sep')
  })

  it('adds the year to a short date only outside the current year', () => {
    expect(formatDateShort('2026-11-13', '—', NOW)).toBe('13 Nov')
    expect(formatDateShort('2025-11-13', '—', NOW)).toBe('13 Nov 2025')
  })

  it('reads an instant in Europe/London, winter and summer', () => {
    expect(formatDateTime('2026-11-13T11:31:56Z')).toBe('13 Nov 2026, 11:31')
    expect(formatDateTime('2026-07-01T11:31:00Z')).toBe('1 Jul 2026, 12:31')
    expect(formatTime('2026-07-01T23:30:00Z')).toBe('00:30')
    expect(formatDate('2026-07-01T23:30:00Z')).toBe('2 Jul 2026')
  })

  it('falls back on nothing or nonsense', () => {
    expect(formatDate(null)).toBe('—')
    expect(formatDate('not a date', 'n/a')).toBe('n/a')
    expect(formatTime('2026-11-13')).toBe('')
  })

  it('gives a weekday with a short date', () => {
    expect(formatWeekday('2026-11-09')).toBe('Mon 9 Nov')
  })

  it('builds input values in London time, not UTC', () => {
    // 23:30 UTC on 30 June is already 1 July in London (BST).
    expect(toDateInputValue(new Date('2026-06-30T23:30:00Z'))).toBe('2026-07-01')
    expect(todayIso(NOW)).toBe('2026-11-14')
    expect(toDateInputValue('2026-11-13')).toBe('2026-11-13')
  })
})

describe('overdue', () => {
  it('counts whole days from today', () => {
    expect(daysUntil('2026-11-14', NOW)).toBe(0)
    expect(daysUntil('2026-11-13', NOW)).toBe(-1)
    expect(daysUntil('2026-11-21', NOW)).toBe(7)
    expect(daysUntil(null, NOW)).toBeNull()
  })

  it('says how late something is', () => {
    expect(formatOverdue('2026-11-14', NOW)).toBe('')
    expect(formatOverdue('2026-11-13', NOW)).toBe('1 day overdue')
    expect(formatOverdue('2026-11-04', NOW)).toBe('10 days overdue')
    expect(formatOverdue('2026-09-25', NOW)).toBe('7 weeks overdue')
    expect(formatOverdue('2026-06-07', NOW)).toBe('5 months overdue')
  })
})

describe('money and hours', () => {
  it('always groups and shows two decimals', () => {
    expect(formatMoney(6770, 'GBP')).toBe('£6,770.00')
    expect(formatMoney(437.5, 'GBP')).toBe('£437.50')
    expect(formatMoney(9264.15, 'USD')).toBe('$9,264.15')
  })

  it('formats durations as hours and minutes', () => {
    expect(formatHours(2.5)).toBe('2h 30m')
    expect(formatHours(3)).toBe('3h')
    expect(formatHours(0)).toBe('0m')
    expect(formatDuration(45)).toBe('45m')
    expect(formatDuration(150)).toBe('2h 30m')
    expect(formatDuration(null)).toBe('—')
  })
})
