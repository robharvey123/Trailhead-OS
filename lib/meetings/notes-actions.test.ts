import { describe, expect, it } from 'vitest'
import { matchOwner, parseActions, parseDueDate } from './notes-actions'

const meeting = new Date('2026-11-26T09:15:00Z') // a Thursday

describe('parseDueDate', () => {
  it('reads ISO, weekday, day-month and relative words', () => {
    expect(parseDueDate('2026-12-01', meeting)).toBe('2026-12-01')
    expect(parseDueDate('by Friday', meeting)).toBe('2026-11-27')
    expect(parseDueDate('Thursday', meeting)).toBe('2026-12-03')
    expect(parseDueDate('3 Dec', meeting)).toBe('2026-12-03')
    expect(parseDueDate('14 November', meeting)).toBe('2027-11-14')
    expect(parseDueDate('tomorrow', meeting)).toBe('2026-11-27')
    expect(parseDueDate('end of Q1', meeting)).toBeNull()
    expect(parseDueDate('31 Feb', meeting)).toBeNull()
  })
})

describe('parseActions', () => {
  const notes = [
    '## Decisions',
    '- Go with 5-packs.',
    '',
    '## Actions',
    '- [ ] Send the annual plan by email (Vince, by Friday)',
    '- [ ] Check Pantone minimums with the factory (Steve)',
    '- [x] Share the Rush can references (Me, 3 Dec).',
    '- [ ] Book the Czech trip',
    '- [ ] Follow up on sleeves (owner not stated)',
    '',
    '## Open questions',
    '- [ ] Not an action',
  ].join('\n')

  it('reads only the Actions section, with owner, date and done state', () => {
    const actions = parseActions(notes, meeting)
    expect(actions).toEqual([
      { text: 'Send the annual plan by email', owner: 'Vince', dueText: 'by Friday', dueDate: '2026-11-27', done: false },
      { text: 'Check Pantone minimums with the factory', owner: 'Steve', dueText: null, dueDate: null, done: false },
      { text: 'Share the Rush can references', owner: 'Me', dueText: '3 Dec', dueDate: '2026-12-03', done: true },
      { text: 'Book the Czech trip', owner: null, dueText: null, dueDate: null, done: false },
      { text: 'Follow up on sleeves (owner not stated)', owner: null, dueText: null, dueDate: null, done: false },
    ])
  })

  it('returns nothing for "None recorded" or no section', () => {
    expect(parseActions('## Actions\n- None recorded.', meeting)).toEqual([])
    expect(parseActions('Just notes', meeting)).toEqual([])
    expect(parseActions(null, meeting)).toEqual([])
  })
})

describe('matchOwner', () => {
  const people = [
    { id: 'rob', full_name: 'Rob Harvey', isOwner: true },
    { id: 'fran', full_name: 'Francesca Harvey' },
    { id: 'fred', full_name: 'Freddie Harvey' },
  ]

  it('maps Me to the owner and names or nicknames to one person', () => {
    expect(matchOwner('Me', people)).toBe('rob')
    expect(matchOwner('Fran', people)).toBe('fran')
    expect(matchOwner('Francesca', people)).toBe('fran')
    expect(matchOwner('Fred', people)).toBe('fred')
    expect(matchOwner('Rob', people)).toBe('rob')
  })

  it('maps the owner by name even when a namesake exists', () => {
    const withNamesake = [...people, { id: 'rob-smith', full_name: 'Rob Smith' }]
    expect(matchOwner('Rob', withNamesake)).toBe('rob')
    expect(matchOwner('Robert', withNamesake)).toBe('rob')
  })

  it('leaves Them, outsiders and shared owners unassigned', () => {
    expect(matchOwner('Them', people)).toBeNull()
    expect(matchOwner('Vince', people)).toBeNull()
    expect(matchOwner('Me and Vince', people)).toBeNull()
    expect(matchOwner(null, people)).toBeNull()
    expect(matchOwner('Harvey', people)).toBeNull()
  })
})
