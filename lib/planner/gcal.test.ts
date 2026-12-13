import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { blockToGoogleEvent, isPlannerEvent, PLAN_EVENT_KEY } from './gcal'

describe('plan to Google Calendar', () => {
  const block = {
    id: 'b1',
    kind: 'sales' as const,
    title: 'Sales: Engineer OS and MVP Cricket',
    detail: '2 follow-ups, 4 leads',
    items: [
      { type: 'reminder' as const, id: 't1', title: 'Call back Sample CC', href: '/' },
      { type: 'link' as const, title: 'Call queue', href: '/sales' },
    ],
    start_at: '2026-12-14T09:30:00.000Z',
    end_at: '2026-12-14T11:30:00.000Z',
    status: 'planned' as const,
  }

  it('writes a free, private, tagged event that never pings', () => {
    const e = blockToGoogleEvent(block, 'u1', 'https://app.example')
    expect(e.summary).toBe('Sales: Engineer OS and MVP Cricket')
    expect(e.transparency).toBe('transparent')
    expect(e.visibility).toBe('private')
    expect(e.colorId).toBe('10')
    expect(e.reminders).toEqual({ useDefault: false, overrides: [] })
    expect(e.extendedProperties?.private).toEqual({ [PLAN_EVENT_KEY]: 'u1', thBlock: 'b1' })
    expect(e.description).toBe('2 follow-ups, 4 leads\n\n- Call back Sample CC\n\nPlanned by My day: https://app.example/today')
    expect(isPlannerEvent(e)).toBe(true)
  })

  it('ticks done blocks and leaves real meetings alone on import', () => {
    expect(blockToGoogleEvent({ ...block, status: 'done' }, 'u1', '').summary).toBe('✓ Sales: Engineer OS and MVP Cricket')
    expect(isPlannerEvent({ extendedProperties: { private: { other: 'x' } } })).toBe(false)
    expect(isPlannerEvent({})).toBe(false)
  })
})
