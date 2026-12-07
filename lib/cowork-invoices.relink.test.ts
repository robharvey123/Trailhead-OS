import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * relinkCoworkInvoice (the update_invoice MCP tool). The database is a small
 * in-memory fake: invoices, time_entries, expenses and accounts are plain rows,
 * and the query builder supports only the calls the relink path makes.
 */

type Row = Record<string, unknown>
const store: Record<string, Row[]> = {}
const updates: { table: string; patch: Row; id: unknown }[] = []

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = []
  let patch: Row | null = null
  const rows = () => (store[table] ?? []).filter((row) => filters.every((f) => f(row)))
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq: (col: string, val: unknown) => (filters.push((r) => r[col] === val), builder),
    is: (col: string, val: unknown) => (filters.push((r) => (r[col] ?? null) === val), builder),
    ilike: (col: string, val: string) => (filters.push((r) => String(r[col]).toLowerCase() === val.toLowerCase()), builder),
    update: (p: Row) => ((patch = p), builder),
    single: async () => ({ data: rows()[0] ?? null, error: null }),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[] | null; error: null }) => unknown) => {
      if (patch) {
        for (const row of rows()) {
          updates.push({ table, patch, id: row.id })
          Object.assign(row, patch)
        }
        return Promise.resolve(resolve({ data: null, error: null }))
      }
      return Promise.resolve(resolve({ data: rows(), error: null }))
    },
  }
  return builder
}

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => query(table) } }))

const INV = '11111111-1111-4111-8111-111111111111'
const ACC_CLIENT = '22222222-2222-4222-8222-222222222222'
const ACC_OTHER = '33333333-3333-4333-8333-333333333333'
const ENG = '44444444-4444-4444-8444-444444444444'
const ENG_OLD = '55555555-5555-4555-8555-555555555555'

vi.mock('./cowork-engagements', () => ({
  getEngagementRow: async (ref: string) => {
    if (ref === 'QOLA-UKEU-26' || ref === ENG) {
      return { id: ENG, code: 'QOLA-UKEU-26', name: 'Qola UK', end_client_account_id: ACC_CLIENT, billed_via_account_id: null }
    }
    if (ref === ENG_OLD) return { id: ENG_OLD, code: 'OLD-1', name: 'Old', end_client_account_id: ACC_OTHER, billed_via_account_id: null }
    const { CoworkApiError } = await import('./cowork-api')
    throw new CoworkApiError(`Engagement not found: ${ref}`, 404)
  },
}))

vi.mock('./cowork-api', async (importActual) => {
  const actual = await importActual<typeof import('./cowork-api')>()
  return {
    ...actual,
    getInvoiceById: async (id: string) => {
      const row = (store.invoices ?? []).find((r) => r.id === id && !r.deleted_at)
      if (!row) throw new actual.CoworkApiError('Invoice not found', 404)
      return { ...row }
    },
    formatInvoice: (row: Row) => ({
      id: row.id,
      invoice_number: row.invoice_number,
      status: row.status,
      due_date: row.due_date,
      engagement: row.engagement_id ? { id: row.engagement_id, code: null, name: 'eng' } : null,
      account: row.account_id ? { id: row.account_id, name: 'acc' } : null,
    }),
    findAccountByName: async (name: string) =>
      name.toLowerCase() === 'qola' ? { id: ACC_CLIENT, name: 'Qola' } : null,
  }
})

function seed(invoice: Row) {
  updates.length = 0
  store.invoices = [{ id: INV, invoice_number: 'INV-0042', status: 'paid', account_id: null, contact_id: null, engagement_id: null, due_date: '2026-11-01', deleted_at: null, ...invoice }]
  store.accounts = [
    { id: ACC_CLIENT, name: 'Qola' },
    { id: ACC_OTHER, name: 'Other Ltd' },
  ]
  store.contacts = []
  store.time_entries = []
  store.expenses = []
}

