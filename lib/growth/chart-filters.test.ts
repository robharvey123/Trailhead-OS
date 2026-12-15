import { describe, expect, it } from 'vitest'
import { filterRows, lastDays, scatterFilter, sortRows, type Cell } from './chart-filters'

const rows: Cell[][] = [
  ['/b', 10, 3.2],
  ['/a', 200, null],
  ['/c', 45, 1.5],
]

describe('sortRows', () => {
  it('sorts numbers by value and text A to Z, blanks last', () => {
    expect(sortRows(rows, 1, false).map((r) => r[0])).toEqual(['/a', '/c', '/b'])
    expect(sortRows(rows, 0, true).map((r) => r[0])).toEqual(['/a', '/b', '/c'])
    expect(sortRows(rows, 2, true).map((r) => r[0])).toEqual(['/c', '/b', '/a'])
    expect(sortRows(rows, 2, false).map((r) => r[0])).toEqual(['/b', '/c', '/a'])
  })
})

describe('filterRows', () => {
  it('matches any cell, case ignored', () => {
    expect(filterRows(rows, '/A')).toHaveLength(1)
    expect(filterRows(rows, '45')).toHaveLength(1)
    expect(filterRows(rows, '  ')).toHaveLength(3)
  })
})

describe('lastDays', () => {
  it('keeps the tail of the series', () => {
    expect(lastDays([1, 2, 3, 4], 2)).toEqual([3, 4])
    expect(lastDays([1, 2], 7)).toEqual([1, 2])
  })
})

describe('scatterFilter', () => {
  const pts = [
    { position: 2, impressions: 500 },
    { position: 8, impressions: 40 },
    { position: 15, impressions: 120 },
    { position: 33, impressions: 90 },
  ]
  it('filters by band and minimum shown', () => {
    expect(scatterFilter(pts, 'all', 0)).toHaveLength(4)
    expect(scatterFilter(pts, 'top', 0)).toHaveLength(1)
    expect(scatterFilter(pts, 'quick', 0)).toHaveLength(2)
    expect(scatterFilter(pts, 'quick', 50)).toHaveLength(1)
    expect(scatterFilter(pts, 'far', 100)).toHaveLength(0)
  })
})
