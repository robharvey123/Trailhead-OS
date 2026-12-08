import { describe, expect, it } from 'vitest'
import { matchBankRules } from '@/lib/bank/bulk'
import type { GroupableTx } from '@/lib/bank/groups'

let n = 0
const tx = (over: Partial<GroupableTx>): GroupableTx => ({
  id: `t${++n}`,
  direction: 'out',
  amount: 10,
  currency: 'GBP',
  description: null,
  reference: null,
  merchant_name: null,
  occurred_at: '2026-11-01T10:00:00Z',
  ...over,
})

type Rule = Parameters<typeof matchBankRules>[0][number]
const rule = (over: Partial<Rule>): Rule => ({ id: 'r1', match_key: 'tesco pfs', direction: 'out', action: 'expense', ledger_account_code: null, ...over })

describe('matchBankRules', () => {
  it('claims every line from the same merchant, whatever the store number', () => {
    const a = tx({ merchant_name: 'TESCO PFS 2176' })
    const b = tx({ merchant_name: 'TESCO PFS 0042' })
    const c = tx({ merchant_name: 'SHELL 1234' })
    expect(matchBankRules([rule({})], [a, b, c]).get('r1')).toEqual([a.id, b.id])
  })

  it('never applies a rule across directions', () => {
    const refund = tx({ merchant_name: 'TESCO PFS 2176', direction: 'in' })
    expect(matchBankRules([rule({})], [refund]).size).toBe(0)
  })

  it('never codes money in as an expense, even with an in-direction rule', () => {
    const income = tx({ merchant_name: 'ACME LTD', direction: 'in' })
    const r = rule({ match_key: 'acme ltd', direction: 'in', action: 'expense' })
    expect(matchBankRules([r], [income]).size).toBe(0)
  })

  it('skips an explain rule with no ledger account rather than coding to nowhere', () => {
    const line = tx({ merchant_name: 'HMRC VAT', direction: 'out' })
    expect(matchBankRules([rule({ match_key: 'hmrc vat', action: 'explain' })], [line]).size).toBe(0)
    expect(matchBankRules([rule({ match_key: 'hmrc vat', action: 'explain', ledger_account_code: '2202' })], [line]).get('r1')).toEqual([line.id])
  })

  it('applies ignore rules to either direction', () => {
    const transfer = tx({ merchant_name: 'To Savings', direction: 'in' })
    const r = rule({ match_key: 'to savings', direction: 'in', action: 'ignore' })
    expect(matchBankRules([r], [transfer]).get('r1')).toEqual([transfer.id])
  })

  it('keeps each rule to its own lines', () => {
    const t = tx({ merchant_name: 'TESCO PFS 1' })
    const s = tx({ merchant_name: 'SHELL 9' })
    const out = matchBankRules([rule({}), rule({ id: 'r2', match_key: 'shell' })], [t, s])
    expect(out.get('r1')).toEqual([t.id])
    expect(out.get('r2')).toEqual([s.id])
  })
})
