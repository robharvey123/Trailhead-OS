import SettingsCard, { Field } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { saveProjectSection } from '@/app/(os)/projects/records/[id]/actions'
import type { ProjectDetail } from '@/lib/types'

/** The project's Details tab: Settings-style cards, each saving its own fields. */
export default function ProjectDetailsPanel({ project: p }: { project: ProjectDetail }) {
  return (
    <div className="space-y-5">
      <SettingsCard title="Project" description="The name and summary show on the projects list and the engagement page.">
        <SettingsForm save={saveProjectSection.bind(null, p.id, 'basics')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Name">
              <input name="name" defaultValue={p.title || p.name} className="os-input w-full" required />
            </Field>
            <Field label="Owner">
              <input name="owner" defaultValue={p.owner ?? ''} className="os-input w-full" placeholder="Who's leading it" />
            </Field>
            <Field label="Summary" wide hint="One or two lines.">
              <textarea name="description" defaultValue={p.description ?? ''} rows={2} className="os-textarea w-full" />
            </Field>
            <Field label="Brief" wide hint="Scope, goals and anything the client asked for.">
              <textarea name="brief" defaultValue={p.brief ?? ''} rows={6} className="os-textarea w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Dates" description="The plan chart on the overview runs between these dates and the phases inside them.">
        <SettingsForm save={saveProjectSection.bind(null, p.id, 'dates')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Start">
              <input name="start_date" type="date" defaultValue={p.start_date ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Target end">
              <input name="end_date" type="date" defaultValue={p.end_date ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Forecast end" hint="Where it's actually heading.">
              <input name="estimated_end_date" type="date" defaultValue={p.estimated_end_date ?? ''} className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Billing" description="Used when time on this project isn't covered by an engagement's retainer.">
        <SettingsForm save={saveProjectSection.bind(null, p.id, 'billing')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Hourly rate (£)">
              <input name="hourly_rate" type="number" step="0.01" min="0" defaultValue={p.hourly_rate != null ? String(p.hourly_rate) : ''} className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>
    </div>
  )
}
