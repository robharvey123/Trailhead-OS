import { describe, expect, it } from 'vitest'
import { groupKey, groupTransactions, type GroupableTx } from '@/lib/bank/groups'

let n = 0
function tx(over: Partial<GroupableTx>): GroupableTx {
  n += 1
  return {
    id: `t${n}`,
    direction: 'out',
    amount: 10,
    currency: 'GBP',
    description: null,
    reference: null,
    merchant_name: null,
    occurred_at: '2026-05-01T12:00:00Z',
    ...over,
  }
}

describe('groupKey', () => {
  it('drops store and order numbers', () => {
    expect(groupKey(tx({ merchant_name: 'TESCO PFS 2176' }))).toBe('tesco pfs')
    expect(groupKey(tx({ merchant_name: 'AMAZON* NW7262S84' }))).toBe('amazon')
    expect(groupKey(tx({ merchant_name: 'Ryanair D0000000YUQM3Y' }))).toBe('ryanair')
  })

  it('treats one merchant under several descriptors as one', () => {
    expect(groupKey(tx({ merchant_name: 'UBR* PENDING.UBER.COM' }))).toBe('uber')
    expect(groupKey(tx({ merchant_name: 'UBER *TRIP HELP.UBER.C' }))).toBe('uber')
    expect(groupKey(tx({ merchant_name: 'CLAUDE.AI SUBSCRIPTION' }))).toBe('anthropic')
    expect(groupKey(tx({ merchant_name: 'ANTHROPIC* CLAUDE SUB' }))).toBe('anthropic')
    expect(groupKey(tx({ merchant_name: 'Google Workspace_trail' }))).toBe('google workspace')
    expect(groupKey(tx({ merchant_name: 'GOOGLE *ADS2661301500' }))).toBe('google ads')
  })

  it('ignores months and amounts in fee references', () => {
    const a = groupKey(tx({ description: 'ref: Pro plan subscription - Apr 2026' }))
    const b = groupKey(tx({ description: 'ref: Pro plan subscription - Sep 2026' }))
    expect(a).toBe(b)
    expect(groupKey(tx({ description: 'ref: Tide fee for the transaction of £3435.61 amount' }))).toBe(
      groupKey(tx({ description: 'ref: Tide fee for the transaction of £200 amount' }))
    )
  })

  it('keeps transfers to the same person apart by reference', () => {
    expect(groupKey(tx({ description: 'Robert Harvey / ref: Dividend' }))).not.toBe(groupKey(tx({ description: 'Robert Harvey / ref: Expenses' })))
  })

  it('falls back when there is no text', () => {
    expect(groupKey(tx({}))).toBe('money out')
    expect(groupKey(tx({ direction: 'in' }))).toBe('money in')
  })
})

describe('groupTransactions', () => {
  it('counts and totals each group, biggest first', () => {
    const groups = groupTransactions([
      tx({ merchant_name: 'VERCEL INC.', amount: 17.74, occurred_at: '2026-05-07T12:00:00Z', suggested_category: 'software' }),
      tx({ merchant_name: 'TESCO PFS 2176', amount: 8 }),
      tx({ merchant_name: 'VERCEL INC.', amount: 18.04, occurred_at: '2026-06-09T12:00:00Z', suggested_category: 'software' }),
      tx({ merchant_name: 'VERCEL INC.', amount: 18.01, occurred_at: '2026-07-07T12:00:00Z', suggested_category: 'software' }),
    ])
    expect(groups.map((g) => [g.label, g.count, g.total])).toEqual([
      ['VERCEL INC.', 3, 53.79],
      ['TESCO PFS 2176', 1, 8],
    ])
    expect(groups[0].from).toBe('2026-05-07')
    expect(groups[0].to).toBe('2026-07-07')
    expect(groups[0].suggested).toBe('software')
  })

  it('never mixes directions or currencies', () => {
    const groups = groupTransactions([
      tx({ merchant_name: 'Stripe', direction: 'in' }),
      tx({ merchant_name: 'Stripe', direction: 'out' }),
      tx({ merchant_name: 'Stripe', direction: 'out', currency: 'EUR' }),
    ])
    expect(groups).toHaveLength(3)
  })
})
