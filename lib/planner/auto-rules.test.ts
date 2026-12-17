import { describe, expect, it } from 'vitest'
import { calendarChange, morningMessage, MAX_AUTO_REPLANS, replanMessage, tickActions, wrapMessage, wrapSummary, type SummaryBlock } from './auto-rules'
import { DEFAULT_PLANNER_SETTINGS, resolvePlannerSettings, toMinutes } from './settings'
import { minutesToIso } from './time'

const DAY = '2026-12-14' // a Monday, GMT
const s = DEFAULT_PLANNER_SETTINGS
const at = (hhmm: string) => minutesToIso(DAY, toMinutes(hhmm))

function block(p: Partial<SummaryBlock> & Pick<SummaryBlock, 'kind'>, from: string, to: string): SummaryBlock {
  return { title: p.kind, detail: null, items: [], task_id: null, engagement_id: null, status: 'planned', time_entry_id: null, ...p, start_at: at(from), end_at: at(to) }
}

describe('tickActions', () => {
  const base = { isWorkDay: true, settings: s, signature: 'a|1|2' }

  it('plans in the morning once, on work days only', () => {
    expect(tickActions({ ...base, nowMinute: toMinutes('06:30'), plan: null })).toEqual([])
    expect(tickActions({ ...base, nowMinute: toMinutes('06:45'), plan: null })).toEqual(['morning'])
    expect(tickActions({ ...base, nowMinute: toMinutes('09:00'), plan: { event_signature: 'a|1|2', morning_sent_at: 'x' } })).toEqual([])
    expect(tickActions({ ...base, isWorkDay: false, nowMinute: toMinutes('07:00'), plan: null })).toEqual([])
  })

  it('replans when the calendar moved, not when the morning run will', () => {
    const plan = { event_signature: 'old', morning_sent_at: 'x' }
    expect(tickActions({ ...base, nowMinute: toMinutes('11:00'), plan })).toEqual(['replan'])
    expect(tickActions({ ...base, nowMinute: toMinutes('07:00'), plan: { event_signature: 'old' } })).toEqual(['morning'])
    expect(tickActions({ ...base, nowMinute: toMinutes('11:00'), plan: { ...plan, auto_replans: MAX_AUTO_REPLANS } })).toEqual([])
    // Same times under new ids (a feed re-created its events): nothing to do.
    const sameTimes = { ...base, nowMinute: toMinutes('11:00'), plan: { ...plan, event_signature: 'x|1|2,y|3|4' }, signature: 'p|3|4,q|1|2' }
    expect(tickActions(sameTimes)).toEqual([])
    expect(tickActions({ ...base, nowMinute: toMinutes('18:00'), plan: { ...plan, wrap_sent_at: 'x' } })).toEqual([])
  })

  it('wraps up after the day ends, once, within three hours', () => {
    const plan = { event_signature: 'a|1|2', morning_sent_at: 'x' }
    expect(tickActions({ ...base, nowMinute: toMinutes('17:15'), plan })).toEqual([])
    expect(tickActions({ ...base, nowMinute: toMinutes('17:30'), plan })).toEqual(['wrap'])
    expect(tickActions({ ...base, nowMinute: toMinutes('17:45'), plan: { ...plan, wrap_sent_at: 'x' } })).toEqual([])
    expect(tickActions({ ...base, nowMinute: toMinutes('21:00'), plan })).toEqual([])
  })

  it('respects the switches', () => {
    const off = resolvePlannerSettings({ autoPlan: false, autoReplan: false, wrapUp: false })
    expect(tickActions({ ...base, settings: off, nowMinute: toMinutes('07:00'), plan: null })).toEqual([])
    expect(tickActions({ ...base, settings: off, nowMinute: toMinutes('17:30'), plan: { event_signature: 'x' } })).toEqual([])
  })
})

describe('settings', () => {
  it('reads the automatic switches and morning time with defaults', () => {
    expect(resolvePlannerSettings(null)).toMatchObject({ autoPlan: true, morningAt: '06:45', autoReplan: true, wrapUp: true })
    expect(resolvePlannerSettings({ autoPlan: false, morningAt: '25:00' })).toMatchObject({ autoPlan: false, morningAt: '06:45' })
  })
})

