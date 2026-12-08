import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import SignatureField from '@/components/os/settings/SignatureField'
import { getCompanySettings } from '@/lib/company-settings'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { saveSettings } from '../actions'

export const metadata = { title: 'Company settings' }
export const dynamic = 'force-dynamic'

export default async function CompanySettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  const company = await getCompanySettings(supabase)

  return (
    <div className="space-y-5">
      <SectionHeading slug="company" />

      <SettingsCard
        title="Company details"
        description="Printed on invoices, quotes and the PDF footer, and added to the foot of outbound emails."
      >
        <SettingsForm save={saveSettings.bind(null, 'company')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Company name" wide>
              <input name="company_name" defaultValue={company.company_name} className="os-input w-full" required />
            </Field>
            <Field label="Company number">
              <input name="company_number" defaultValue={company.company_number ?? ''} className="os-input w-full" placeholder="e.g. 12345678" />
            </Field>
            <Field label="Company email">
              <input name="company_email" type="email" defaultValue={company.company_email ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Address line 1" wide>
              <input name="address_line1" defaultValue={company.address_line1 ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Address line 2" wide>
              <input name="address_line2" defaultValue={company.address_line2 ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Town or city">
              <input name="city" defaultValue={company.city ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Postcode">
              <input name="postcode" defaultValue={company.postcode ?? ''} className="os-input w-full" />
            </Field>
            <Field label="Country">
              <input name="country" defaultValue={company.country ?? ''} className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard
        title="Email signature"
        description="Added to emails you write and reply to from the Inbox. HTML, so links, bold and a logo image all work."
      >
        <SettingsForm save={saveSettings.bind(null, 'signature')}>
          <SignatureField initial={company.email_signature ?? ''} />
        </SettingsForm>
      </SettingsCard>
    </div>
  )
}
