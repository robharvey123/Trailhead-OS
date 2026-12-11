import SettingsCard, { Field } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { saveProjectSection } from '@/app/(os)/projects/records/[id]/actions'
import Link from 'next/link'
import type { ProjectDetail } from '@/lib/types'
import type { ProjectEngagementInfo } from '@/components/os/projects/ProjectDetailClient'

/**
 * The project's Details tab: Settings-style cards, each saving its own fields.
 * Delivery fields only. Rates, hours and invoicing live on the engagement, and
 * a linked project takes its client from the engagement too.
 */
export default function ProjectDetailsPanel({
  project: p,
  engagement = null,
  clientFromEngagement = false,
  accounts = [],
}: {
  project: ProjectDetail
  engagement?: ProjectEngagementInfo | null
  clientFromEngagement?: boolean
  accounts?: Array<{ id: string; name: string }>
}) {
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

      <SettingsCard
        title="Client and engagement"
        description={
          engagement
            ? 'This project sits under an engagement. Its client, rates, hours and invoicing come from there.'
            : 'A standalone project: delivery only, nothing billed. Link an engagement on the Plan tab if the work is paid for.'
        }
      >
        {clientFromEngagement && engagement ? (
          <div className="space-y-1 text-sm">
            <p className="text-[color:var(--text)]">
              {engagement.end_client?.name} <span className="text-[color:var(--text-3)]">via</span>{' '}
              <Link href={`/engagements/${engagement.id}?tab=details`} className="text-[color:var(--accent-strong)] hover:underline">
                {engagement.code ?? engagement.name}
              </Link>
            </p>
            <p className="text-xs text-[color:var(--text-3)]">Change the client on the engagement&apos;s Details tab.</p>
          </div>
        ) : (
          <SettingsForm save={saveProjectSection.bind(null, p.id, 'client')}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="Client" hint={engagement ? 'The engagement has no end client, so the project keeps its own.' : 'Who the work is for. Leave blank for internal work.'}>
                <select name="account_id" defaultValue={p.account_id ?? ''} className="os-select w-full">
                  <option value="">None (internal)</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </SettingsForm>
        )}
      </SettingsCard>
    </div>
  )
}
