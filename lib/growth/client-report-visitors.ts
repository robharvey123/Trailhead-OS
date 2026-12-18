import {
  eventLines,
  linesFor,
  totalsFor,
  type Ga4BreakdownRow,
  type Ga4DailyRow,
  type Ga4SummaryRow,
} from '@/lib/growth/ga4-insights'

/**
 * The Google Analytics half of the client report: what people did once they
 * reached the site, in words a non-marketer reads at a glance. Pure, so the
 * numbers can be unit tested and match the Growth pages (ga4-insights.ts).
 */

export interface VisitorTile {
  label: string
  value: string
  /** One short sentence under the number. */
  note: string
  good: boolean | null
}

export interface VisitorBar {
  label: string
  /** Plain explanation shown under the label, may be empty. */
  hint: string
  value: number
  /** Share of the total, 0..100, rounded. */
  share: number
}

export interface VisitorReport {
  periodLabel: string
  /** Calls, emails and forms in the window, for the goals. */
  contacts: number
  /** False when the previous 28 days have no tracking, so changes aren't shown. */
  hasComparison: boolean
  summary: string[]
  tiles: VisitorTile[]
  /** New vs returning people, for the split bar. */
  split: { newPeople: number; returning: number }
  daily: Array<{ date: string; visits: number }>
  sources: VisitorBar[]
  actions: Array<VisitorBar & { isKey: boolean; prior: number }>
  landingPages: VisitorBar[]
}

export interface VisitorInput {
  summary: Ga4SummaryRow[]
  breakdown: Ga4BreakdownRow[]
  daily: Ga4DailyRow[]
}

const fmt = (v: number) => Math.round(v).toLocaleString('en-GB')

function dateLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** "about 4 minutes", "under a minute", "about 45 seconds". */
export function durationWords(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '-'
  if (seconds < 60) return `${Math.round(seconds / 5) * 5 || 5} seconds`
  const mins = Math.round(seconds / 60)
  return `${mins} minute${mins === 1 ? '' : 's'}`
}

/** GA4's default channel names, said the way a client would say them. */
const CHANNELS: Record<string, { label: string; hint: string }> = {
  'Organic Search': { label: 'Found you on Google', hint: 'Clicked the site in normal search results (Google, Bing and others)' },
  Direct: { label: 'Came straight to the site', hint: 'Typed the address, used a bookmark or tapped a link in a message' },
  'Paid Search': { label: 'Search adverts', hint: 'Clicked one of your paid adverts in Google' },
  'Paid Social': { label: 'Social media adverts', hint: 'Clicked one of your paid social adverts' },
  'Organic Social': { label: 'Social media', hint: 'Clicked a link on Facebook, Instagram, LinkedIn and similar' },
  Referral: { label: 'Links on other websites', hint: 'Clicked a link to you on another website or directory' },
  Email: { label: 'Email', hint: 'Clicked a link in an email' },
  'Organic Maps': { label: 'Google Maps', hint: 'Found you on a map listing' },
  'Organic Video': { label: 'Video sites', hint: 'Came from YouTube or another video site' },
  'Organic Shopping': { label: 'Shopping sites', hint: 'Came from a shopping listing' },
  Display: { label: 'Banner adverts', hint: 'Clicked a display advert' },
  'Cross-network': { label: 'Google adverts (mixed)', hint: 'Came from a Google ads campaign across several places' },
  Affiliates: { label: 'Partner websites', hint: 'Came from a partner or affiliate link' },
  Unassigned: { label: 'Not known', hint: 'Google could not tell where these visits came from' },
}

export function channelWords(key: string): { label: string; hint: string } {
  return CHANNELS[key] ?? { label: key, hint: '' }
}

/** Common event names, said plainly. Anything else is turned from snake_case into a sentence. */
const EVENTS: Record<string, string> = {
  generate_lead: 'Sent an enquiry',
  form_submit: 'Sent a form',
  contact_form_submit: 'Sent the contact form',
  click_to_call: 'Tapped to call you',
  phone_click: 'Tapped to call you',
  click_email: 'Tapped to email you',
  email_click: 'Tapped to email you',
  click_whatsapp: 'Tapped to WhatsApp you',
  whatsapp_click: 'Tapped to WhatsApp you',
  cta_click: 'Pressed a "get in touch" button',
  gallery_open: 'Opened the photo gallery',
  quote_request: 'Asked for a quote',
  book_appointment: 'Booked an appointment',
  sign_up: 'Signed up',
  purchase: 'Bought something',
  form_start: 'Started filling in a form',
  file_download: 'Downloaded a file',
  start_code_sent: 'Asked for a sign-in code',
}

