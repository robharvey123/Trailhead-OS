import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

describe('books MCP tools', () => {
  it('have unique names and schemas that convert to JSON Schema', async () => {
    const { tools } = await import('@/lib/mcp/tools')
    const names = tools.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    const books = tools.filter((t) => t.name.startsWith('books_'))
    expect(books.length).toBeGreaterThanOrEqual(19)
    for (const t of books) expect(() => z.toJSONSchema(t.inputSchema)).not.toThrow()
  })

  it('reject bad input before touching the database', async () => {
    const { tools } = await import('@/lib/mcp/tools')
    const explain = tools.find((t) => t.name === 'books_explain_bank_line')
    await expect(explain?.handler({ id: 'not-a-uuid', ledger_account_code: '2501' })).rejects.toThrow()
  })
})
