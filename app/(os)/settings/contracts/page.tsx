import Link from 'next/link'
import ContractSignatureCard from '@/components/os/settings/ContractSignatureCard'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field, SettingsPill } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getContractSettings, listTemplates } from '@/lib/contracts/data'
import { CONTRACT_VARIABLES } from '@/lib/contracts/render'
import type { ContractTemplate } from '@/lib/contracts/types'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { saveSolicitorReview } from './actions'

export const metadata = { title: 'Contracts settings' }
export const dynamic = 'force-dynamic'

const KIND_LABEL: Record<string, string> = { hosting: 'Hosting', seo: 'SEO', consulting: 'Consulting', custom: 'Custom' }

export default async function ContractsSettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  let templates: ContractTemplate[] = []
  let ready = true
  try {
    templates = await listTemplates(supabase)
  } catch {
    ready = false
  }
  const settings = await getContractSettings(supabase)

  if (!ready) {
    return (
      <div className="space-y-5">
        <SectionHeading slug="contracts" />
        <SettingsCard title="Not set up yet" description="Run the contracts SQL (supabase/migrations/20261213140000_contracts.sql) in the Supabase SQL editor, then reload." />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <SectionHeading slug="contracts" />

      <SettingsCard
        title="Solicitor review"
        description="These templates are a strong starting point written for UK business clients, not legal advice. Have a solicitor review them before the first agreement is signed, then record it here."
        status={settings.solicitor_reviewed_at ? <SettingsPill tone="green">Reviewed</SettingsPill> : <SettingsPill tone="amber">Not reviewed</SettingsPill>}
      >
        <SettingsForm save={saveSolicitorReview}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Reviewed on">
              <input type="date" name="solicitor_reviewed_at" defaultValue={settings.solicitor_reviewed_at ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Reviewed by" hint="Solicitor or firm">
              <input name="solicitor_name" defaultValue={settings.solicitor_name ?? ''} className="os-input w-full" maxLength={200} />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard
        title="Your signature"
        description="Applied to every agreement when it is issued, so the client receives it already signed by you. Draw it once with a mouse, trackpad or finger."
        status={settings.signature_svg ? <SettingsPill tone="green">Saved</SettingsPill> : <SettingsPill tone="amber">Typed name only</SettingsPill>}
      >
        <ContractSignatureCard name={settings.signatory_name} title={settings.signatory_title} svg={settings.signature_svg} />
      </SettingsCard>

      <SettingsCard title="Templates" description="The agreements you can attach to a quote or issue on their own. Edit any clause; changes apply to agreements issued from then on. Signed agreements never change." flush>
        <ul className="divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
          {templates.map((t) => (
            <li key={t.id}>
              <Link href={`/settings/contracts/${t.slug}`} className="flex items-center justify-between gap-4 px-5 py-4 no-underline hover:bg-[var(--surface-2)] sm:px-6">
                <span className="min-w-0">
                  <span className="block font-medium text-[color:var(--text)]">{t.name}</span>
                  <span className="mt-0.5 block truncate text-sm text-[color:var(--text-2)]">{t.description ?? t.title}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="status-badge no-dot status-grey">{KIND_LABEL[t.kind] ?? t.kind}</span>
                  {!t.active ? <span className="status-badge no-dot status-amber">Off</span> : null}
                  <span className="text-xs text-[color:var(--text-3)]">{t.clauses.length} clauses</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </SettingsCard>

      <SettingsCard title="Placeholders" description="Type these in any clause and they are filled in for each agreement.">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm md:grid-cols-2">
          {CONTRACT_VARIABLES.map((v) => (
            <div key={v.name} className="flex gap-3">
              <dt className="shrink-0 font-[family-name:var(--mono)] text-xs text-[color:var(--accent-strong)]">{`{{${v.name}}}`}</dt>
              <dd className="text-[color:var(--text-2)]">{v.description}</dd>
            </div>
          ))}
        </dl>
      </SettingsCard>
    </div>
  )
}
