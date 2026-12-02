import { describe, expect, it } from 'vitest'
import { answerBodySchema, createRequestSchema, parseValue, uploadBodySchema } from '@/lib/rfi/schemas'

describe('answer validation', () => {
  it('accepts each value shape', () => {
    expect(parseValue('text', 'Yasin & Co')).toBe('Yasin & Co')
    expect(parseValue('yesno', true)).toBe(true)
    expect(parseValue('date', { date: '2027-03-01' })).toEqual({ date: '2027-03-01' })
    expect(parseValue('date', { date: null, no_fixed_date: true })).toEqual({ date: null, no_fixed_date: true })
    expect(parseValue('choice', { choice: 'Other', detail: 'Pubs' })).toEqual({ choice: 'Other', detail: 'Pubs' })
    expect(parseValue('multichoice', { choices: ['Blog'] })).toEqual({ choices: ['Blog'] })
    expect(parseValue('colours', { colours: ['#112233'] })).toEqual({ colours: ['#112233'] })
    expect(parseValue('list', { rows: [{ text: 'https://example.com', note: 'like the menu' }] })).toBeTruthy()
    expect(parseValue('access', { service: 'GoDaddy', holder: 'Sam' })).toBeTruthy()
    expect(parseValue('files', null)).toBeNull()
  })

  it('rejects the wrong shape for a type', () => {
    expect(() => parseValue('yesno', 'yes')).toThrow()
    expect(() => parseValue('date', { date: '01/03/2027' })).toThrow()
    expect(() => parseValue('colours', { colours: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toThrow()
    expect(() => parseValue('choice', 'A')).toThrow()
    expect(() => parseValue('files', ['x'])).toThrow()
  })

  it('checks the answer body', () => {
    const ok = answerBodySchema.safeParse({ item_id: '0b8e7c1e-6f3a-4c0a-9a55-2d6b1b6a9c11', state: 'answered', value: 'x' })
    expect(ok.success).toBe(true)
    expect(answerBodySchema.safeParse({ item_id: 'nope', state: 'answered', value: 'x' }).success).toBe(false)
    expect(answerBodySchema.safeParse({ item_id: '0b8e7c1e-6f3a-4c0a-9a55-2d6b1b6a9c11', state: 'done', value: 'x' }).success).toBe(false)
  })

  it('needs a real size and name to start an upload', () => {
    const base = { item_id: '0b8e7c1e-6f3a-4c0a-9a55-2d6b1b6a9c11', file_name: 'logo.png', mime_type: 'image/png' }
    expect(uploadBodySchema.safeParse({ ...base, size_bytes: 1024 }).success).toBe(true)
    expect(uploadBodySchema.safeParse({ ...base, size_bytes: 0 }).success).toBe(false)
    expect(uploadBodySchema.safeParse({ ...base, file_name: '', size_bytes: 10 }).success).toBe(false)
  })

  it('takes an account, or a first-contact name with no account', () => {
    expect(createRequestSchema.safeParse({ account_id: '0b8e7c1e-6f3a-4c0a-9a55-2d6b1b6a9c11' }).success).toBe(true)
    expect(createRequestSchema.safeParse({ account_id: null, client_name: 'Yasin & Co' }).success).toBe(true)
    expect(createRequestSchema.safeParse({ account_id: 'not-a-uuid' }).success).toBe(false)
  })
})
