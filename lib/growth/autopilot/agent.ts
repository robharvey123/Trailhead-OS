/** Automatic SEO as an agent on /agents: what a run is called and when it is worth recording. Pure and unit tested. */

export const SEO_AGENT_SLUG = 'seo'

export interface PassCounts {
  merged: number
  live: number
  undone: number
  held: number
  started: number
  measured: number
  checked: number
  emailed: boolean
  errors: string[]
}

export interface PassEvent {
  kind: string
  detail: string | null
  /** The site it happened on, if any. */
  site: string | null
}

const LABEL: Record<string, string> = {
  merged: 'Going live',
  live: 'Live and checked',
  undone: 'Undone',
  undo_failed: 'Could not be undone',
  held: 'Waiting on you',
  not_showing: 'Not showing on the page',
  reworked: 'Second try queued',
  checked: 'Checked',
  measured: 'Results',
  result_improved: 'Helped',
  result_no_change: 'Made no difference',
  result_worse: 'Hurt',
  result_no_data: 'Too few searches to tell',
  weekly_email: 'Weekly email sent',
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export interface RunRecord {
  status: 'succeeded' | 'failed'
  summary: string
  items: number
  error: string | null
}

/**
 * What one pass did, in the words shown on the run page. Null when it did
 * nothing: a pass every 10 minutes would bury the ones that matter.
 */
export function describePass(out: PassCounts, events: PassEvent[], asked: boolean): RunRecord | null {
  const shown = events.filter((e) => LABEL[e.kind])
  const items = out.live + out.merged + out.undone + out.started + out.held + out.measured + out.checked
  if (!asked && items === 0 && shown.length === 0 && out.errors.length === 0) return null

  const head = [
    out.live ? `${out.live} live and checked` : null,
    out.merged ? `${out.merged} going live` : null,
    out.undone ? `${out.undone} undone` : null,
    out.started ? `${plural(out.started, 'fix', 'fixes')} sent to be built` : null,
    out.held ? `${out.held} waiting on you` : null,
    out.measured ? `${plural(out.measured, 'result', 'results')} measured` : null,
    out.checked ? `${plural(out.checked, 'check', 'checks')} done` : null,
    out.emailed ? 'weekly email sent' : null,
  ].filter(Boolean)
  const first = head.length ? head.join(', ') : out.errors.length ? 'Nothing finished' : 'Nothing was ready to do'
  const lines = shown.map((e) => `${LABEL[e.kind]}: ${e.site ? `${e.site}, ` : ''}${e.detail ?? ''}`.trim())
  return {
    status: out.errors.length ? 'failed' : 'succeeded',
    summary: [`${first[0].toUpperCase()}${first.slice(1)}.`, ...lines].join('\n'),
    items,
    error: out.errors.length ? out.errors.join('\n') : null,
  }
}

/** The same fault every 10 minutes is one entry a day, unless something else happened too. */
export function repeatKey(record: RunRecord, day: string): string | null {
  return record.status === 'failed' && record.items === 0 ? `fault:${day}:${record.error}`.slice(0, 200) : null
}

/** Why automatic SEO is standing still, or null when it may work. */
export function standingStill(s: { all_paused: boolean; agent_status: string; permission_level: string }): string | null {
  if (s.all_paused) return 'All agents are paused.'
  if (s.agent_status !== 'active') return `The SEO agent is ${s.agent_status}.`
  if (s.permission_level !== 'auto_low_risk') return 'The SEO agent is not set to Auto low risk.'
  return null
}
