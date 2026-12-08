import Link from 'next/link'
import { redirect } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import { createClient } from '@/lib/supabase/server'
import { getCurrentProfile } from '@/lib/auth/roles'
import { getTokenForUser } from '@/lib/google/mailbox'
import SyncCalendarButton from './SyncCalendarButton'

export const metadata = { title: 'Calendar' }
export const dynamic = 'force-dynamic'

type EventRow = {
  id: string
  title: string
  start_at: string
  end_at: string
  all_day: boolean
  location: string | null
  meet_link: string | null
  html_link: string | null
}

const TZ = 'Europe/London'
const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ })
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ })

function dayLabel(key: string, today: string, tomorrow: string): string {
  if (key === today) return 'Today'
  if (key === tomorrow) return 'Tomorrow'
  return new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ })
}

/** A seat's own Google calendar, next two weeks. Read here; add and edit in Google Calendar. */
export default async function SeatCalendarPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login?next=/sales/calendar')
  const token = await getTokenForUser(profile.id)

  const now = new Date()
  const start = new Date(now)
  start.setUTCHours(0, 0, 0, 0)
  const end = new Date(start.getTime() + 14 * 86400000)
  const { data } = token
    ? await supabase
        .from('calendar_events')
        .select('id, title, start_at, end_at, all_day, location, meet_link, html_link')
        .eq('user_id', profile.id)
        .gte('end_at', start.toISOString())
        .lt('start_at', end.toISOString())
        .order('start_at')
        .limit(300)
    : { data: [] }
  const events = (data ?? []) as EventRow[]

  const today = dayKey(now.toISOString())
  const tomorrow = dayKey(new Date(now.getTime() + 86400000).toISOString())
  const days = new Map<string, EventRow[]>()
  for (const e of events) {
    const k = e.all_day ? e.start_at.slice(0, 10) : dayKey(e.start_at)
    days.set(k, [...(days.get(k) ?? []), e])
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Calendar"
        description={token ? `Your Google calendar (${token.email}), next two weeks.` : 'Your Google calendar, once connected.'}
        actions={
          token ? (
            <div className="flex items-center gap-2">
              <SyncCalendarButton />
              <a className="btn btn-primary btn-sm" href="https://calendar.google.com/calendar/r/eventedit" target="_blank" rel="noreferrer">New event</a>
            </div>
          ) : undefined
        }
      />

      {!token ? (
        <section className="panel p-6 text-sm text-[color:var(--text-2)]">
          <p>Connect your Trailhead Google account to see your meetings here.</p>
          <Link href="/sales/settings" className="btn btn-primary btn-sm mt-3 inline-flex">Go to Settings</Link>
        </section>
      ) : events.length === 0 ? (
        <section className="panel p-6 text-sm text-[color:var(--text-2)]">Nothing in the next two weeks. New events can take up to five minutes to appear.</section>
      ) : (
        <div className="space-y-4">
          {[...days.entries()].map(([key, list]) => (
            <section key={key} className="panel p-4">
              <h2 className={`text-sm font-semibold ${key === today ? 'text-[color:var(--accent-strong)]' : ''}`}>{dayLabel(key, today, tomorrow)}</h2>
              <ul className="mt-2 divide-y divide-[var(--border)]">
                {list.map((e) => (
                  <li key={e.id} className="flex items-start gap-4 py-2.5 text-sm">
                    <span className="w-32 shrink-0 tabular-nums text-[color:var(--text-2)]">
                      {e.all_day ? 'All day' : `${time(e.start_at)} to ${time(e.end_at)}`}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{e.title}</span>
                      {e.location ? <span className="block truncate text-xs text-[color:var(--text-3)]">{e.location}</span> : null}
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      {e.meet_link ? (
                        <a className="btn btn-ghost btn-sm" href={e.meet_link} target="_blank" rel="noreferrer">Join</a>
                      ) : null}
                      {e.html_link ? (
                        <a className="text-xs text-[color:var(--accent-strong)] hover:underline" href={e.html_link} target="_blank" rel="noreferrer">Open</a>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