describe('relinkCoworkInvoice', () => {
  beforeEach(() => seed({}))

  it('links an engagement by code on a paid invoice and defaults the account', async () => {
    const { relinkCoworkInvoice } = await import('./cowork-invoices')
    const result = await relinkCoworkInvoice('inv-0042', { engagement: 'QOLA-UKEU-26' })
    expect(result.accountDefaulted).toBe(true)
    expect(store.invoices[0].engagement_id).toBe(ENG)
    expect(store.invoices[0].account_id).toBe(ACC_CLIENT)
    expect(store.invoices[0].status).toBe('paid')
    expect(result.changed).toEqual(expect.arrayContaining(['account_id', 'engagement_id', 'bill_to_name']))
    expect(result.warnings.some((w) => w.includes('Bill-to'))).toBe(true)
  })

  it('resolves account_name and sets the due date', async () => {
    const { relinkCoworkInvoice } = await import('./cowork-invoices')
    seed({ status: 'draft' })
    const result = await relinkCoworkInvoice(INV, { account_name: 'Qola', due_date: '2026-12-31' })
    expect(store.invoices[0].account_id).toBe(ACC_CLIENT)
    expect(store.invoices[0].due_date).toBe('2026-12-31')
    expect(result.warnings).toEqual([])
  })

  it('warns when the account does not match the engagement', async () => {
    const { relinkCoworkInvoice } = await import('./cowork-invoices')
    seed({ status: 'draft' })
    const result = await relinkCoworkInvoice(INV, { engagement: ENG, account_id: ACC_OTHER })
    expect(store.invoices[0].account_id).toBe(ACC_OTHER)
    expect(result.accountDefaulted).toBe(false)
    expect(result.warnings.some((w) => w.includes('neither the end client'))).toBe(true)
  })

  it('warns about billed time left on the old engagement', async () => {
    const { relinkCoworkInvoice } = await import('./cowork-invoices')
    seed({ engagement_id: ENG_OLD, account_id: ACC_CLIENT, status: 'sent' })
    store.time_entries = [{ id: 't1', invoice_id: INV, engagement_id: ENG_OLD }]
    const result = await relinkCoworkInvoice(INV, { engagement: 'QOLA-UKEU-26' })
    expect(store.invoices[0].engagement_id).toBe(ENG)
    expect(result.warnings.some((w) => w.includes('1 time entry'))).toBe(true)
    expect(updates.some((u) => u.table === 'time_entries')).toBe(false)
  })

  it('unlinks with null', async () => {
    const { relinkCoworkInvoice } = await import('./cowork-invoices')
    seed({ engagement_id: ENG, account_id: ACC_CLIENT })
    await relinkCoworkInvoice(INV, { engagement: null })
    expect(store.invoices[0].engagement_id).toBeNull()
    expect(store.invoices[0].account_id).toBe(ACC_CLIENT)
  })

  it('refuses empty, ambiguous, unknown and deleted', async () => {
    const { relinkCoworkInvoice } = await import('./cowork-invoices')
    await expect(relinkCoworkInvoice(INV, {})).rejects.toThrow(/Nothing to change/)
    await expect(relinkCoworkInvoice(INV, { account_id: ACC_CLIENT, account_name: 'Qola' })).rejects.toThrow(/not both/)
    await expect(relinkCoworkInvoice(INV, { account_name: 'Nobody' })).rejects.toThrow(/Account not found/)
    await expect(relinkCoworkInvoice(INV, { engagement: 'NOPE-1' })).rejects.toThrow(/Engagement not found/)
    await expect(relinkCoworkInvoice('INV-9999', { due_date: '2026-12-31' })).rejects.toThrow(/Invoice not found/)
    seed({ deleted_at: '2026-12-01T00:00:00Z' })
    await expect(relinkCoworkInvoice(INV, { due_date: '2026-12-31' })).rejects.toThrow(/Invoice not found/)
    expect(updates).toEqual([])
  })

  it('is registered as an MCP tool with a JSON-schema-safe input', async () => {
    const { z } = await import('zod')
    const { tools } = await import('@/lib/mcp/tools')
    const tool = tools.find((t) => t.name === 'update_invoice')
    expect(tool).toBeDefined()
    expect(() => z.toJSONSchema(tool!.inputSchema)).not.toThrow()
    await expect(tool!.handler({ invoice: 'INV-0042', due_date: '31/12/2026' })).rejects.toThrow()
  })
})