describe('messages', () => {
  it('summarises the morning plan', () => {
    const blocks = [
      block({ kind: 'event', title: 'Qola call' }, '10:00', '10:30'),
      block({ kind: 'sales' }, '09:00', '09:50'),
      block({ kind: 'sales' }, '11:00', '12:00'),
      block({ kind: 'client', engagement_id: 'e1', title: 'Qola' }, '13:30', '15:00'),
      block({ kind: 'client', title: 'Bright Fire' }, '15:30', '16:30'),
      block({ kind: 'follow_up', task_id: 't1' }, '15:00', '15:15'),
      block({ kind: 'admin' }, '17:00', '17:30'),
    ]
    expect(morningMessage(blocks, 2, DAY)).toEqual({
      title: 'Your day is planned',
      body: "1 meeting, first Qola call at 10:00, sales 1h50 from 09:00, 2h30 work on Qola, Bright Fire, 1 follow-up. 2 follow-ups didn't fit.",
    })
    expect(morningMessage([], 0, DAY).body).toBe('A clear day. Nothing booked and nothing due.')
  })

  it('spots calendar changes still ahead', () => {
    const now = new Date(at('12:00'))
    const t = (h: string) => new Date(at(h)).getTime()
    const prev = [`a|${t('09:00')}|${t('09:30')}`, `b|${t('14:00')}|${t('15:00')}`, `c|${t('16:00')}|${t('16:30')}`].join(',')
    const events = [
      { id: 'a', title: 'Done earlier', start_at: at('09:15'), end_at: at('09:45'), all_day: false },
      { id: 'b', title: 'Pitch', start_at: at('15:00'), end_at: at('16:00'), all_day: false },
      { id: 'd', title: 'New call', start_at: at('13:00'), end_at: at('13:30'), all_day: false },
    ]
    const change = calendarChange(prev, events, now, DAY)
    expect(change).toEqual({ added: [{ title: 'New call', start: '13:00' }], moved: [{ title: 'Pitch', start: '15:00' }], removed: 1 })
    expect(replanMessage(change!).body).toBe('New: New call at 13:00. Moved: Pitch to 15:00. 1 meeting cancelled. The rest of today is replanned.')
    // A change only in the past is not worth a push.
    expect(calendarChange(prev.split(',')[0], [events[0]], now, DAY)).toBeNull()
  })

  it('ignores a meeting re-created under a new id at the same time', () => {
    const now = new Date(at('12:00'))
    const t = (h: string) => new Date(at(h)).getTime()
    const prev = [`old|${t('16:30')}|${t('17:00')}`, `b|${t('19:00')}|${t('19:15')}`].join(',')
    const events = [
      { id: 'new', title: 'Clubhouse viewing', start_at: at('16:30'), end_at: at('17:00'), all_day: false },
      { id: 'b', title: 'Reel', start_at: at('19:00'), end_at: at('19:15'), all_day: false },
    ]
    expect(calendarChange(prev, events, now, DAY)).toBeNull()
    // A real move of a re-created meeting still shows as a change.
    const moved = [{ ...events[0], start_at: at('17:00'), end_at: at('17:30') }, events[1]]
    expect(calendarChange(prev, moved, now, DAY)).toEqual({ added: [{ title: 'Clubhouse viewing', start: '17:00' }], moved: [], removed: 1 })
  })

  it('wraps up the day', () => {
    const blocks = [
      block({ kind: 'client', engagement_id: 'e1', items: [{ type: 'task', id: 't1', title: 'a', href: '/' }] }, '13:30', '15:00'),
      block({ kind: 'client', engagement_id: 'e2', time_entry_id: 'te' }, '15:00', '16:00'),
      block({ kind: 'task', task_id: 't2', engagement_id: 'e1' }, '16:00', '16:30'),
      block({ kind: 'task', task_id: 't3' }, '16:30', '17:00'),
      block({ kind: 'sales', items: [{ type: 'link', title: 'Call queue', href: '/' }] }, '09:30', '11:30'),
    ]
    const w = wrapSummary(blocks, new Set(['t2', 't3']))
    expect(w).toEqual({ done: 1, carry: ['t2', 't3'], toLog: 120 })
    expect(wrapMessage(w)).toEqual({ title: 'Day wrap-up', body: '1 done, 2 carry to tomorrow. 2h of client time to log.' })
    expect(wrapMessage({ done: 0, carry: [], toLog: 0 })).toBeNull()
  })
})
