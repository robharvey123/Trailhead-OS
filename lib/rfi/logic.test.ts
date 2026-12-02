import { describe, expect, it } from 'vitest'
import {
  PASSWORD_REJECTED_MESSAGE,
  computeProgress,
  dependencyIsOff,
  evaluateCondition,
  isAllowedFileName,
  keyFromLabel,
  looksLikePassword,
  sanitiseFileName,
  stateSatisfiesRequired,
  visibleKeys,
  type LogicAnswer,
  type LogicItem,
} from '@/lib/rfi/logic'

const item = (key: string, extra: Partial<LogicItem> = {}): LogicItem => ({ key, type: 'text', enabled: true, required: false, show_if: null, ...extra })
const answers = (entries: Record<string, LogicAnswer>) => new Map(Object.entries(entries))

describe('show_if', () => {
  it('evaluates every operator', () => {
    expect(evaluateCondition({ item: 'x', op: 'eq', value: true }, true)).toBe(true)
    expect(evaluateCondition({ item: 'x', op: 'eq', value: true }, false)).toBe(false)
    expect(evaluateCondition({ item: 'x', op: 'neq', value: 'A' }, 'B')).toBe(true)
    expect(evaluateCondition({ item: 'x', op: 'in', value: ['A', 'B'] }, 'B')).toBe(true)
    expect(evaluateCondition({ item: 'x', op: 'in', value: ['A', 'B'] }, 'C')).toBe(false)
    expect(evaluateCondition({ item: 'x', op: 'not_in', value: ['A'] }, 'C')).toBe(true)
    expect(evaluateCondition({ item: 'x', op: 'includes', value: 'Shop' }, ['Blog', 'Shop'])).toBe(true)
    expect(evaluateCondition({ item: 'x', op: 'includes_any', value: ['Pay', 'Shop'] }, ['Blog'])).toBe(false)
    expect(evaluateCondition({ item: 'x', op: 'includes_any', value: ['Pay', 'Shop'] }, ['Pay'])).toBe(true)
  })

  it('treats an unanswered dependency as satisfying only neq and not_in', () => {
    expect(evaluateCondition({ item: 'x', op: 'eq', value: true }, null)).toBe(false)
    expect(evaluateCondition({ item: 'x', op: 'in', value: ['A'] }, null)).toBe(false)
    expect(evaluateCondition({ item: 'x', op: 'includes', value: 'A' }, null)).toBe(false)
    expect(evaluateCondition({ item: 'x', op: 'neq', value: 'A' }, null)).toBe(true)
    expect(evaluateCondition({ item: 'x', op: 'not_in', value: ['A'] }, null)).toBe(true)
  })

  const items = [
    item('has_logo', { type: 'yesno' }),
    item('logo_files', { type: 'files', show_if: { item: 'has_logo', op: 'eq', value: true } }),
    item('logo_brief', { type: 'longtext', show_if: { item: 'has_logo', op: 'eq', value: false } }),
    item('logo_notes', { show_if: { item: 'logo_files', op: 'neq', value: 'x' } }),
  ]

  it('shows dependents from the answer', () => {
    const yes = visibleKeys(items, answers({ has_logo: { value: true, state: 'answered' } }))
    expect([...yes].sort()).toEqual(['has_logo', 'logo_files', 'logo_notes'])
    const no = visibleKeys(items, answers({ has_logo: { value: false, state: 'answered' } }))
    expect(no.has('logo_brief')).toBe(true)
    expect(no.has('logo_files')).toBe(false)
  })

  it('hides a chain when its root is hidden or switched off', () => {
    const none = visibleKeys(items, answers({}))
    expect(none.has('logo_files')).toBe(false)
    expect(none.has('logo_notes')).toBe(false)
    const off = visibleKeys(
      items.map((i) => (i.key === 'has_logo' ? { ...i, enabled: false } : i)),
      answers({ has_logo: { value: true, state: 'answered' } })
    )
    expect(off.size).toBe(0)
  })

  it('ignores skipped or need-help answers as values', () => {
    const v = visibleKeys(items, answers({ has_logo: { value: true, state: 'skipped' } }))
    expect(v.has('logo_files')).toBe(false)
  })

  it('survives a cycle by hiding it', () => {
    const cyc = [item('a', { show_if: { item: 'b', op: 'neq', value: 'x' } }), item('b', { show_if: { item: 'a', op: 'neq', value: 'x' } })]
    expect(visibleKeys(cyc, answers({})).size).toBe(0)
  })

  it('flags a dependent whose dependency is off for the builder', () => {
    const list = items.map((i) => (i.key === 'has_logo' ? { ...i, enabled: false } : i))
    expect(dependencyIsOff(list[1], list)).toBe(true)
    expect(dependencyIsOff(items[1], items)).toBe(false)
    expect(dependencyIsOff(items[0], items)).toBe(false)
  })
})

