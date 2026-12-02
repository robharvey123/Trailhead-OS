import { beforeAll, describe, expect, it } from 'vitest'
import type { RfiLibrary } from '@/lib/rfi/server'

// server.ts builds the service client at import; point it somewhere unroutable.
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'unit-test-not-a-real-key'

let server: typeof import('@/lib/rfi/server')

beforeAll(async () => {
  server = await import('@/lib/rfi/server')
})

const library: RfiLibrary = {
  sections: [
    { id: 's1', key: 'about', title: 'About', description: null, sort_order: 1 },
    { id: 's2', key: 'brand', title: 'Brand', description: null, sort_order: 2 },
  ],
  items: [
    { id: 'l1', key: 'business_name', section_id: 's1', label: 'Business name', help_text: null, example_text: null, type: 'text', options: null, show_if: null, is_sensitive: false, sort_order: 10, active: true },
    { id: 'l2', key: 'has_logo', section_id: 's2', label: 'Logo?', help_text: null, example_text: null, type: 'yesno', options: null, show_if: null, is_sensitive: false, sort_order: 10, active: true },
    { id: 'l3', key: 'logo_files', section_id: 's2', label: 'Logo files', help_text: null, example_text: null, type: 'files', options: null, show_if: { item: 'has_logo', op: 'eq', value: true }, is_sensitive: false, sort_order: 20, active: true },
    { id: 'l4', key: 'hosting_login', section_id: 's1', label: 'Hosting', help_text: null, example_text: null, type: 'access', options: null, show_if: null, is_sensitive: false, sort_order: 20, active: true },
  ],
  presets: [
    { id: 'p1', key: 'new_website', name: 'New', description: null, is_default: true, sort_order: 1 },
    { id: 'p2', key: 'minimal', name: 'Minimal', description: null, is_default: false, sort_order: 2 },
  ],
  presetItems: [
    { preset_id: 'p1', library_item_id: 'l1', enabled: true, required: true },
    { preset_id: 'p1', library_item_id: 'l2', enabled: true, required: false },
    { preset_id: 'p1', library_item_id: 'l3', enabled: true, required: true },
    { preset_id: 'p2', library_item_id: 'l1', enabled: true, required: false },
  ],
}

describe('builder from a preset', () => {
  it('lists every active item in section order, switched by the preset', () => {
    const items = server.builderItemsFromPreset(library, null)
    expect(items.map((i) => i.key)).toEqual(['business_name', 'hosting_login', 'has_logo', 'logo_files'])
    expect(items.find((i) => i.key === 'hosting_login')).toMatchObject({ enabled: false, required: false, is_sensitive: true })
    expect(items.find((i) => i.key === 'logo_files')).toMatchObject({ enabled: true, required: true })
  })

  it('uses the named preset and refuses an unknown one', () => {
    const items = server.builderItemsFromPreset(library, 'minimal')
    expect(items.filter((i) => i.enabled).map((i) => i.key)).toEqual(['business_name'])
    expect(() => server.builderItemsFromPreset(library, 'nope')).toThrow(/Unknown preset/)
  })
})

describe('overrides and custom items', () => {
  it('switches items by key and drops required when off', () => {
    const items = server.applyOverrides(server.builderItemsFromPreset(library, null), [
      { key: 'logo_files', enabled: false },
      { key: 'hosting_login', enabled: true, required: true, label: 'Who hosts your site?' },
    ])
    expect(items.find((i) => i.key === 'logo_files')).toMatchObject({ enabled: false, required: false })
    expect(items.find((i) => i.key === 'hosting_login')).toMatchObject({ enabled: true, required: true, label: 'Who hosts your site?' })
  })

  it('refuses unknown keys and sections', () => {
    const base = server.builderItemsFromPreset(library, null)
    expect(() => server.applyOverrides(base, [{ key: 'ghost', enabled: true }])).toThrow(/Unknown item key/)
    expect(() => server.applyOverrides(base, [], [{ section_key: 'ghost', label: 'X', type: 'text' }])).toThrow(/Unknown section/)
  })

  it('adds custom items to the end of their section with a fresh key', () => {
    const items = server.applyOverrides(server.builderItemsFromPreset(library, null), [], [
      { section_key: 'brand', label: 'Business name', type: 'text', required: true },
    ])
    const custom = items.find((i) => i.is_custom)!
    expect(custom.key).not.toBe('business_name')
    expect(custom).toMatchObject({ section_key: 'brand', section_title: 'Brand', enabled: true, required: true, id: null })
    const brand = items.filter((i) => i.section_key === 'brand').sort((a, b) => a.sort_order - b.sort_order)
    expect(brand.at(-1)?.is_custom).toBe(true)
  })
})