/** Events that mean someone got in touch, whether or not the property marks them as key events. */
const CONTACT_EVENTS = new Set([
  'generate_lead',
  'form_submit',
  'contact_form_submit',
  'click_to_call',
  'phone_click',
  'click_email',
  'email_click',
  'click_whatsapp',
  'whatsapp_click',
  'quote_request',
  'book_appointment',
])

export function eventWords(name: string): string {
  if (EVENTS[name]) return EVENTS[name]
  const words = name.replace(/[_-]+/g, ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name
}

/** "/" -> "Home page", "/areas/basildon" -> "Areas: Basildon". */
export function pageWords(path: string): string {
  const clean = path.split('?')[0].replace(/\/+$/, '')
  if (clean === '') return 'Home page'
  const parts = clean
    .split('/')
    .filter(Boolean)
    .map((p) => decodeURIComponent(p).replace(/[-_]+/g, ' '))
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
  return parts.join(': ')
}

/** Pages a client shouldn't see in their own report: logins, admin, API and GA4's "(not set)". */
function isPrivatePage(path: string): boolean {
  return path === '(not set)' || path === '' || /^\/(admin|api|wp-admin|wp-login|login|account|dashboard)(\/|$)/i.test(path)
}

function share(v: number, total: number): number {
  return total > 0 ? Math.round((v / total) * 100) : 0
}

function changeNote(cur: number, pri: number, hasComparison: boolean): { note: string; good: boolean | null } {
  if (!hasComparison) return { note: 'Tracking started recently, so no comparison yet', good: null }
  if (pri === 0 && cur === 0) return { note: 'None in either period', good: null }
  if (pri === 0) return { note: 'New this period', good: true }
  const p = Math.round(((cur - pri) / pri) * 100)
  if (p === 0) return { note: 'Level with the previous 28 days', good: null }
  return { note: `${p > 0 ? 'Up' : 'Down'} ${Math.abs(p)}% on the previous 28 days`, good: p > 0 }
}

/**
 * Builds the visitor section, or null when the site has no Google Analytics
 * data at all (not linked yet, or no visits in either window), so the PDF
 * simply leaves the page out.
 */
export function buildVisitorReport(input: VisitorInput): VisitorReport | null {
  const cur = totalsFor(input.summary, 'current')
  const pri = totalsFor(input.summary, 'prior')
  if (cur.sessions === 0 && pri.sessions === 0) return null

  const hasComparison = pri.sessions > 0
  const allEvents = eventLines(input.breakdown, 50)
  const isContact = (e: { name: string; isKey: boolean }) => e.isKey || CONTACT_EVENTS.has(e.name)
  const contactEvents = allEvents.filter(isContact)
  const actionLines = allEvents
    .filter((e) => e.count > 0)
    .sort((a, b) => Number(isContact(b)) - Number(isContact(a)) || b.count - a.count)
    .slice(0, 8)
  // The headline "got in touch" number: calls, emails and forms. Counted from the
  // events themselves when we have them, otherwise from GA4's key events total.
  const keyActions = contactEvents.length ? contactEvents.reduce((sum, e) => sum + e.count, 0) : Math.round(cur.keyEvents)
  const priorKeyActions = contactEvents.length ? contactEvents.reduce((sum, e) => sum + e.priorCount, 0) : Math.round(pri.keyEvents)

  const people = changeNote(cur.users, pri.users, hasComparison)
  const visits = changeNote(cur.sessions, pri.sessions, hasComparison)
  const enquiries = changeNote(keyActions, priorKeyActions, hasComparison)
  const engagedPct = cur.engagementRate === null ? null : Math.round(cur.engagementRate * 100)
  const priorEngagedPct = pri.engagementRate === null ? null : Math.round(pri.engagementRate * 100)

  const tiles: VisitorTile[] = [
    { label: 'People who visited', value: fmt(cur.users), note: people.note, good: people.good },
    { label: 'Visits to the site', value: fmt(cur.sessions), note: visits.note, good: visits.good },
    {
      label: 'Visits that stayed and looked',
      value: engagedPct === null ? '-' : `${engagedPct}%`,
      note:
        engagedPct === null
          ? 'Not enough data yet'
          : hasComparison && priorEngagedPct !== null && priorEngagedPct !== engagedPct
            ? `${engagedPct > priorEngagedPct ? 'Up' : 'Down'} from ${priorEngagedPct}%`
            : engagedPct >= 60
              ? 'A healthy level for a local business site'
              : 'Room to make pages more inviting',
      good:
        engagedPct === null
          ? null
          : hasComparison && priorEngagedPct !== null && priorEngagedPct !== engagedPct
            ? engagedPct > priorEngagedPct
            : engagedPct >= 60
              ? true
              : null,
    },
    {
      label: 'Times people got in touch',
      value: fmt(keyActions),
      note: keyActions === 0 && !hasComparison ? 'None recorded yet' : enquiries.note,
      good: enquiries.good,
    },
  ]

  const channels = linesFor(input.breakdown, 'channel', 8).filter((c) => c.sessions > 0)
  const channelTotal = channels.reduce((sum, c) => sum + c.sessions, 0)
  const sources: VisitorBar[] = channels.map((c) => {
    const w = channelWords(c.key)
    return { label: w.label, hint: w.hint, value: c.sessions, share: share(c.sessions, channelTotal) }
  })

  const actionMax = Math.max(...actionLines.map((a) => a.count), 1)
  const actions = actionLines.map((a) => ({
    label: eventWords(a.name),
    hint: isContact(a) ? 'Getting in touch' : 'Showing interest',
    value: a.count,
    share: share(a.count, actionMax),
    isKey: isContact(a),
    prior: a.priorCount,
  }))

  const landing = linesFor(input.breakdown, 'landing_page', 20).filter((l) => l.sessions > 0 && !isPrivatePage(l.key))
  const landingTotal = landing.reduce((sum, l) => sum + l.sessions, 0)
  const landingPages: VisitorBar[] = landing.slice(0, 6).map((l) => ({
    label: pageWords(l.key),
    hint: l.key,
    value: l.sessions,
    share: share(l.sessions, landingTotal),
  }))

  const to = cur.to
  const inWindow = input.daily
    .filter((d) => (!cur.from || d.date >= cur.from) && (!to || d.date <= to))
    .sort((a, b) => a.date.localeCompare(b.date))
  // Start the chart on the first tracked day when tracking began inside the window,
  // and fill quiet days with zero so each bar is one calendar day.
  const from = !hasComparison && inWindow[0] ? inWindow[0].date : cur.from
  const byDate = new Map(inWindow.map((d) => [d.date, d.sessions]))
  const daily: Array<{ date: string; visits: number }> = []
  if (from && to) {
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      const iso = d.toISOString().slice(0, 10)
      daily.push({ date: iso, visits: byDate.get(iso) ?? 0 })
    }
  }

  const newPeople = Math.min(cur.newUsers, cur.users)
  const summary: string[] = []
  summary.push(
    `${fmt(cur.users)} ${cur.users === 1 ? 'person' : 'people'} visited the site ${fmt(cur.sessions)} ${cur.sessions === 1 ? 'time' : 'times'} ${!hasComparison && from !== cur.from ? 'since tracking started' : 'in the last 28 days'}${
      cur.users > 0 ? `, and ${share(newPeople, cur.users)}% of them were new to the site` : ''
    }.`
  )
  if (sources[0]) {
    summary.push(`The biggest source of visits was "${sources[0].label.toLowerCase()}" (${sources[0].share}% of visits).`)
  }
  if (cur.avgSessionSeconds && cur.avgSessionSeconds > 0) {
    summary.push(`A typical visit lasted about ${durationWords(cur.avgSessionSeconds)}.`)
  }
  if (keyActions > 0) {
    const top = actions.filter((a) => a.isKey).slice(0, 3).map((a) => a.label.toLowerCase())
    summary.push(
      `Visitors got in touch ${fmt(keyActions)} ${keyActions === 1 ? 'time' : 'times'}${top.length ? ` (${top.join(', ')})` : ''}.`
    )
  } else if (actions.length > 0) {
    summary.push(`No calls or enquiries were recorded this period. The most common thing visitors did was: ${actions[0].label.toLowerCase()}.`)
  }
  if (!hasComparison) {
    summary.push('Visitor tracking started recently, so next month is the first chance to compare.')
  } else {
    const p = pri.sessions > 0 ? Math.round(((cur.sessions - pri.sessions) / pri.sessions) * 100) : null
    if (p !== null && p !== 0) summary.push(`Visits are ${p > 0 ? 'up' : 'down'} ${Math.abs(p)}% on the 28 days before.`)
  }

  return {
    periodLabel:
      from && to
        ? `${dateLabel(from)} to ${dateLabel(to)}${!hasComparison && from !== cur.from ? ' (tracking started ' + dateLabel(from) + ')' : ''}`
        : 'last 28 days',
    hasComparison,
    contacts: keyActions,
    summary,
    tiles,
    split: { newPeople, returning: Math.max(cur.users - newPeople, 0) },
    daily,
    sources,
    actions,
    landingPages,
  }
}
