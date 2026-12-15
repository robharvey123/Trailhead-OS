/**
 * Pure helpers behind the Growth chart filters and full-page tables, kept here
 * so they are unit tested.
 */

export type Cell = string | number | null

/** Sorts rows by one column: numbers by value, text A to Z, blanks last. */
export function sortRows(rows: Cell[][], col: number, asc: boolean): Cell[][] {
  return [...rows].sort((a, b) => {
    const x = a[col]
    const y = b[col]
    if (x === null && y === null) return 0
    if (x === null) return 1
    if (y === null) return -1
    const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en-GB', { numeric: true })
    return asc ? d : -d
  })
}

/** Rows with any cell containing the search text, case ignored. */
export function filterRows(rows: Cell[][], query: string): Cell[][] {
  const q = query.trim().toLowerCase()
  if (!q) return rows
  return rows.filter((r) => r.some((c) => c !== null && String(c).toLowerCase().includes(q)))
}

/** The last `days` entries of a date-ordered series. */
export function lastDays<T>(rows: T[], days: number): T[] {
  return rows.slice(Math.max(0, rows.length - days))
}

export type PositionBand = 'all' | 'top' | 'quick' | 'far'

/** Opportunity map filter: position band (top 3, 4 to 20, 21+) and a minimum times shown. */
export function scatterFilter<P extends { position: number; impressions: number }>(points: P[], band: PositionBand, min: number): P[] {
  return points.filter(
    (p) =>
      p.impressions >= min &&
      (band === 'all' || (band === 'top' ? p.position < 4 : band === 'quick' ? p.position >= 4 && p.position <= 20 : p.position > 20))
  )
}
