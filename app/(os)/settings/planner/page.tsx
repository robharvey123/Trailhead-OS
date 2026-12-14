import Link from 'next/link'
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

function Toggle({ name, checked, label, hint }: { name: string; checked: boolean; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent-strong)]" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[var(--text)]">{label}</span>
        <span className="block text-xs text-[var(--text-3)]">{hint}</span>
      </span>
    </label>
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
        description="Meetings and follow-ups go in first, then the sales block, then the rest of the day in work blocks per project or engagement. These settings shape each step."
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
              <p className="m-0 text-sm text-[var(--text-2)]">
                <b className="text-[var(--text)]">On its own.</b> Notices come as a push (turn them on or off under <Link href="/settings/notifications" className="text-[var(--accent-strong)]">Notifications</Link>, where you can also have the morning plan emailed).
              </p>
              <div className="grid gap-3">
                <Toggle name="autoPlan" checked={s.autoPlan} label="Plan my day every work day morning" hint="Builds the plan and sends a summary. A plan you made the night before is kept unless the calendar moved." />
                <div className="max-w-[200px]">
                  <Field label="Morning plan at"><input type="time" name="morningAt" step={900} defaultValue={s.morningAt} className={num} /></Field>
                </div>
                <Toggle name="autoReplan" checked={s.autoReplan} label="Replan when a meeting is added, moved or cancelled" hint="Only the rest of today. Pinned, ticked and started blocks stay put." />
                <Toggle name="googleWriteBack" checked={s.googleWriteBack} label="Show my plan in Google Calendar" hint="Planned blocks go in as free, private events in their own colours, so they never block anyone booking you. Your meetings are never changed." />
                <Toggle name="wrapUp" checked={s.wrapUp} label="Wrap up at the end of the day" hint="What got done, what carries to tomorrow, and client time to log. Sent when the day ends." />
              </div>
            </div>

            <div className="grid gap-4 border-t border-[var(--border)] pt-5">
              <p className="m-0 text-sm text-[var(--text-2)]"><b className="text-[var(--text)]">Around meetings, and work blocks.</b> The rest of the day goes in blocks per project or engagement. Each block opens that project&apos;s task board; you pick the work there.</p>
              <div className={grid}>
                <Field label="Gap after meetings" hint="Minutes"><input type="number" name="bufferMinutes" min={0} max={60} step={5} defaultValue={s.bufferMinutes} className={num} /></Field>
                <Field label="Prep before client calls" hint="Minutes, 0 for none"><input type="number" name="prepMinutes" min={0} max={60} step={5} defaultValue={s.prepMinutes} className={num} /></Field>
                <Field label="Admin and inbox block" hint="Minutes, 0 for none"><input type="number" name="adminMinutes" min={0} max={120} step={15} defaultValue={s.adminMinutes} className={num} /></Field>
                <Field label="Longest work block" hint="Minutes"><input type="number" name="clientBlockMax" min={30} max={480} step={15} defaultValue={s.clientBlockMax} className={num} /></Field>
              </div>
            </div>

            <div className="grid gap-4 border-t border-[var(--border)] pt-5">
              <p className="m-0 text-sm text-[var(--text-2)]">
                <b className="text-[var(--text)]">Sizing work blocks.</b> A project gets roughly the time its work due this week adds up to. A task with no length set counts as this much. Set one on the task page, or type <code>~45m</code> in quick add.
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
