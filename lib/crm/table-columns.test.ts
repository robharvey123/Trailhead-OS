import { describe, expect, it } from 'vitest'
import { isColumnVisible, sanitizeVisibility, visibilityFromMetadata, visibleColumns } from './table-columns'

const COLS = [
  { id: 'name', label: 'Name', defaultVisible: true, locked: true },
  { id: 'email', label: 'Email', defaultVisible: true },
  { id: 'city', label: 'City', defaultVisible: false },
]

describe('table columns', () => {
  it('drops unknown ids and non-boolean values', () => {
    expect(sanitizeVisibility({ email: false, city: 'yes', ghost: true }, COLS)).toEqual({ email: false })
    expect(sanitizeVisibility(['email'], COLS)).toEqual({})
    expect(sanitizeVisibility(null, COLS)).toEqual({})
  })

  it('falls back to defaults and never hides locked columns', () => {
    expect(visibleColumns(COLS, {}).map((c) => c.id)).toEqual(['name', 'email'])
    expect(visibleColumns(COLS, { email: false, city: true, name: false }).map((c) => c.id)).toEqual(['name', 'city'])
    expect(isColumnVisible(COLS[0], { name: false })).toBe(true)
  })

  it('reads one table out of user metadata', () => {
    const meta = { full_name: 'Rob', crm_columns: { contacts: { city: true }, accounts: 'bad' } }
    expect(visibilityFromMetadata(meta, 'contacts')).toEqual({ city: true })
    expect(visibilityFromMetadata(meta, 'accounts')).toBeNull()
    expect(visibilityFromMetadata(undefined, 'contacts')).toBeNull()
  })
})
