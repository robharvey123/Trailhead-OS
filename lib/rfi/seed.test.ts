import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SEED_PRESETS, SEED_SECTIONS } from '@/lib/rfi/library-seed'
import { visibleKeys } from '@/lib/rfi/logic'
import { itemOptionsSchema, showIfSchema } from '@/lib/rfi/schemas'
import { RFI_ITEM_TYPES } from '@/lib/rfi/types'

const items = SEED_SECTIONS.flatMap((s) => s.items.map((i) => ({ ...i, section: s.key })))
const DASHES = /[\u2013\u2014]/

describe('RFI seed library', () => {
  it('has 3 presets with one default, 11 sections and 71 items', () => {
    expect(SEED_PRESETS).toHaveLength(3)
    expect(SEED_PRESETS.filter((p) => p.is_default).map((p) => p.key)).toEqual(['new_website'])
    expect(SEED_SECTIONS).toHaveLength(11)
    expect(items).toHaveLength(71)
  })

  it('uses unique, well formed keys and known types', () => {
    const keys = items.map((i) => i.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const i of items) {
      expect(i.key).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(RFI_ITEM_TYPES).toContain(i.type)
      if (i.options) expect(itemOptionsSchema.safeParse(i.options).success).toBe(true)
    }
  })

  it('points every show_if at an earlier item that exists', () => {
    const order = new Map(items.map((i, idx) => [i.key, idx]))
    for (const i of items.filter((x) => x.show_if)) {
      expect(showIfSchema.safeParse(i.show_if).success).toBe(true)
      const dep = order.get(i.show_if!.item)
      expect(dep, `${i.key} depends on ${i.show_if!.item}`).toBeDefined()
      expect(dep!).toBeLessThan(order.get(i.key)!)
    }
  })

  it('never marks an item required in a preset that hides its dependency', () => {
    for (let p = 0; p < 3; p++) {
      for (const i of items.filter((x) => x.show_if && x.presets[p] !== '-')) {
        const dep = items.find((x) => x.key === i.show_if!.item)!
        expect(dep.presets[p], `${i.key} is on in preset ${p} but ${dep.key} is off`).not.toBe('-')
      }
    }
  })

  it('makes access items sensitive by type and never asks for a password', () => {
    for (const i of items.filter((x) => x.type === 'access')) {
      expect(`${i.label} ${i.help ?? ''}`.toLowerCase()).not.toMatch(/\bpassword\s*:/)
    }
  })

  it('contains no em or en dashes in seed copy or the generated SQL', () => {
    for (const i of items) expect(DASHES.test(JSON.stringify(i)), i.key).toBe(false)
    for (const p of SEED_PRESETS) expect(DASHES.test(JSON.stringify(p))).toBe(false)
    const sql = readFileSync('supabase/migrations/20261202100100_rfi_seed.sql', 'utf8')
    expect(DASHES.test(sql)).toBe(false)
  })

  it('shows every ungated preset item before the client answers anything', () => {
    for (let p = 0; p < 3; p++) {
      const logic = items.map((i) => ({ key: i.key, type: i.type, enabled: i.presets[p] !== '-', required: i.presets[p] === 'R', show_if: i.show_if ?? null }))
      const visible = visibleKeys(logic, new Map())
      expect(visible.size).toBeGreaterThan(0)
      for (const i of logic.filter((x) => x.enabled && !x.show_if)) expect(visible.has(i.key)).toBe(true)
    }
  })
})
