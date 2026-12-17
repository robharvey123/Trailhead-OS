import ical from 'node-ical'
import { supabaseService } from '@/lib/supabase/service'
import { planFeedSync, type StoredFeedRow } from './feed-diff'

export interface CalendarFeed {
  id: string
  name: string
  url: string
  colour: string
  enabled: boolean
  refresh_minutes: number
  last_fetched_at: string | null
  last_error: string | null
  event_count: number
  created_at: string
  updated_at: string
}

interface ParsedEvent {
  uid: string
  title: string
  description: string | null
  start_at: string
  end_at: string
  all_day: boolean
  location: string | null
}

function isVEvent(
  component: ical.CalendarComponent
): component is ical.VEvent {
  return component.type === 'VEVENT'
}

function toIsoString(
  value: ical.DateWithTimeZone | Date | string | undefined
): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') {
    const d = new Date(value)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  return null
}

function isAllDay(event: ical.VEvent): boolean {
  const start = event.start
  if (!start) return false

  // node-ical sets dateOnly when the value is DATE (not DATE-TIME)
  if ('dateOnly' in start && (start as unknown as Record<string, unknown>).dateOnly) {
    return true
  }

  // Heuristic: if start has no time component (midnight UTC) and duration is in whole days
  if (start instanceof Date) {
    const h = start.getUTCHours()
    const m = start.getUTCMinutes()
    const s = start.getUTCSeconds()
    if (h === 0 && m === 0 && s === 0 && event.end instanceof Date) {
      const eh = event.end.getUTCHours()
      const em = event.end.getUTCMinutes()
      const es = event.end.getUTCSeconds()
      if (eh === 0 && em === 0 && es === 0) return true
    }
  }

  return false
}

export function parseIcalFeed(icsText: string): ParsedEvent[] {
  const parsed = ical.sync.parseICS(icsText)
  const events: ParsedEvent[] = []

  for (const key of Object.keys(parsed)) {
    const component = parsed[key]
    if (!component || !isVEvent(component)) continue

    const uid = component.uid
    const summary = component.summary
    if (!uid || !summary) continue

    const title = typeof summary === 'string' ? summary : summary.val
    const description = component.description
      ? typeof component.description === 'string'
        ? component.description
        : component.description.val
      : null
    const location = component.location
      ? typeof component.location === 'string'
        ? component.location
        : component.location.val
      : null

    const startAt = toIsoString(component.start)
    const endAt = toIsoString(component.end) ?? startAt
    if (!startAt || !endAt) continue

    events.push({
      uid,
      title,
      description,
      start_at: startAt,
      end_at: endAt,
      all_day: isAllDay(component),
      location,
    })
  }

  return events
}

export async function fetchAndSyncFeed(feed: CalendarFeed, userId?: string): Promise<{
  upserted: number
  removed: number
  error: string | null
}> {
  try {
    const response = await fetch(feed.url, {
      headers: { Accept: 'text/calendar' },
      signal: AbortSignal.timeout(30_000),
    })

    if (!response.ok) {
      const errorMsg = `HTTP ${response.status}: ${response.statusText}`
      await supabaseService
        .from('calendar_feeds')
        .update({
          last_error: errorMsg,
          last_fetched_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', feed.id)
      return { upserted: 0, removed: 0, error: errorMsg }
    }

    const icsText = await response.text()
    const allParsedEvents = parseIcalFeed(icsText)

    // Only sync events from the 1st of the current month onwards
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
    const parsedEvents = allParsedEvents.filter((e) => e.end_at >= monthStart)

    // Line the feed up with the rows already stored for it, so an unchanged
    // meeting keeps its row (and id) instead of being deleted and re-created
    // on every sync, which made the day planner report it as changed.
    const stored: StoredFeedRow[] = []
    const PAGE = 1000
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabaseService
        .from('calendar_events')
        .select('id, external_uid, colour, user_id, title, description, start_at, end_at, all_day, location')
        .eq('feed_id', feed.id)
        .order('id')
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`Could not read stored feed events: ${error.message}`)
      stored.push(...((data ?? []) as StoredFeedRow[]))
      if (!data || data.length < PAGE) break
    }

    const plan = planFeedSync(stored, parsedEvents, feed.colour, userId)
    const fields = (event: ParsedEvent) => ({
      title: event.title,
      description: event.description,
      start_at: event.start_at,
      end_at: event.end_at,
      all_day: event.all_day,
      location: event.location,
      colour: feed.colour,
      external_uid: event.uid,
      ...(userId ? { user_id: userId } : {}),
    })

    const BATCH_SIZE = 500
    let removed = 0
    for (let i = 0; i < plan.deletes.length; i += BATCH_SIZE) {
      const ids = plan.deletes.slice(i, i + BATCH_SIZE)
      const { error } = await supabaseService.from('calendar_events').delete().in('id', ids)
      if (error) throw new Error(`Delete failed: ${error.message}`)
      removed += ids.length
    }

    let upserted = 0
    for (const { id, event } of plan.updates) {
      const { error } = await supabaseService
        .from('calendar_events')
        .update({ ...fields(event), updated_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw new Error(`Update failed: ${error.message}`)
      upserted++
    }

    for (let i = 0; i < plan.inserts.length; i += BATCH_SIZE) {
      const batch = plan.inserts.slice(i, i + BATCH_SIZE).map((event) => ({
        ...fields(event),
        source: 'feed' as const,
        feed_id: feed.id,
        read_only: true,
      }))

      const { error: insertError } = await supabaseService
        .from('calendar_events')
        .insert(batch)
        .select('id')

      if (insertError) {
        await supabaseService
          .from('calendar_feeds')
          .update({
            last_error: `Insert batch failed: ${insertError.message}`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', feed.id)
        return { upserted, removed, error: `Insert failed: ${insertError.message} (code: ${insertError.code}, details: ${insertError.details})` }
      }

      upserted += batch.length
    }

    // Update feed metadata
    await supabaseService
      .from('calendar_feeds')
      .update({
        last_fetched_at: new Date().toISOString(),
        last_error: null,
        event_count: parsedEvents.length,
        updated_at: new Date().toISOString(),
      })
      .eq('id', feed.id)

    return { upserted, removed, error: null }
  } catch (err) {
    const errorMsg =
      err instanceof Error ? err.message : 'Unknown error fetching feed'
    await supabaseService
      .from('calendar_feeds')
      .update({
        last_error: errorMsg,
        last_fetched_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', feed.id)
    return { upserted: 0, removed: 0, error: errorMsg }
  }
}

export async function syncAllFeeds(userId?: string): Promise<{
  results: Array<{ feed_id: string; name: string; upserted: number; removed: number; error: string | null }>
}> {
  const { data: feeds } = await supabaseService
    .from('calendar_feeds')
    .select('*')
    .eq('enabled', true)
    .order('created_at')

  if (!feeds || feeds.length === 0) {
    return { results: [] }
  }

  const results: Array<{
    feed_id: string
    name: string
    upserted: number
    removed: number
    error: string | null
  }> = []

  for (const feed of feeds as CalendarFeed[]) {
    const result = await fetchAndSyncFeed(feed, userId)
    results.push({
      feed_id: feed.id,
      name: feed.name,
      ...result,
    })
  }

  return { results }
}
