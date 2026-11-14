export const formatNumber = (value: number) =>
  new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(value)

const CURRENCY_SYMBOLS: Record<string, string> = {
  GBP: '£',
  USD: '$',
  EUR: '€',
  SEK: 'kr',
  CHF: 'CHF',
  NOK: 'kr',
  DKK: 'kr',
}

export const currencySymbol = (code: string) =>
  CURRENCY_SYMBOLS[code.toUpperCase()] ?? code

export const formatCurrency = (value: number, symbolOrCode: string) => {
  const sym = symbolOrCode.length <= 3 && /^[A-Z]{3}$/i.test(symbolOrCode)
    ? currencySymbol(symbolOrCode)
    : symbolOrCode
  return `${sym}${new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value)}`
}

export const formatCurrencyWithCode = (value: number, code: string) =>
  `${currencySymbol(code)}${new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)} ${code}`

export const formatPercent = (value: number) =>
  `${value.toFixed(1)}%`

const monthFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})

export const formatMonthLabel = (value: string) => {
  const match = value.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/)
  if (!match) {
    return value
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = match[3] ? Number(match[3]) : 1
  const date = new Date(Date.UTC(year, month - 1, day))

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return monthFormatter.format(date).replace(/\s+/g, '-')
}

/* ---------------------------------------------------------------------------
   Trailhead OS display formatters

   One set for the whole OS, so a date or an amount reads the same on every
   screen. app/(os), app/(sales) and the OS component folders must use these:
   an ESLint rule bans toLocaleDateString and toISOString().slice there.

     formatDate('2026-11-13')            13 Nov 2026
     formatDateShort('2026-11-13')       13 Nov        (13 Nov 2025 in another year)
     formatDateTime('2026-11-13T11:31Z') 13 Nov 2026, 11:31
     formatTime('2026-11-13T11:31Z')     11:31
     formatMoney(6770, 'GBP')            £6,770.00
     formatHours(2.5)                    2h 30m
     formatDuration(150)                 2h 30m
     formatOverdue('2026-09-25')         7 weeks overdue

   Everything is en-GB and pinned to Europe/London, so the server (UTC on
   Vercel) and the browser print the same value and nothing shifts by an hour
   in summer. A plain 'YYYY-MM-DD' is a calendar date, not an instant: it is
   read from its parts and never passed through a time zone.
   --------------------------------------------------------------------------- */

export { formatMoney } from '@/lib/money'

export const OS_TIME_ZONE = 'Europe/London'

/** Fixed list: Intl's en-GB short month for September is "Sept". */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export type DateInput = string | number | Date | null | undefined

interface DateParts {
  year: number
  month: number // 1 to 12
  day: number
  hour: number
  minute: number
  hasTime: boolean
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

const londonParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: OS_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
})

function partsInLondon(date: Date): DateParts {
  const found: Record<string, number> = {}
  for (const part of londonParts.formatToParts(date)) {
    if (part.type !== 'literal') found[part.type] = Number(part.value)
  }
  return {
    year: found.year,
    month: found.month,
    day: found.day,
    hour: found.hour,
    minute: found.minute,
    hasTime: true,
  }
}

function toParts(value: DateInput): DateParts | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string') {
    const dateOnly = DATE_ONLY.exec(value)
    if (dateOnly) {
      return {
        year: Number(dateOnly[1]),
        month: Number(dateOnly[2]),
        day: Number(dateOnly[3]),
        hour: 0,
        minute: 0,
        hasTime: false,
      }
    }
  }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return partsInLondon(date)
}

const pad2 = (value: number) => String(value).padStart(2, '0')

/** Today's calendar date in the OS time zone, as parts. */
function todayParts(now: Date = new Date()): DateParts {
  return partsInLondon(now)
}

/** `13 Nov 2026` */
export function formatDate(value: DateInput, fallback = '—'): string {
  const parts = toParts(value)
  if (!parts) return fallback
  return `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`
}

/** `13 Nov`, with the year added only when it is not the current year. */
export function formatDateShort(value: DateInput, fallback = '—', now: Date = new Date()): string {
  const parts = toParts(value)
  if (!parts) return fallback
  const base = `${parts.day} ${MONTHS[parts.month - 1]}`
  return parts.year === todayParts(now).year ? base : `${base} ${parts.year}`
}

/** `11:31` (24 hour). Empty for a date with no time. */
export function formatTime(value: DateInput, fallback = ''): string {
  const parts = toParts(value)
  if (!parts || !parts.hasTime) return fallback
  return `${pad2(parts.hour)}:${pad2(parts.minute)}`
}

/** `13 Nov 2026, 11:31`. A date with no time prints as the date alone. */
export function formatDateTime(value: DateInput, fallback = '—'): string {
  const parts = toParts(value)
  if (!parts) return fallback
  const date = `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}`
  return parts.hasTime ? `${date}, ${pad2(parts.hour)}:${pad2(parts.minute)}` : date
}

/** `Mon 9 Nov`: a weekday with a short date, for schedules and day headers. */
export function formatWeekday(value: DateInput, fallback = '—'): string {
  const parts = toParts(value)
  if (!parts) return fallback
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][
    new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
  ]
  return `${weekday} ${parts.day} ${MONTHS[parts.month - 1]}`
}

/** A duration in minutes as `2h 30m`, `45m` or `3h`. */
export function formatDuration(minutes: number | null | undefined, fallback = '—'): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return fallback
  const total = Math.round(Math.abs(minutes))
  const hours = Math.floor(total / 60)
  const rest = total % 60
  const sign = minutes < 0 ? '-' : ''
  if (hours === 0) return `${sign}${rest}m`
  return rest === 0 ? `${sign}${hours}h` : `${sign}${hours}h ${rest}m`
}

/** A number of hours (for example 2.5) as `2h 30m`. */
export function formatHours(hours: number | null | undefined, fallback = '—'): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return fallback
  return formatDuration(hours * 60, fallback)
}

/** A calendar date as `YYYY-MM-DD` in the OS time zone: for `<input type="date">`, API payloads and query keys. Never for display. */
export function toDateInputValue(value: DateInput = new Date()): string {
  const parts = toParts(value)
  if (!parts) return ''
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`
}

/** Today as `YYYY-MM-DD` in the OS time zone. */
export function todayIso(now: Date = new Date()): string {
  return toDateInputValue(now)
}

/** Whole days from today until the date. Negative when it has passed. Null when there is no date. */
export function daysUntil(value: DateInput, now: Date = new Date()): number | null {
  const parts = toParts(value)
  if (!parts) return null
  const today = todayParts(now)
  const target = Date.UTC(parts.year, parts.month - 1, parts.day)
  const start = Date.UTC(today.year, today.month - 1, today.day)
  return Math.round((target - start) / 86_400_000)
}

/** How late something is: `3 days overdue`, `7 weeks overdue`. Empty when it is not overdue. */
export function formatOverdue(value: DateInput, now: Date = new Date()): string {
  const days = daysUntil(value, now)
  if (days === null || days >= 0) return ''
  const late = -days
  if (late === 1) return '1 day overdue'
  if (late < 14) return `${late} days overdue`
  const weeks = Math.floor(late / 7)
  if (weeks < 9) return `${weeks} weeks overdue`
  const months = Math.floor(late / 30)
  return months === 1 ? '1 month overdue' : `${months} months overdue`
}
