import SettingsCard, { Field } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { saveEngagementSection } from '@/app/(os)/engagements/[id]/actions'
import { ENGAGEMENT_TYPE_LABELS, type EngagementType, type EngagementWithRelations } from '@/lib/types'

const num = (v: number | null | undefined) => (v == null ? '' : String(v))

function Check({ name, label, hint, defaultChecked }: { name: string; label: string; hint?: string; defaultChecked: boolean }) {
  return (
    <label className="flex items-start gap-3 rounded-control border border-[color:var(--border)] px-3 py-2.5 text-sm">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-0.5 h-4 w-4 accent-[var(--accent-strong)]" />
      <span>
        <span className="block font-medium text-[color:var(--text)]">{label}</span>
        {hint ? <span className="block text-xs text-[color:var(--text-3)]">{hint}</span> : null}
      </span>
    </label>
  )
}

/**
 * The engagement's Details tab. Server-rendered so each card can bind its own
 * save action; the cards behave like Settings (Save off until something
 * changes, Discard, status in the footer).
 */
export default function EngagementDetailsPanel({
  engagement: e,
  accounts,
}: {
  engagement: EngagementWithRelations
  accounts: Array<{ id: string; name: string }>
}) {
  const at = e.approval_thresholds ?? {}
  const internal = e.engagement_type.startsWith('internal')
  return (
    <div className="space-y-5">
      <SettingsCard title="Engagement" description="What it is and who it's for. The code shows on time entries and reports.">
        <SettingsForm save={saveEngagementSection.bind(null, e.id, 'basics')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Name" wide>
              <input name="name" defaultValue={e.name} className="os-input w-full" required />
            </Field>
            <Field label="Code" hint="Short reference, e.g. QOLA-UKEU-26">
              <input name="code" defaultValue={e.code ?? ''} className="os-input os-mono w-full" />
            </Field>
            <Field label="Type">
              <select name="engagement_type" defaultValue={e.engagement_type} className="os-select w-full">
                {(Object.keys(ENGAGEMENT_TYPE_LABELS) as EngagementType[]).map((t) => (
                  <option key={t} value={t}>
                    {ENGAGEMENT_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="End client" hint={internal ? 'Internal engagements have no client.' : undefined}>
              <select name="end_client_account_id" defaultValue={e.end_client_account_id ?? ''} className="os-select w-full">
                <option value="">None</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Billed via" hint="The paper the invoices go through, if not the client.">
              <select name="billed_via_account_id" defaultValue={e.billed_via_account_id ?? ''} className="os-select w-full">
                <option value="">Direct to client</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Commercials" description="Retainer, allowance and rates. Hours roll over into a new billing month on the start day.">
        <SettingsForm save={saveEngagementSection.bind(null, e.id, 'commercials')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Currency">
              <select name="currency" defaultValue={e.currency || 'GBP'} className="os-select w-full">
                {['GBP', 'EUR', 'USD', 'CHF', 'SEK'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Monthly retainer">
              <input name="retainer_amount_monthly" type="number" step="0.01" min="0" defaultValue={num(e.retainer_amount_monthly)} className="os-input w-full" />
            </Field>
            <Field label="Hours included a month">
              <input name="included_hours_monthly" type="number" step="0.5" min="0" defaultValue={num(e.included_hours_monthly)} className="os-input w-full" />
            </Field>
            <Field label="Day rate">
              <input name="day_rate" type="number" step="0.01" min="0" defaultValue={num(e.day_rate)} className="os-input w-full" />
            </Field>
            <Field label="Tier 1 fee per listing">
              <input name="performance_fee_default" type="number" step="0.01" min="0" defaultValue={num(e.performance_fee_default)} className="os-input w-full" />
            </Field>
            <Field label="Billing month starts on day">
              <input name="billing_month_start_day" type="number" min="1" max="28" defaultValue={String(e.billing_month_start_day ?? 1)} className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Term and renewal" description="The notice date is worked out from the end date and notice period, and flagged 45 days ahead.">
        <SettingsForm save={saveEngagementSection.bind(null, e.id, 'term')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Start date">
              <input name="start_date" type="date" defaultValue={e.start_date} className="os-input w-full" required />
            </Field>
            <Field label="End date" hint="Leave blank for a rolling engagement.">
              <input name="end_date" type="date" defaultValue={e.end_date ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Notice period (days)">
              <input name="notice_period_days" type="number" min="0" defaultValue={num(e.notice_period_days)} className="os-input w-full" />
            </Field>
            <Field label="Renewal term (months)">
              <input name="renewal_term_months" type="number" min="1" defaultValue={num(e.renewal_term_months)} className="os-input w-full" placeholder="12" />
            </Field>
            <div className="md:col-span-2">
              <Check name="auto_renews" label="Renews automatically" hint="If notice isn't given by the notice date, the term rolls on." defaultChecked={e.auto_renews} />
            </div>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Approval thresholds" description="What needs the client's sign-off before it's spent or billed.">
        <SettingsForm save={saveEngagementSection.bind(null, e.id, 'approvals')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Hours over allowance before approval">
              <input name="hours_overage_hours" type="number" step="0.5" min="0" defaultValue={num(at.hours_overage_hours ?? 8)} className="os-input w-full" />
            </Field>
            <Field label="Travel spend before approval (GBP)">
              <input name="travel_amount_gbp" type="number" step="1" min="0" defaultValue={num(at.travel_amount_gbp ?? 250)} className="os-input w-full" />
            </Field>
            <Check name="slotting_fees_required" label="Listing fees need approval" defaultChecked={at.slotting_fees_required ?? true} />
            <Check name="exhibition_required" label="Exhibitions need approval" defaultChecked={at.exhibition_required ?? true} />
            <Check name="third_party_costs_required" label="Third-party costs need approval" defaultChecked={at.third_party_costs_required ?? true} />
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="Notes" description="Private. Not shown on reports or to the client.">
        <SettingsForm save={saveEngagementSection.bind(null, e.id, 'notes')}>
          <textarea name="notes" defaultValue={e.notes ?? ''} rows={5} className="os-textarea w-full" />
        </SettingsForm>
      </SettingsCard>
    </div>
  )
}
