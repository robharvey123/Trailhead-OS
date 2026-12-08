import { describe, expect, it } from 'vitest'
import { canUse, isCustomised, presetModuleMap, scopePrefixes, toModuleMap } from './access'

describe('team access', () => {
  it('fills missing modules as off and ignores unknown rows', () => {
    const map = toModuleMap([
      { module: 'call_queue', level: 'edit' },
      { module: 'books', level: 'edit' },
      { module: 'pipeline', level: 'admin' },
    ])
    expect(map.call_queue).toBe('edit')
    expect(map.pipeline).toBe('off')
    expect(map.contacts).toBe('off')
    expect(Object.keys(map)).not.toContain('books')
  })

  it('treats edit as meeting view, but not the other way round', () => {
    const map = toModuleMap([{ module: 'projects', level: 'view' }, { module: 'tasks', level: 'edit' }])
    expect(canUse(map, 'projects')).toBe(true)
    expect(canUse(map, 'projects', 'edit')).toBe(false)
    expect(canUse(map, 'tasks', 'view')).toBe(true)
    expect(canUse(map, 'outreach')).toBe(false)
  })

  it('flags a change from the role preset as custom', () => {
    const preset = presetModuleMap('team')
    expect(isCustomised('team', preset)).toBe(false)
    expect(isCustomised('team', { ...preset, enquiries: 'view' })).toBe(true)
    expect(isCustomised('sales', preset)).toBe(true)
  })

  it('scopes contacts by the seat products only', () => {
    const prefixes = scopePrefixes({
      isSeat: true,
      modules: presetModuleMap('sales'),
      products: [{ slug: 'mvp-cricket', label: 'MVP Cricket', tag_prefix: 'MVP Cricket', colour: null, sort_order: 2 }],
    })
    expect(prefixes).toEqual(['MVP Cricket'])
  })
})
