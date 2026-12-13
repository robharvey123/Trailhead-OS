// Write a day's plan into the user's Google Calendar, so it shows on their phone
// and in Google. Each planned block (not calendar meetings, which are already
// there) becomes an event marked free, private and coloured by kind, tagged with
// private extended properties so:
//   - the next sync finds, updates or deletes exactly the events it made, with
//     no extra columns (blocks are rebuilt on every replan), and
//   - the calendar import (lib/google/calendar.ts) skips them, so the planner
//     never mistakes its own blocks for meetings.
// Never touches any other event.

import type { calendar_v3 } from 'googleapis'
import { supabaseService } from '@/lib/supabase/service'
import type { GoogleTokens } from '@/lib/types'
import { appOrigin } from '@/lib/site'
import { londonTodayKey } from '@/lib/tasks/dates'
import type { BlockKind, PlanItem } from './engine'
import { dayBounds } from './time'

/** Private extended property on every event the planner writes: the owner's user id. */
export const PLAN_EVENT_KEY = 'thPlan'
const BLOCK_KEY = 'thBlock'

/** Google Calendar colour ids (event palette). */
const COLOUR: Partial<Record<BlockKind, string>> = {
  sales: '10', // basil
  client: '9', // blueberry
  task: '8', // graphite
  admin: '8',
  prep: '8',
  follow_up: '6', // tangerine
  lunch: '5', // banana
}

/** True for an event the day planner wrote (skip it when importing the calendar). */
export function isPlannerEvent(e: Pick<calendar_v3.Schema$Event, 'extendedProperties'>): boolean {
  return Boolean(e.extendedProperties?.private?.[PLAN_EVENT_KEY])
}

export interface PlanBlockForGoogle {
  id: string
  kind: BlockKind
  title: string
  detail: string | null
  items: PlanItem[] | null
  start_at: string
  end_at: string
  status: 'planned' | 'done'
}

/** The Google event for a block. Pure, so it can be tested. */
export function blockToGoogleEvent(b: PlanBlockForGoogle, userId: string, origin: string): calendar_v3.Schema$Event {
  const items = (Array.isArray(b.items) ? b.items : []).filter((i) => i.type !== 'link').map((i) => `- ${i.title}`)
  const description = [b.detail, items.length ? items.join('\n') : null, `Planned by My day: ${origin}/today`].filter(Boolean).join('\n\n')
  return {
    summary: `${b.status === 'done' ? '✓ ' : ''}${b.title}`,
    description,
    start: { dateTime: b.start_at, timeZone: 'Europe/London' },
    end: { dateTime: b.end_at, timeZone: 'Europe/London' },
    transparency: 'transparent',
    visibility: 'private',
    colorId: COLOUR[b.kind],
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: { [PLAN_EVENT_KEY]: userId, [BLOCK_KEY]: b.id } },
  }
}

/** Fields compared to decide whether an event needs an update. */
function sameEvent(a: calendar_v3.Schema$Event, b: calendar_v3.Schema$Event): boolean {
  const t = (v?: string | null) => (v ? new Date(v).getTime() : 0)
  return (
    a.summary === b.summary &&
    (a.description ?? '') === (b.description ?? '') &&
    t(a.start?.dateTime) === t(b.start?.dateTime) &&
    t(a.end?.dateTime) === t(b.end?.dateTime) &&
    (a.colorId ?? null) === (b.colorId ?? null)
  )
}

async function tokenForUser(userId: string): Promise<GoogleTokens | null> {
  const { data } = await supabaseService
    .from('google_tokens')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  let token = (data as GoogleTokens | null) ?? null
  if (!token) {
    const { data: profile } = await supabaseService.from('profiles').select('role').eq('id', userId).maybeSingle()
    if (profile?.role === 'owner') {
      const { getOwnerToken } = await import('@/lib/google/mailbox')
      token = await getOwnerToken()
    }
  }
  if (!token || token.needs_reconnect) return null
  if (token.scope && !token.scope.includes('calendar.events') && !/auth\/calendar(\s|$)/.test(token.scope)) return null
  return token
}

