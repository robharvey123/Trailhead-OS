import { PendingButton } from '@/components/growth/PendingButton'
import { GOAL_META, GOAL_METRICS, type GoalProgress, type GoalRow } from '@/lib/growth/goals'

const TONE: Record<GoalProgress['status'], string> = {
  ahead: 'text-[var(--emerald-strong)]',
  on_track: 'text-[var(--emerald-strong)]',
  behind: 'text-[var(--amber-strong)]',
  not_started: 'text-[color:var(--text-3)]',
  no_data: 'text-[color:var(--text-3)]',
}
const BAR: Record<GoalProgress['status'], string> = {
  ahead: 'bg-[var(--emerald-strong)]',
  on_track: 'bg-[var(--emerald-strong)]',
  behind: 'bg-[var(--amber)]',
  not_started: 'bg-[color:var(--text-3)]',
  no_data: 'bg-[color:var(--text-3)]',
}

/** The site's 6-month goals: progress from baseline to target, against a steady-pace marker, with an edit form. */
export default function SiteGoals({
  progress,
  goals,
  saveAction,
}: {
  progress: GoalProgress[]
  goals: GoalRow[]
  saveAction: (formData: FormData) => Promise<void>
}) {
  const byMetric = new Map(goals.map((g) => [g.metric, g]))
  const today = new Date().toISOString().slice(0, 10)
  const sixMonths = new Date()
  sixMonths.setUTCMonth(sixMonths.getUTCMonth() + 6)
  return (
    <section id="goals" className="os-card scroll-mt-20 p-5">
      <div>
        <h2 className="text-lg font-semibold text-[color:var(--text)]">6-month goals</h2>
        <p className="text-xs text-[color:var(--text-3)]">
          Worked out live from Google every day. The dark tick is where each number should be by now on a steady line. Also shown on the client report.
        </p>
      </div>

      {progress.length === 0 ? (
        <p className="mt-3 text-sm text-[color:var(--text-3)]">No goals set for this site yet. Add them below.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {progress.map((g) => {
            const expectedPct =
              g.target === g.baseline ? 100 : Math.min(Math.max(((g.expectedNow - g.baseline) / (g.target - g.baseline)) * 100, 0), 100)
            const note = byMetric.get(g.metric)?.note
            return (
              <li key={g.metric}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-medium text-[color:var(--text)]">{g.label}</span>
                  <span className="text-sm tabular-nums text-[color:var(--text-2)]">
                    <span className="text-lg font-semibold text-[color:var(--text)]">{g.current === null ? '—' : g.current.toLocaleString('en-GB')}</span>{' '}
                    of {g.target.toLocaleString('en-GB')} by {g.targetLabel}
                  </span>
                </div>
                <div className="relative mt-1.5 h-2.5 rounded-full bg-[var(--surface-2)]">
                  <div className={`h-2.5 rounded-full ${BAR[g.status]}`} style={{ width: `${Math.max(g.pctToTarget, 2)}%` }} />
                  {g.status !== 'not_started' && g.status !== 'no_data' ? (
                    <div className="absolute -top-1 h-4 w-0.5 bg-[color:var(--text)]" style={{ left: `${expectedPct}%` }} title="Where it should be by now" />
                  ) : null}
                </div>
                <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs">
                  <span className={TONE[g.status]}>{g.statusText}</span>
                  <span className="text-[color:var(--text-3)]">
                    Started at {g.baseline.toLocaleString('en-GB')} on {g.startLabel} · {g.pctTime}% of the time used
                  </span>
                </div>
                {note ? <p className="mt-0.5 text-xs text-[color:var(--text-3)]">Why this target: {note}</p> : null}
              </li>
            )
          })}
        </ul>
      )}

      <details className="mt-4 border-t border-[color:var(--border)] pt-4">
        <summary className="cursor-pointer text-sm font-semibold text-[color:var(--text)]">Set or change goals</summary>
        <form action={saveAction} className="mt-3 grid gap-4">
          {GOAL_METRICS.map((metric) => {
            const g = byMetric.get(metric)
            return (
              <fieldset key={metric} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <legend className="col-span-full mb-1 text-xs font-semibold text-[color:var(--text-2)]">
                  {GOAL_META[metric].label} <span className="font-normal text-[color:var(--text-3)]">· {GOAL_META[metric].explain}</span>
                </legend>
                <label className="text-xs text-[color:var(--text-2)]">
                  Starting point
                  <input name={`${metric}.baseline`} type="number" min={0} step="any" defaultValue={g?.baseline ?? ''} className="os-input mt-1 w-full" />
                </label>
                <label className="text-xs text-[color:var(--text-2)]">
                  Target (blank removes it)
                  <input name={`${metric}.target`} type="number" min={0} step="any" defaultValue={g?.target ?? ''} className="os-input mt-1 w-full" />
                </label>
                <label className="text-xs text-[color:var(--text-2)]">
                  From
                  <input name={`${metric}.start`} type="date" defaultValue={g?.start_date ?? today} className="os-input mt-1 w-full" />
                </label>
                <label className="text-xs text-[color:var(--text-2)]">
                  By
                  <input
                    name={`${metric}.end`}
                    type="date"
                    defaultValue={g?.target_date ?? sixMonths.toISOString().slice(0, 10)}
                    className="os-input mt-1 w-full"
                  />
                </label>
              </fieldset>
            )
          })}
          <div>
            <PendingButton pendingLabel="Saving…" variant="primary">Save goals</PendingButton>
          </div>
        </form>
      </details>
    </section>
  )
}
