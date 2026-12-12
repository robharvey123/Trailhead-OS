'use client'

import Link from 'next/link'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin, {
  type DateClickArg,
  type EventResizeDoneArg,
} from '@fullcalendar/interaction'
import timeGridPlugin from '@fullcalendar/timegrid'
import listPlugin from '@fullcalendar/list'
import type {
  DateSelectArg,
  DatesSetArg,
  EventClickArg,
  EventDropArg,
  EventInput,
} from '@fullcalendar/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { apiFetch } from '@/lib/api-fetch'
import PageHeader from '@/components/ui/PageHeader'
import { getWorkstreamAccentHex } from '@/lib/os'
import { formatTaskSchedule } from '@/lib/os'
import { bulkUpdateTasks } from '@/app/(os)/my-work/actions'
import type {
  CalendarEvent,
  Contact,
  ProjectListItem,
  TaskWithWorkstream,
  Workstream,
} from '@/lib/types'
import PriorityBadge from './PriorityBadge'
import ConfirmDialog from './ConfirmDialog'
import WorkstreamBadge from './WorkstreamBadge'
import LogToCrmForm from './LogToCrmForm'
import StartCallButton from './calls/StartCallButton'
import AddCallButton from './calls/AddCallButton'
import EntityCombobox from './EntityCombobox'
import AttendeePicker, { attendeeList } from './calendar/AttendeePicker'
import CalendarRail, { type RailItem } from './calendar/CalendarRail'
import { useCalls } from './calls/CallProvider'

// The event colour picker. These values are data: the chosen hex is stored on
// the event row and applied by FullCalendar, so they stay literal hex.
const EVENT_COLOURS = [
  { label: 'Blue', value: '#3B82F6' },
  { label: 'Green', value: '#10B981' },
  { label: 'Amber', value: '#F59E0B' },
  { label: 'Red', value: '#EF4444' },
  { label: 'Purple', value: '#8B5CF6' },
  { label: 'Coral', value: '#D85A30' },
] as const

type CalendarFeedResponse = {
  events: CalendarEvent[]
  tasks: TaskWithWorkstream[]
}

type SelectedCalendarItem =
  | { type: 'task'; data: TaskWithWorkstream }
  | { type: 'event'; data: CalendarEvent }
  | null

interface EventFormState {
  title: string
  description: string
  all_day: boolean
  start_date: string
  start_time: string
  end_date: string
  end_time: string
  location: string
  workstream_id: string
  contact_id: string
  project_id: string
  colour: string
  add_meet: boolean
  add_call: boolean
  attendees: string
}

function pad(value: number) {
  return String(value).padStart(2, '0')
}

function formatLocalDate(value: Date) {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}