describe('required and progress', () => {
  it('counts answered and dont_have as done, nothing else', () => {
    expect(stateSatisfiesRequired('answered')).toBe(true)
    expect(stateSatisfiesRequired('dont_have')).toBe(true)
    expect(stateSatisfiesRequired('skipped')).toBe(false)
    expect(stateSatisfiesRequired('need_help')).toBe(false)
    expect(stateSatisfiesRequired('empty')).toBe(false)
    expect(stateSatisfiesRequired(undefined)).toBe(false)
  })

  it('only counts visible required items', () => {
    const list = [
      item('name', { required: true }),
      item('has_logo', { type: 'yesno', required: true }),
      item('logo_files', { type: 'files', required: true, show_if: { item: 'has_logo', op: 'eq', value: true } }),
      item('tagline', { required: true }),
      item('off', { required: true, enabled: false }),
    ]
    const p = computeProgress(
      list,
      answers({
        name: { value: 'Yasin & Co', state: 'answered' },
        has_logo: { value: false, state: 'answered' },
        tagline: { value: null, state: 'need_help' },
      })
    )
    expect(p.requiredVisible).toBe(3)
    expect(p.requiredDone).toBe(2)
    expect(p.missingRequiredKeys).toEqual(['tagline'])
    expect(p.needHelp).toBe(1)
    expect(p.visible).toBe(3)
  })
})

describe('password rejection', () => {
  it.each([
    'password: hunter2',
    'Password = abc',
    'pw: 1234',
    'PW:abc',
    'login is bob, pwd: x',
    'passcode: 0000',
  ])('rejects %s', (text) => expect(looksLikePassword(text)).toBe(true))

  it.each(['I will send the password by phone', 'Rob has the login', 'Ask Sam for access', 'pwc are our accountants'])('allows %s', (text) => {
    expect(looksLikePassword(text)).toBe(false)
  })

  it('looks inside objects and lists', () => {
    expect(looksLikePassword({ service: 'GoDaddy', note: 'pw: abc' })).toBe(true)
    expect(looksLikePassword({ rows: [{ text: 'ok' }, { text: 'password: x' }] })).toBe(true)
    expect(looksLikePassword({ service: 'GoDaddy', holder: 'Sam' })).toBe(false)
  })

  it('has a message the client can act on', () => {
    expect(PASSWORD_REJECTED_MESSAGE.length).toBeGreaterThan(20)
    expect(PASSWORD_REJECTED_MESSAGE).not.toMatch(/[\u2013\u2014]/)
  })
})

describe('files and keys', () => {
  it('allows the brief file types only', () => {
    for (const ok of ['a.jpg', 'b.JPEG', 'c.png', 'd.webp', 'e.heic', 'f.gif', 'g.pdf', 'h.doc', 'i.docx', 'j.xls', 'k.xlsx', 'l.svg', 'm.ai', 'n.eps', 'o.zip']) {
      expect(isAllowedFileName(ok)).toBe(true)
    }
    for (const bad of ['x.exe', 'y.html', 'z.js', 'noext', 'a.pdf.exe']) expect(isAllowedFileName(bad)).toBe(false)
  })

  it('sanitises names for storage paths', () => {
    const s = sanitiseFileName('../../My Logo (final).PNG')
    expect(s).not.toContain('/')
    expect(s).not.toContain('..')
    expect(s.toLowerCase().endsWith('.png')).toBe(true)
  })

  it('makes unique snake_case keys', () => {
    const taken = new Set(['business_name'])
    expect(keyFromLabel('Business name', taken)).not.toBe('business_name')
    expect(keyFromLabel('Do you sell online?', new Set())).toMatch(/^[a-z][a-z0-9_]*$/)
    expect(keyFromLabel('123 Go', new Set())).toMatch(/^[a-z]/)
  })
})
