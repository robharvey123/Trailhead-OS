import { redirect } from 'next/navigation'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getCurrentProfile } from '@/lib/auth/roles'
import { loadPlannerSettings } from '@/lib/planner/service'
import { createClient } from '@/lib/supabase/server'
import { savePlannerSettings } from './actions'

export const metadata = { title: 'Day planner' }
export const dynamic = 'force-dynamic'

const DAYS: { value: number; label: string }[] = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
]

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1">
      <span className="os-label">{label}</span>
      {children}
      {hint ? <span className="text-xs text-[var(--text-3)]">{hint}</span> : null}
    </label>
  )
}

function DayPicker({ name, selected, label }: { name: string; selected: number[]; label: string }) {
  return (
    <fieldset className="m-0 grid gap-1 border-0 p-0">
      <legend className="os-label mb-1">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {DAYS.map((d) => (
          <label key={d.value} className="inline-flex cursor-pointer items-center gap-1.5 rounded-pill border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--text-2)] has-[:checked]:border-[var(--accent-strong)] has-[:checked]:bg-[var(--accent-dim)] has-[:checked]:text-[var(--accent-strong)]">
            <input type="checkbox" name={name} value={d.value} defaultChecked={selected.includes(d.value)} className="sr-only" />
            {d.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export default async function PlannerSettingsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile) redirect('/login')
  const s = await loadPlannerSettings(supabase, profile.id)

  const grid = 'grid grid-cols-2 gap-4 sm:grid-cols-4'
  const num = 'os-input w-full min-w-0'

  return (
    <div className="space-y-5">
      <SectionHeading slug="planner" />
      <SettingsCard
        title="How My day plans"
        description="Meetings go in first, then the sales block, client time on retainer pace and tasks by urgency. These settings shape each step."
      >
        <SettingsForm save={savePlannerSettings}>
          <div className="grid gap-6">
            <div className={grid}>
              <Field label="Day starts"><input type="time" name="dayStart" step={300} defaultValue={s.dayStart} className={num} required /></Field>
              <Field label="Day ends"><input type="time" name="dayEnd" step={300} defaultValue={s.dayEnd} className={num} required /></Field>
              <Field label="Lunch at"><input type="time" name="lunchStart" step={300} defaultValue={s.lunchStart} className={num} /></Field>
              <Field label="Lunch length" hint="Minutes, 0 for none"><input type="number" name="lunchMinutes" min={0} max={120} step={5} defaultValue={s.lunchMinutes} className={num} /></Field>
            </div>
            <DayPicker name="workDays" selected={s.workDays} label="Work days (retainer hours spread over these)" />

            <div className="grid gap-4 border-t border-[var(--border)] pt-5">
              <p className="m-0 text-sm text-[var(--text-2)]">
                <b className="text-[var(--text)]">Sales block.</b> Protected time for Engineer OS and MVP Cricket: follow-ups due, callbacks, the call queue and new leads. Tasks never take it; only a meeting can push it later.
              </p>
              <div className={grid}>
                <Field label="Starts"><input type="time" name="salesStart" step={300} defaultValue={s.salesStart} className={num} /></Field>
                <Field label="Length" hint="Minutes, 0 to turn off"><input type="number" name="salesMinutes" min={0} max={480} step={15} defaultValue={s.salesMinutes} className={num} /></Field>
              </div>
              <DayPicker name="salesDays" selected={s.salesDays} label="Sales days" />
            </div>

            <div className="grid gap-4 border-t border-[var(--border)] pt-5">
              <p className="m-0 text-sm text-[var(--text-2)]"><b className="text-[var(--text)]">Around meetings and tasks.</b></p>
              <div className={grid}>
                <Field label="Gap after meetings" hint="Minutes"><input type="number" name="bufferMinutes" min={0} max={60} step={5} defaultValue={s.bufferMinutes} className={num} /></Field>
                <Field label="Prep before client calls" hint="Minutes, 0 for none"><input type="number" name="prepMinutes" min={0} max={60} step={5} defaultValue={s.prepMinutes} className={num} /></Field>
                <Field label="Admin block for tasks under" hint="Minutes"><input type="number" name="adminThreshold" min={0} max={60} step={5} defaultValue={s.adminThreshold} className={num} /></Field>
                <Field label="Longest client block" hint="Minutes"><input type="number" name="clientBlockMax" min={30} max={480} step={15} defaultValue={s.clientBlockMax} className={num} /></Field>
              </div>
            </div>

            <div className="grid gap-4 border-t border-[var(--border)] pt-5">
              <p className="m-0 text-sm text-[var(--text-2)]">
                <b className="text-[var(--text)]">Task length when none is set.</b> Set one on the task page, or type <code>~45m</code> or <code>~2h</code> in quick add.
              </p>
              <div className={grid}>
                <Field label="Urgent"><input type="number" name="default_urgent" min={5} max={480} step={5} defaultValue={s.defaultMinutes.urgent} className={num} /></Field>
                <Field label="High"><input type="number" name="default_high" min={5} max={480} step={5} defaultValue={s.defaultMinutes.high} className={num} /></Field>
                <Field label="Normal"><input type="number" name="default_normal" min={5} max={480} step={5} defaultValue={s.defaultMinutes.normal} className={num} /></Field>
                <Field label="Low"><input type="number" name="default_low" min={5} max={480} step={5} defaultValue={s.defaultMinutes.low} className={num} /></Field>
              </div>
            </div>
          </div>
        </SettingsForm>
      </SettingsCard>
    </div>
  )
}