function formatLocalTime(value: Date) {
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`
}

function parseLocalDateTime(date: string, time: string) {
  return new Date(`${date}T${time || '00:00'}`)
}

function addDays(value: Date, days: number) {
  const next = new Date(value)
  next.setDate(next.getDate() + days)
  return next
}

function addHours(value: Date, hours: number) {
  const next = new Date(value)
  next.setHours(next.getHours() + hours)
  return next
}

function formatDateRange(startAt: string, endAt: string, allDay: boolean) {
  const start = new Date(startAt)
  const end = new Date(endAt)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return allDay ? `${startAt} - ${endAt}` : `${startAt} - ${endAt}`
  }

  if (allDay) {
    const inclusiveEnd = new Date(end.getTime() - 1)
    const sameDay = formatLocalDate(start) === formatLocalDate(inclusiveEnd)

    if (sameDay) {
      return new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(start)
    }

    return `${new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(start)} - ${new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(inclusiveEnd)}`
  }

  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
  if (formatLocalDate(start) === formatLocalDate(end)) {
    return `${day.format(start)}, ${time.format(start)} to ${time.format(end)}`
  }
  return `${day.format(start)}, ${time.format(start)} to ${day.format(end)}, ${time.format(end)}`
}

function createDefaultFormState() {
  const start = new Date()
  start.setMinutes(0, 0, 0)
  start.setHours(start.getHours() + 1)
  const end = new Date(start)
  end.setHours(end.getHours() + 1)

  return {
    title: '',
    description: '',
    all_day: false,
    start_date: formatLocalDate(start),
    start_time: formatLocalTime(start),
    end_date: formatLocalDate(end),
    end_time: formatLocalTime(end),
    location: '',
    workstream_id: '',
    contact_id: '',
    project_id: '',
    colour: EVENT_COLOURS[0].value,
    add_meet: false,
    add_call: false,
    attendees: '',
  }
}

function createFormStateFromSelection(selection: {
  start: Date
  end: Date
  allDay: boolean
}): EventFormState {
  const { start, end, allDay } = selection

  if (allDay) {
    const inclusiveEnd = new Date(end.getTime() - 1)
    return {
      title: '',
      description: '',
      all_day: true,
      start_date: formatLocalDate(start),
      start_time: '09:00',
      end_date: formatLocalDate(inclusiveEnd),
      end_time: '17:00',
      location: '',
      workstream_id: '',
      contact_id: '',
      project_id: '',
      colour: EVENT_COLOURS[0].value,
      add_meet: false,
      add_call: false,
      attendees: '',
    }
  }

  return {
    title: '',
    description: '',
    all_day: false,
    start_date: formatLocalDate(start),
    start_time: formatLocalTime(start),
    end_date: formatLocalDate(end),
    end_time: formatLocalTime(end),
    location: '',
    workstream_id: '',
    contact_id: '',
    project_id: '',
    colour: EVENT_COLOURS[0].value,
    add_meet: false,
    add_call: false,
    attendees: '',
  }
}

function createFormStateFromEvent(event: CalendarEvent): EventFormState {
  const start = new Date(event.start_at)
  const end = new Date(event.end_at)
  const displayEnd = event.all_day ? new Date(end.getTime() - 1) : end

  return {
    title: event.title,
    description: event.description ?? '',
    all_day: event.all_day,
    start_date: formatLocalDate(start),
    start_time: formatLocalTime(start),
    end_date: formatLocalDate(displayEnd),
    end_time: formatLocalTime(displayEnd),
    location: event.location ?? '',
    workstream_id: event.workstream_id ?? '',
    contact_id: event.contact_id ?? '',
    project_id: event.project_id ?? '',
    colour: event.colour ?? EVENT_COLOURS[0].value,
    add_meet: false,
    add_call: false,
    attendees: '',
  }
}


function buildPayloadFromForm(form: EventFormState) {
  if (!form.title.trim()) {
    throw new Error('Title is required')
  }

  if (!form.start_date || !form.end_date) {
    throw new Error('Start and end dates are required')
  }

  if (form.all_day) {
    const start = parseLocalDateTime(form.start_date, '00:00')
    const end = addDays(parseLocalDateTime(form.end_date, '00:00'), 1)

    if (end.getTime() < start.getTime()) {
      throw new Error('End date must be on or after the start date')
    }

    return {
      title: form.title.trim(),
      description: form.description.trim() || null,
      all_day: true,
      start_at: start.toISOString(),
      end_at: end.toISOString(),
      location: form.location.trim() || null,
      workstream_id: form.workstream_id || null,
      contact_id: form.contact_id || null,
      project_id: form.project_id || null,
      colour: form.colour,
    }
  }

  if (!form.start_time || !form.end_time) {
    throw new Error('Start and end times are required')
  }

  const start = parseLocalDateTime(form.start_date, form.start_time)
  const end = parseLocalDateTime(form.end_date, form.end_time)

  if (end.getTime() < start.getTime()) {
    throw new Error('End time must be on or after the start time')
  }

  return {
    title: form.title.trim(),
    description: form.description.trim() || null,
    all_day: false,
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    location: form.location.trim() || null,
    workstream_id: form.workstream_id || null,
    contact_id: form.contact_id || null,
    project_id: form.project_id || null,
    colour: form.colour,
  }
}

function getTaskColour(task: TaskWithWorkstream, workstreams: Workstream[]) {
  const workstream = workstreams.find(
    (entry) => entry.id === task.workstream_id
  )
  if (!workstream) {
    return getWorkstreamAccentHex()
  }

  return getWorkstreamAccentHex(workstream.colour || workstream.slug)
}

function getWorkstreamById(workstreams: Workstream[], id?: string | null) {
  if (!id) {
    return null
  }

  return workstreams.find((entry) => entry.id === id) ?? null
}

function getContactById(contacts: Contact[], id?: string | null) {
  if (!id) {
    return null
  }

  return contacts.find((entry) => entry.id === id) ?? null
}

/** A soft fill for an event chip: its colour mixed into the page background. */
function tint(colour: string) {
  return `color-mix(in srgb, ${colour} 16%, var(--bg))`
}

function eventColour(event: CalendarEvent) {
  return event.colour || (event.source === 'feed' ? 'var(--amber)' : 'var(--accent-strong)')
}

function toEventInput(
  events: CalendarEvent[],
  tasks: TaskWithWorkstream[],
  workstreams: Workstream[]
): EventInput[] {
  const taskInputs = tasks
    .filter((task) => task.due_date)
    .map((task) => {
      const hasTime = Boolean(task.due_time)

      return {
        id: `task-${task.id}`,
        title: task.title,
        date: hasTime ? undefined : task.due_date!,
        start: hasTime ? `${task.due_date}T${task.due_time}` : undefined,
        allDay: !hasTime,
        backgroundColor: tint(getTaskColour(task, workstreams)),
        borderColor: getTaskColour(task, workstreams),
        textColor: 'var(--text)',
        classNames: ['cal-ev', 'cal-ev-task'],
        durationEditable: false,
        extendedProps: {
          type: 'task',
          data: task,
        },
      }
    })

  const eventInputs = events.map((event) => ({
    id: `event-${event.id}`,
    title: event.title,
    start: event.all_day
      ? formatLocalDate(new Date(event.start_at))
      : event.start_at,
    end: event.all_day ? formatLocalDate(new Date(event.end_at)) : event.end_at,
    allDay: event.all_day,
    // No stored colour: blue ink, which carries FullCalendar's white event type.
    backgroundColor: tint(eventColour(event)),
    borderColor: eventColour(event),
    textColor: 'var(--text)',
    classNames: ['cal-ev', event.read_only ? 'cal-ev-readonly' : ''],
    editable: !event.read_only,
    extendedProps: {
      type: 'event',
      data: event,
      source: event.source,
      meet: Boolean(event.meet_link),
    },
  }))

  return [...taskInputs, ...eventInputs]
}

/** Event chip: title first, then time on its own line in the time grid; small markers for calls. */
const VIEWS = [
  { key: 'listWeek', label: 'Schedule' },
  { key: 'timeGridDay', label: 'Day' },
  { key: 'timeGridWeek', label: 'Week' },
  { key: 'dayGridMonth', label: 'Month' },
] as const

function renderEventContent(arg: { event: { title: string; extendedProps: Record<string, unknown> }; timeText: string; view: { type: string } }) {
  const props = arg.event.extendedProps
  const data = props.data as CalendarEvent | undefined
  const isTask = props.type === 'task'
  const call = !isTask && (data?.call_room_id || data?.meet_link)
  const grid = arg.view.type.startsWith('timeGrid')
  const badge = call ? <span className="cal-chip-call">{data?.call_room_id ? 'Call' : 'Meet'}</span> : null
  return (
    <span className={`cal-chip ${grid ? 'cal-chip-grid' : ''}`} title={arg.event.title}>
      <span className="cal-chip-row">
        {isTask ? <span className="cal-chip-task" aria-label="Task" /> : null}
        <span className="cal-chip-title">{arg.event.title}</span>
        {grid ? null : badge}
      </span>
      {grid && (arg.timeText || badge) ? (
        <span className="cal-chip-row">
          {arg.timeText ? <span className="cal-chip-time">{arg.timeText}</span> : null}
          {badge}
        </span>
      ) : null}
    </span>
  )
}

function buildEventPatchFromCalendarApi(event: {
  start: Date | null
  end: Date | null
  allDay: boolean
}) {
  if (!event.start) {
    throw new Error('Event start time is missing')
  }

  if (event.allDay) {
    return {
      start_at: event.start.toISOString(),
      end_at: (event.end ?? addDays(event.start, 1)).toISOString(),
      all_day: true,
    }
  }

  return {
    start_at: event.start.toISOString(),
    end_at: (event.end ?? event.start).toISOString(),
    all_day: false,
  }
}

export default function CalendarClient({
  workstreams,
  contacts,
  projects,
  accounts = [],
  engagements = [],
  googleConnected,
  feeds = [],
}: {
  workstreams: Workstream[]
  contacts: Contact[]
  projects: ProjectListItem[]
  accounts?: Array<{ id: string; name: string }>
  engagements?: Array<{ id: string; name: string }>
  googleConnected: boolean
  feeds?: Array<{ id: string; name: string; colour: string | null }>
}) {
  const calendarRef = useRef<FullCalendar | null>(null)
  const calendarFrameRef = useRef<HTMLDivElement | null>(null)

  // FullCalendar sizes its grid tables only on window resize. The panel can
  // change width without one (sidebar collapse, rail stacking, fonts loading),
  // which left an empty strip on the right of the grid. Re-measure whenever
  // the frame itself changes width.
  useEffect(() => {
    const frame = calendarFrameRef.current
    if (!frame || typeof ResizeObserver === 'undefined') return
    let lastWidth = frame.clientWidth
    let raf = 0
    const observer = new ResizeObserver((entries) => {
      const width = Math.round(entries[0]?.contentRect.width ?? 0)
      if (width === lastWidth) return
      lastWidth = width
      window.cancelAnimationFrame(raf)
      raf = window.requestAnimationFrame(() => calendarRef.current?.getApi().updateSize())
    })
    observer.observe(frame)
    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(raf)
    }
  }, [])

  // Open the time grid scrolled to ~now, so the current time is on screen (the
  // nowIndicator red line sits just below the top).
  const initialScrollTime = useMemo(() => {
    const now = new Date()
    return `${String(Math.max(0, now.getHours() - 1)).padStart(2, '0')}:00:00`
  }, [])

  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [tasks, setTasks] = useState<TaskWithWorkstream[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedItem, setSelectedItem] = useState<SelectedCalendarItem>(null)
  const [deleteEventTarget, setDeleteEventTarget] = useState<CalendarEvent | null>(null)
  const [deleteEventLoading, setDeleteEventLoading] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editingEventId, setEditingEventId] = useState<string | null>(null)
  const [form, setForm] = useState<EventFormState>(createDefaultFormState())
  const [formError, setFormError] = useState<string | null>(null)
  const [formSaving, setFormSaving] = useState(false)
  const [meetToast, setMeetToast] = useState<string | null>(null)
  const [projectFilter, setProjectFilter] = useState('')
  // Which "calendars" are visible. Empty set = all shown. Keys: 'tasks',
  // 'events' (app/Google/Microsoft), and `feed:<id>` per subscribed feed.
  const [hiddenCalendars, setHiddenCalendars] = useState<Set<string>>(new Set())
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced'>(
    'idle'
  )
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)
  const [initialView] = useState(() => {
    try {
      const stored = window.localStorage.getItem('calendar:view')
      if (stored && VIEWS.some((v) => v.key === stored)) return stored
    } catch {}
    return window.matchMedia('(max-width: 639px)').matches ? 'listWeek' : 'timeGridWeek'
  })
  const [view, setView] = useState(initialView)
  const [rangeTitle, setRangeTitle] = useState('')
  const [range, setRange] = useState<{ start: number; end: number } | null>(null)
  const calls = useCalls()
  // Ticks each minute so "Now" and past items in the rail stay current.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])

  const calendarOptions = [
    { key: 'tasks', label: 'Tasks', colour: 'var(--accent)' },
    { key: 'events', label: 'My events', colour: 'var(--accent-strong)' },
    ...feeds.map((feed) => ({ key: `feed:${feed.id}`, label: feed.name, colour: feed.colour || 'var(--text-3)' })),
  ]
  const calendarKeyForEvent = (event: CalendarEvent) =>
    event.source === 'feed' && event.feed_id ? `feed:${event.feed_id}` : 'events'

  function toggleCalendar(key: string) {
    setHiddenCalendars((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const projectScopedEvents = projectFilter
    ? events.filter((event) => event.project_id === projectFilter)
    : events
  const filteredEvents = projectScopedEvents.filter((event) => !hiddenCalendars.has(calendarKeyForEvent(event)))
  const projectScopedTasks = projectFilter
    ? tasks.filter((task) => task.project_id === projectFilter)
    : tasks
  const filteredTasksForCalendar = hiddenCalendars.has('tasks') ? [] : projectScopedTasks
  const fullCalendarEvents = toEventInput(filteredEvents, filteredTasksForCalendar, workstreams)
  const selectedEvent =
    selectedItem?.type === 'event' ? selectedItem.data : null
  const selectedTask = selectedItem?.type === 'task' ? selectedItem.data : null

  const filteredProjects = projects.filter(
    (project) => !form.workstream_id || project.workstream_id === form.workstream_id
  )

  useEffect(() => {
    try {
      setLastSyncedAt(window.localStorage.getItem('calendar:last-google-sync'))
    } catch {}
  }, [])

  async function loadCalendarRange(start: string, end: string) {
    setLoading(true)
    setError(null)

    try {
      const response = await apiFetch<CalendarFeedResponse>(
        `/api/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`
      )
      setEvents(response.events)
      setTasks(response.tasks)
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Failed to load calendar'
      )
    } finally {
      setLoading(false)
    }
  }

  function closeForm() {
    setFormOpen(false)
    setEditingEventId(null)
    setFormError(null)
    setForm(createDefaultFormState())
    calendarRef.current?.getApi().unselect()
  }

  function openCreateForm(selection: {
    start: Date
    end: Date
    allDay: boolean
  }) {
    setSelectedItem(null)
    setEditingEventId(null)
    setForm(createFormStateFromSelection(selection))
    setFormError(null)
    setFormOpen(true)
  }

  function openEditForm(event: CalendarEvent) {
    setEditingEventId(event.id)
    setForm(createFormStateFromEvent(event))
    setFormError(null)
    setFormOpen(true)
  }

  async function handleDatesSet(arg: DatesSetArg) {
    setView(arg.view.type)
    setRangeTitle(arg.view.title)
    setRange({ start: arg.start.getTime(), end: arg.end.getTime() })
    await loadCalendarRange(arg.start.toISOString(), arg.end.toISOString())
  }

  function changeView(next: string) {
    calendarRef.current?.getApi().changeView(next)
    try {
      window.localStorage.setItem('calendar:view', next)
    } catch {}
  }

  const todayStart = new Date(nowMs)
  todayStart.setHours(0, 0, 0, 0)
  const todayEnd = addDays(todayStart, 1)
  const todayVisible = !!range && range.start <= nowMs && range.end > nowMs
  const todayKey = formatLocalDate(todayStart)
  const todayItems: RailItem[] = [
    ...filteredEvents
      .filter((e) => new Date(e.start_at) < todayEnd && new Date(e.end_at) > todayStart)
      .map((e): RailItem => ({ kind: 'event', at: new Date(e.start_at).getTime(), allDay: e.all_day, event: e, colour: eventColour(e) })),
    ...filteredTasksForCalendar
      .filter((t) => t.due_date === todayKey)
      .map((t): RailItem => ({ kind: 'task', at: todayStart.getTime(), allDay: true, task: t, colour: getTaskColour(t, workstreams) })),
  ].sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.at - b.at)

  function handleDateClick(arg: DateClickArg) {
    const start = arg.date
    const end = arg.allDay ? addDays(start, 1) : addHours(start, 1)
    openCreateForm({ start, end, allDay: arg.allDay })
  }

  function handleSelect(arg: DateSelectArg) {
    openCreateForm({
      start: arg.start,
      end: arg.end,
      allDay: arg.allDay,
    })
  }

  function handleEventClick(arg: EventClickArg) {
    const itemType = arg.event.extendedProps.type as 'task' | 'event'

    if (itemType === 'task') {
      setSelectedItem({
        type: 'task',
        data: arg.event.extendedProps.data as TaskWithWorkstream,
      })
      return
    }

    setSelectedItem({
      type: 'event',
      data: arg.event.extendedProps.data as CalendarEvent,
    })
  }

  async function handleReschedule(arg: EventDropArg | EventResizeDoneArg) {
    const itemType = arg.event.extendedProps.type as 'task' | 'event'

    try {
      if (itemType === 'task') {
        const task = arg.event.extendedProps.data as TaskWithWorkstream
        if (!arg.event.start) {
          throw new Error('Task date is missing')
        }

        // Tasks are date-only: a drop onto a time slot keeps just the day.
        const dueDate = formatLocalDate(arg.event.start)
        const res = await bulkUpdateTasks([task.id], { dueDate })
        if (res.error) throw new Error(res.error)
        const moved: TaskWithWorkstream = { ...task, due_date: dueDate, due_time: null }

        setTasks((current) =>
          current.map((entry) => (entry.id === task.id ? moved : entry))
        )

        if (selectedItem?.type === 'task' && selectedItem.data.id === task.id) {
          setSelectedItem({ type: 'task', data: moved })
        }

        return
      }

      const event = arg.event.extendedProps.data as CalendarEvent
      const payload = buildEventPatchFromCalendarApi(arg.event)
      const response = await apiFetch<{ event: CalendarEvent }>(
        `/api/calendar/${event.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      )

      setEvents((current) =>
        current.map((entry) => (entry.id === event.id ? response.event : entry))
      )

      if (selectedItem?.type === 'event' && selectedItem.data.id === event.id) {
        setSelectedItem({ type: 'event', data: response.event })
      }
    } catch (saveError) {
      arg.revert()
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Failed to reschedule item'
      )
    }
  }

  async function handleSaveEvent() {
    setFormSaving(true)
    setFormError(null)

    try {
      const payload = buildPayloadFromForm(form)

      if (editingEventId) {
        const response = await apiFetch<{ event: CalendarEvent }>(
          `/api/calendar/${editingEventId}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        )

        setEvents((current) =>
          current.map((entry) =>
            entry.id === editingEventId ? response.event : entry
          )
        )
        setSelectedItem({ type: 'event', data: response.event })
      } else {
        const response = await apiFetch<{ event: CalendarEvent; meetLink: string | null }>(
          '/api/calendar',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...payload,
              add_meet: form.add_meet,
              add_call: form.add_call,
              attendees: attendeeList(form.attendees),
            }),
          }
        )

        setEvents((current) =>
          [...current, response.event].sort(
            (left, right) =>
              new Date(left.start_at).getTime() -
              new Date(right.start_at).getTime()
          )
        )
        setSelectedItem({ type: 'event', data: response.event })
        if (response.meetLink) setMeetToast(response.meetLink)
      }

      closeForm()
    } catch (saveError) {
      setFormError(
        saveError instanceof Error ? saveError.message : 'Failed to save event'
      )
    } finally {
      setFormSaving(false)
    }
  }

  async function handleDeleteEvent(event: CalendarEvent) {
    setDeleteEventTarget(event)
  }

  async function confirmDeleteEvent() {
    if (!deleteEventTarget) return
    setDeleteEventLoading(true)

    try {
      await apiFetch(`/api/calendar/${deleteEventTarget.id}`, { method: 'DELETE' })
      setEvents((current) => current.filter((entry) => entry.id !== deleteEventTarget.id))
      setSelectedItem(null)
      setDeleteEventTarget(null)
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : 'Failed to delete event'
      )
    } finally {
      setDeleteEventLoading(false)
    }
  }

  async function handleGoogleSync() {
    setSyncState('syncing')
    setError(null)

    try {
      const result = await apiFetch<{ pushed: number; pulled: number }>('/api/calendar/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'both', days: 60 }),
      })

      const calendarApi = calendarRef.current?.getApi()
      if (calendarApi) {
        await loadCalendarRange(
          calendarApi.view.activeStart.toISOString(),
          calendarApi.view.activeEnd.toISOString()
        )
      }

      const syncedAt = new Date().toISOString()
      setLastSyncedAt(syncedAt)
      try {
        window.localStorage.setItem('calendar:last-google-sync', syncedAt)
      } catch {}

      setSyncState('synced')
      if (result.pulled === 0 && result.pushed === 0) {
        setError('Sync completed but no events were found. Check your calendar selections in Integrations.')
      }
      window.setTimeout(() => setSyncState('idle'), 3000)
    } catch (syncError) {
      setSyncState('idle')
      setError(
        syncError instanceof Error
          ? syncError.message
          : 'Failed to sync with Google'
      )
    }
  }

  return (
    <>
      <div className="space-y-4">
        <PageHeader
          title="Calendar"
          actions={
            <button
              type="button"
              onClick={() =>
                openCreateForm({
                  start: new Date(),
                  end: addHours(new Date(), 1),
                  allDay: false,
                })
              }
              className="btn btn-primary btn-sm"
            >
              New event
            </button>
          }
        />

        {error ? (
          <div className="rounded-card border border-[color:var(--red)] bg-[var(--red-dim)] px-4 py-3 text-sm text-[color:var(--red-strong)]">
            {error}
          </div>
        ) : null}

        <div className="@container">
          <div className="grid grid-cols-1 items-start gap-4 @min-[1080px]:grid-cols-[17rem_minmax(0,1fr)]">
            <div className="order-2 min-w-0 @min-[1080px]:order-none @min-[1080px]:sticky @min-[1080px]:top-4">
              <CalendarRail
                today={todayItems}
                now={nowMs}
                todayVisible={todayVisible}
                onJumpToday={() => calendarRef.current?.getApi().today()}
                onOpen={(item) =>
                  setSelectedItem(item.kind === 'event' ? { type: 'event', data: item.event } : { type: 'task', data: item.task })
                }
                onJoinCall={(roomId) => void calls.join(roomId)}
                options={calendarOptions}
                hidden={hiddenCalendars}
                onToggle={toggleCalendar}
                projects={projects}
                projectFilter={projectFilter}
                onProjectFilter={setProjectFilter}
                googleConnected={googleConnected}
                lastSyncedAt={lastSyncedAt}
                syncState={syncState}
                onSync={() => void handleGoogleSync()}
              />
            </div>

            <section className="panel min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border)] px-3 py-2.5 sm:px-4">
                <div className="flex items-center gap-1">
                  <button type="button" className="cal-nav" aria-label="Previous" onClick={() => calendarRef.current?.getApi().prev()}>
                    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <button type="button" className="cal-nav" aria-label="Next" onClick={() => calendarRef.current?.getApi().next()}>
                    <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm ml-1" disabled={todayVisible && view !== 'dayGridMonth'} onClick={() => calendarRef.current?.getApi().today()}>
                    Today
                  </button>
                </div>
                <h2 className="m-0 mr-auto min-w-0 truncate text-[17px] font-semibold tracking-[-0.01em]" aria-live="polite">{rangeTitle}</h2>
                {loading ? <span className="text-xs text-[var(--text-3)]">Loading…</span> : null}
                <div className="seg-toggle" role="group" aria-label="View">
                  {VIEWS.map((v) => (
                    <button key={v.key} type="button" className={view === v.key ? 'active' : ''} aria-pressed={view === v.key} onClick={() => changeView(v.key)}>
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>

              <div ref={calendarFrameRef} className="cal-frame p-0">
                <FullCalendar
                  ref={calendarRef}
                  plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
                  initialView={initialView}
                  firstDay={1}
                  headerToolbar={false}
                  titleFormat={{ year: 'numeric', month: 'long', day: 'numeric' }}
                  dayHeaderFormat={{ weekday: 'short', day: 'numeric' }}
                  // Time grids scroll inside the panel and open at ~now; the schedule grows with its content.
                  height={view.startsWith('list') ? 'auto' : 720}
                  expandRows
                  stickyHeaderDates
                  scrollTime={initialScrollTime}
                  slotDuration="00:30:00"
                  slotLabelInterval="01:00"
                  slotLabelFormat={{ hour: 'numeric', minute: '2-digit', omitZeroMinute: true, meridiem: 'short' }}
                  eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
                  listDayFormat={{ weekday: 'long', day: 'numeric', month: 'long' }}
                  listDaySideFormat={false}
                  noEventsContent="Nothing booked this week."
                  allDayText="All day"
                  nowIndicator
                  dayMaxEvents={3}
                  editable
                  selectable
                  eventContent={renderEventContent}
                  events={fullCalendarEvents}
                  datesSet={handleDatesSet}
                  dateClick={handleDateClick}
                  eventClick={handleEventClick}
                  select={handleSelect}
                  eventDrop={handleReschedule}
                  eventResize={handleReschedule}
                />
              </div>
            </section>
          </div>
        </div>
      </div>

      {selectedItem ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-[var(--navy)]/40">
          <button
            type="button"
            aria-label="Close detail panel"
            className="flex-1"
            onClick={() => setSelectedItem(null)}
          />
          <div
            role="dialog"
            aria-label={selectedTask?.title ?? selectedEvent?.title ?? 'Calendar item'}
            className="relative flex h-full w-full max-w-md flex-col border-l border-[color:var(--border)] bg-[var(--bg)] shadow-[var(--shadow-lg)]"
          >
            <header className="flex items-start gap-3 border-b border-[var(--border)] px-5 py-4">
              <span
                aria-hidden="true"
                className="mt-1 h-10 w-1 shrink-0 rounded-full"
                style={{
                  background: selectedTask
                    ? getTaskColour(selectedTask, workstreams)
                    : selectedEvent
                      ? eventColour(selectedEvent)
                      : 'var(--accent)',
                }}
              />
              <div className="min-w-0 flex-1">
                <p className="os-eyebrow m-0">{selectedTask ? 'Task' : 'Event'}</p>
                <h2 className="m-0 mt-1 text-lg font-semibold leading-snug tracking-[-0.01em]">
                  {selectedTask?.title ?? selectedEvent?.title}
                </h2>
                <p className="m-0 mt-1 text-sm text-[color:var(--text-2)]">
                  {selectedTask
                    ? `Due ${formatTaskSchedule(selectedTask.due_date, selectedTask.due_time)}`
                    : selectedEvent
                      ? formatDateRange(selectedEvent.start_at, selectedEvent.end_at, selectedEvent.all_day)
                      : null}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {selectedTask ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2">
                  <PriorityBadge priority={selectedTask.priority} />
                  {selectedTask.workstream_label ? (
                    <WorkstreamBadge
                      label={selectedTask.workstream_label}
                      slug={selectedTask.workstream_slug}
                      colour={selectedTask.workstream_colour}
                    />
                  ) : null}
                </div>
                <p className="m-0 whitespace-pre-wrap text-sm text-[color:var(--text-2)]">
                  {selectedTask.description || 'No description yet.'}
                </p>
                <Link href={`/my-work/${selectedTask.id}?from=/calendar`} className="btn btn-primary btn-sm">
                  Open task
                </Link>
              </div>
            ) : selectedEvent ? (
              <div className="space-y-5">
                {(selectedEvent.call_room_id || selectedEvent.meet_link || (!selectedEvent.read_only && !selectedEvent.all_day)) ? (
                  <div className="flex flex-wrap gap-2">
                    {selectedEvent.call_room_id ? (
                      <StartCallButton roomId={selectedEvent.call_room_id} label="Join call" className="btn btn-primary btn-sm" />
                    ) : !selectedEvent.read_only && !selectedEvent.all_day ? (
                      <AddCallButton
                        eventId={selectedEvent.id}
                        onAdded={(roomId, url) => {
                          const next = { ...selectedEvent, call_room_id: roomId, location: url }
                          setEvents((current) => current.map((e) => (e.id === next.id ? next : e)))
                          setSelectedItem({ type: 'event', data: next })
                        }}
                      />
                    ) : null}
                    {selectedEvent.meet_link ? (
                      <a href={selectedEvent.meet_link} target="_blank" rel="noopener noreferrer" className={selectedEvent.call_room_id ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'}>
                        Join Google Meet
                      </a>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const workstream = getWorkstreamById(workstreams, selectedEvent.workstream_id)
                    return workstream ? (
                      <WorkstreamBadge label={workstream.label} slug={workstream.slug} colour={workstream.colour} />
                    ) : null
                  })()}
                  {selectedEvent.source === 'google' ? <span className="tag-chip grey">From Google</span> : null}
                  {selectedEvent.source === 'feed' ? <span className="tag-chip grey">Subscribed feed</span> : null}
                  {selectedEvent.read_only ? <span className="tag-chip amber">Read-only</span> : null}
                </div>

                <dl className="m-0 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-3 text-sm">
                  {selectedEvent.location ? (
                    <>
                      <dt className="text-[color:var(--text-3)]">Where</dt>
                      <dd className="m-0 break-words text-[color:var(--text)]">
                        {/^https?:\/\//.test(selectedEvent.location) ? (
                          <a href={selectedEvent.location} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">{selectedEvent.location}</a>
                        ) : selectedEvent.location}
                      </dd>
                    </>
                  ) : null}
                  {selectedEvent.contact_id ? (
                    <>
                      <dt className="text-[color:var(--text-3)]">Contact</dt>
                      <dd className="m-0">
                        <Link href={`/crm/contacts/${selectedEvent.contact_id}`} className="hover:underline">
                          {getContactById(contacts, selectedEvent.contact_id)?.name ?? 'Unknown contact'}
                        </Link>
                      </dd>
                    </>
                  ) : null}
                  {selectedEvent.project_id ? (
                    <>
                      <dt className="text-[color:var(--text-3)]">Project</dt>
                      <dd className="m-0">{projects.find((project) => project.id === selectedEvent.project_id)?.name ?? 'Unknown project'}</dd>
                    </>
                  ) : null}
                  <dt className="text-[color:var(--text-3)]">Notes</dt>
                  <dd className="m-0 whitespace-pre-wrap text-[color:var(--text-2)]">
                    {selectedEvent.description || 'None'}
                  </dd>
                </dl>

                <div className="border-t border-[var(--border)] pt-4">
                  <LogToCrmForm
                    event={{
                      id: selectedEvent.id,
                      title: selectedEvent.title,
                      start_at: selectedEvent.start_at,
                      contact_id: selectedEvent.contact_id,
                    }}
                    accounts={accounts}
                    contacts={contacts.map((c) => ({ id: c.id, name: c.name, sub: c.email ?? c.company ?? null }))}
                    engagements={engagements}
                  />
                </div>
              </div>
            ) : null}
            </div>

            {selectedEvent && (selectedEvent.html_link || !selectedEvent.read_only) ? (
              <footer className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] px-5 py-3">
                {!selectedEvent.read_only ? (
                  <button type="button" onClick={() => openEditForm(selectedEvent)} className="btn btn-secondary btn-sm">
                    Edit
                  </button>
                ) : null}
                {selectedEvent.html_link ? (
                  <a href={selectedEvent.html_link} target="_blank" rel="noopener noreferrer" className="btn btn-text btn-sm">
                    Open in Google
                  </a>
                ) : null}
                {!selectedEvent.read_only ? (
                  <button type="button" onClick={() => handleDeleteEvent(selectedEvent)} className="btn btn-danger btn-sm ml-auto">
                    Delete
                  </button>
                ) : null}
              </footer>
            ) : null}
          </div>
        </div>
      ) : null}

      {formOpen ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--navy)]/45 p-4">
          <button
            type="button"
            className="absolute inset-0"
            aria-label="Close event form"
            onClick={closeForm}
          />
          <div role="dialog" aria-label={editingEventId ? 'Edit event' : 'New event'} className="relative flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-card border border-[color:var(--border)] bg-[var(--bg)] shadow-[var(--shadow-lg)]">
            <header className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-5 py-3.5">
              <h2 className="m-0 text-base font-semibold">{editingEventId ? 'Edit event' : 'New event'}</h2>
              <button
                type="button"
                onClick={closeForm}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-3)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
              </button>
            </header>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {formError ? (
                <div className="rounded-card border border-[color:var(--red)] bg-[var(--red-dim)] px-4 py-3 text-sm text-[color:var(--red-strong)]">
                  {formError}
                </div>
              ) : null}

              <label className="block">
                <span className="field-label block">
                  Title
                </span>
                <input
                  autoFocus
                  placeholder="What's it for?"
                  value={form.title}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      title: event.target.value,
                    }))
                  }
                  className="os-input w-full px-4 py-3 text-sm"
                />
              </label>

              <label className="flex items-center gap-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3">
                <input
                  type="checkbox"
                  checked={form.all_day}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      all_day: event.target.checked,
                    }))
                  }
                />
                <span className="text-sm text-[color:var(--text-2)]">All day</span>
              </label>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="field-label block">
                    Start date
                  </span>
                  <input
                    type="date"
                    value={form.start_date}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        start_date: event.target.value,
                      }))
                    }
                    className="os-input w-full px-4 py-3 text-sm"
                  />
                </label>
                {!form.all_day ? (
                  <label className="block">
                    <span className="field-label block">
                      Start time
                    </span>
                    <input
                      type="time"
                      value={form.start_time}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          start_time: event.target.value,
                        }))
                      }
                      className="os-input w-full px-4 py-3 text-sm"
                    />
                  </label>
                ) : null}
                <label className="block">
                  <span className="field-label block">
                    End date
                  </span>
                  <input
                    type="date"
                    value={form.end_date}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        end_date: event.target.value,
                      }))
                    }
                    className="os-input w-full px-4 py-3 text-sm"
                  />
                </label>
                {!form.all_day ? (
                  <label className="block">
                    <span className="field-label block">
                      End time
                    </span>
                    <input
                      type="time"
                      value={form.end_time}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          end_time: event.target.value,
                        }))
                      }
                      className="os-input w-full px-4 py-3 text-sm"
                    />
                  </label>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="field-label block">
                    Location
                  </span>
                  <input
                    value={form.location}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        location: event.target.value,
                      }))
                    }
                    className="os-input w-full px-4 py-3 text-sm"
                  />
                </label>

                <label className="block">
                  <span className="field-label block">
                    Workstream
                  </span>
                  <select
                    value={form.workstream_id}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        workstream_id: event.target.value,
                      }))
                    }
                    className="os-select w-full px-4 py-3 text-sm"
                  >
                    <option value="">No workstream</option>
                    {workstreams.map((workstream) => (
                      <option key={workstream.id} value={workstream.id}>
                        {workstream.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {!editingEventId ? (
                <div className="space-y-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] p-4">
                  <label className="flex items-center gap-3 text-sm font-medium text-[color:var(--text)]">
                    <input
                      type="checkbox"
                      checked={form.add_meet}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, add_meet: event.target.checked }))
                      }
                    />
                    <span>🎥 Add Google Meet link</span>
                  </label>
                  <label className="flex items-center gap-3 text-sm font-medium text-[color:var(--text)]">
                    <input
                      type="checkbox"
                      checked={form.add_call}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, add_call: event.target.checked }))
                      }
                    />
                    <span>📹 Video call in Trailhead (link goes in the invite)</span>
                  </label>
                  <div>
                    <AttendeePicker
                      value={form.attendees}
                      onChange={(next) => setForm((current) => ({ ...current, attendees: next }))}
                      contacts={contacts}
                    />
                    <p className="mt-2 text-xs text-[color:var(--text-3)]">
                      Adding attendees will send them a Google Calendar invite.
                    </p>
                  </div>
                </div>
              ) : null}

              <label className="block">
                <span className="field-label block">
                  Project
                </span>
                <select
                  value={form.project_id}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      project_id: event.target.value,
                    }))
                  }
                  className="os-select w-full px-4 py-3 text-sm"
                >
                  <option value="">No project</option>
                  {filteredProjects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
              </label>

              <EntityCombobox
                label="Contact"
                entity="contact"
                value={form.contact_id}
                selectedLabel={getContactById(contacts, form.contact_id)?.name}
                allowCreate={false}
                clearable
                placeholder="Search contacts"
                onChange={(opt) => {
                  const picked = getContactById(contacts, opt.id)
                  setForm((current) => {
                    const next = { ...current, contact_id: opt.id }
                    // New event: invite the contact too (shown in Attendees, removable).
                    const email = picked?.email?.toLowerCase()
                    if (!editingEventId && googleConnected && email && !attendeeList(current.attendees).includes(email)) {
                      next.attendees = [...attendeeList(current.attendees), email].join(', ')
                    }
                    return next
                  })
                }}
              />

              <div className="space-y-2">
                <span className="field-label block">
                  Colour
                </span>
                <div className="flex flex-wrap gap-3">
                  {EVENT_COLOURS.map((colour) => (
                    <button
                      key={colour.value}
                      type="button"
                      onClick={() =>
                        setForm((current) => ({
                          ...current,
                          colour: colour.value,
                        }))
                      }
                      className={`rounded-pill border px-3 py-2 text-sm transition ${
                        form.colour === colour.value
                          ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
                          : 'border-[color:var(--border)] text-[color:var(--text-2)] hover:border-[color:var(--accent)]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-pill"
                          style={{ backgroundColor: colour.value }}
                        />
                        {colour.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="field-label block">
                  Description
                </span>
                <textarea
                  value={form.description}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                  rows={5}
                  className="os-textarea w-full px-4 py-3 text-sm"
                />
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] px-5 py-3">
              <button
                type="button"
                onClick={closeForm}
                className="btn btn-secondary btn-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={formSaving}
                onClick={handleSaveEvent}
                className="btn btn-primary btn-sm"
              >
                {formSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {meetToast ? (
        <div className="fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-card border border-[color:var(--border)] bg-[var(--surface-2)] px-4 py-3 shadow-[var(--shadow-lg)]">
          <span className="text-sm text-[color:var(--text)]">🎥 Event created with a Meet link</span>
          <a
            href={meetToast}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary btn-sm"
          >
            Open Meet
          </a>
          <button type="button" onClick={() => setMeetToast(null)} className="text-[color:var(--text-3)] hover:text-[color:var(--text)]">✕</button>
        </div>
      ) : null}

      <ConfirmDialog
        open={deleteEventTarget !== null}
        onOpenChange={(open) => { if (!open) setDeleteEventTarget(null) }}
        title={`Delete "${deleteEventTarget?.title ?? 'event'}"?`}
        description="This event will be permanently removed from the calendar."
        confirmLabel="Delete event"
        onConfirm={() => void confirmDeleteEvent()}
        loading={deleteEventLoading}
        variant="destructive"
      />
    </>
  )
}