export interface GoogleSyncResult {
  skipped?: string
  created: number
  updated: number
  deleted: number
}

/**
 * Make Google match the plan for one day: create, update and delete the
 * planner's own events. Past days are left alone. Meetings are never written.
 */
export async function syncPlanToGoogle(userId: string, dateKey: string): Promise<GoogleSyncResult> {
  const out: GoogleSyncResult = { created: 0, updated: 0, deleted: 0 }
  if (dateKey < londonTodayKey()) return { ...out, skipped: 'past day' }

  const { data: settingsRow } = await supabaseService.from('planner_settings').select('settings').eq('user_id', userId).maybeSingle()
  const { resolvePlannerSettings } = await import('./settings')
  if (!resolvePlannerSettings(settingsRow?.settings).googleWriteBack) return { ...out, skipped: 'turned off' }

  const token = await tokenForUser(userId)
  if (!token) return { ...out, skipped: 'no Google calendar access' }
  const { getCalendarClientForToken } = await import('@/lib/google/calendar')
  const calendar = await getCalendarClientForToken(token)

  const { data: plan } = await supabaseService.from('day_plans').select('id').eq('user_id', userId).eq('plan_date', dateKey).maybeSingle()
  const { data: rows } = plan
    ? await supabaseService.from('day_plan_blocks').select('id, kind, title, detail, items, start_at, end_at, status').eq('plan_id', plan.id)
    : { data: [] }
  const blocks = ((rows ?? []) as PlanBlockForGoogle[]).filter((b) => b.kind !== 'event')

  const { start, end } = dayBounds(dateKey)
  const existing: calendar_v3.Schema$Event[] = []
  let pageToken: string | undefined
  do {
    const res = await calendar.events.list({
      calendarId: 'primary',
      timeMin: start,
      timeMax: end,
      singleEvents: true,
      privateExtendedProperty: [`${PLAN_EVENT_KEY}=${userId}`],
      maxResults: 250,
      pageToken,
    })
    existing.push(...(res.data.items ?? []))
    pageToken = res.data.nextPageToken ?? undefined
  } while (pageToken)

  const byBlock = new Map<string, calendar_v3.Schema$Event>()
  for (const e of existing) {
    const id = e.extendedProperties?.private?.[BLOCK_KEY]
    // A duplicate for the same block (an earlier run that failed halfway) goes.
    if (!id || byBlock.has(id)) {
      if (e.id) await calendar.events.delete({ calendarId: 'primary', eventId: e.id }).catch(() => undefined)
      if (e.id) out.deleted++
      continue
    }
    byBlock.set(id, e)
  }

  const origin = appOrigin()
  const keep = new Set<string>()
  for (const b of blocks) {
    keep.add(b.id)
    const want = blockToGoogleEvent(b, userId, origin)
    const have = byBlock.get(b.id)
    if (!have?.id) {
      await calendar.events.insert({ calendarId: 'primary', requestBody: want, sendUpdates: 'none' })
      out.created++
    } else if (!sameEvent(have, want)) {
      await calendar.events.patch({ calendarId: 'primary', eventId: have.id, requestBody: want, sendUpdates: 'none' })
      out.updated++
    }
  }
  for (const [blockId, e] of byBlock) {
    if (keep.has(blockId) || !e.id) continue
    await calendar.events.delete({ calendarId: 'primary', eventId: e.id, sendUpdates: 'none' }).catch(() => undefined)
    out.deleted++
  }
  return out
}

/** Sync without ever failing the caller: a Google hiccup shouldn't stop planning. */
export async function syncPlanToGoogleSafe(userId: string, dateKey: string): Promise<void> {
  try {
    await syncPlanToGoogle(userId, dateKey)
  } catch (err) {
    console.error('[day-planner] Google write-back failed', userId, dateKey, err)
  }
}
