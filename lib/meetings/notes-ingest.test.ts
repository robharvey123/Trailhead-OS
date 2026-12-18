import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { parseNotesMeetingBody } from './notes-ingest'

const base = { source_id: 'note-1', title: 'Catch up', enhanced_md: '## Summary\nHi' }
const id = '6f1c2a4e-1b2c-4d3e-8f9a-0b1c2d3e4f5a'

describe('parseNotesMeetingBody', () => {
  it('files on an account with no engagement', () => {
    const input = parseNotesMeetingBody({ ...base, account_id: id })
    expect(input.accountId).toBe(id)
    expect(input.engagementId).toBeNull()
    expect(input.contactId).toBeNull()
  })

  it('takes a contact picked in the dialog', () => {
    expect(parseNotesMeetingBody({ ...base, contact_id: id }).contactId).toBe(id)
  })

  it('drops a length that is really a timestamp instead of failing', () => {
    expect(parseNotesMeetingBody({ ...base, duration_seconds: 1797588088408 }).durationSeconds).toBeNull()
    expect(parseNotesMeetingBody({ ...base, duration_seconds: 1680 }).durationSeconds).toBe(1680)
  })

  it('rejects a contact id that is not a uuid', () => {
    expect(() => parseNotesMeetingBody({ ...base, contact_id: 'nope' })).toThrow(/contact_id/)
  })
})
