import { describe, expect, it } from 'vitest'
import { compareLastTouched } from './last-touched'

describe('compareLastTouched', () => {
  it('puts the newest touch first and untouched records last, newest created first', () => {
    const touched = { a: '2026-12-01T10:00:00.000Z', b: '2026-12-14T09:00:00.000Z' }
    const rows = [
      { id: 'x', created_at: '2026-01-01T00:00:00Z' },
      { id: 'a', created_at: '2026-01-01T00:00:00Z' },
      { id: 'y', created_at: '2026-06-01T00:00:00Z' },
      { id: 'b', created_at: '2025-01-01T00:00:00Z' },
    ]
    expect(rows.sort((p, q) => compareLastTouched(p, q, touched)).map((r) => r.id)).toEqual(['b', 'a', 'y', 'x'])
  })
})
