import Link from 'next/link'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getPayrollSettings } from '@/lib/books/payroll-data'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { saveSettings } from '../actions'

export const metadata = { title: 'Payroll settings' }
export const dynamic = 'force-dynamic'

export default async function PayrollSettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  const settings = await getPayrollSettings(supabase)

  return (
    <div className="space-y-5">
      <SectionHeading slug="payroll" />

      <SettingsCard
        title="Employer references"
        description="From the HMRC letter that set up the PAYE scheme. They go on payslips and every Full Payment Submission."
        actions={
          <Link href="/books/payroll" className="btn btn-ghost btn-sm">
            Run payroll
          </Link>
        }
      >
        <SettingsForm save={saveSettings.bind(null, 'payroll')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Employer PAYE reference" hint="Looks like 123/AB45678.">
              <input name="paye_reference" defaultValue={settings.payeReference ?? ''} placeholder="123/AB45678" className="os-input w-full uppercase" />
            </Field>
            <Field label="Accounts Office reference" hint="Looks like 123PA00012345. Used as the reference when you pay HMRC.">
              <input name="accounts_office_reference" defaultValue={settings.accountsOfficeReference ?? ''} placeholder="123PA00012345" className="os-input w-full uppercase" />
            </Field>
            <label className="flex items-start gap-3 rounded-control border border-[color:var(--border)] px-4 py-3 text-sm md:col-span-2">
              <input type="checkbox" name="employment_allowance" defaultChecked={settings.employmentAllowance} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
              <span>
                <span className="font-medium text-[color:var(--text)]">Claim Employment Allowance</span>
                <span className="mt-0.5 block text-xs text-[color:var(--text-3)]">
                  £10,500 a year off employer National Insurance. Not available when a sole director is the only person paid above £5,000.
                </span>
              </span>
            </label>
          </div>
        </SettingsForm>
      </SettingsCard>
    </div>
  )
}
