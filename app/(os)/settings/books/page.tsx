import Link from 'next/link'
import { LockDateControl } from '@/components/os/YearEndClient'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field, SettingsPill } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getCompanySettings } from '@/lib/company-settings'
import { londonToday } from '@/lib/books/data'
import { financialYear } from '@/lib/books/ledger'
import { loadYearEnd } from '@/lib/books/ledger-data'
import { loadLockDate } from '@/lib/books/year-end-data'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { saveSettings } from '../actions'

export const metadata = { title: 'Books and tax settings' }
export const dynamic = 'force-dynamic'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const longDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const fmt = (iso: string) => longDate.format(new Date(`${iso}T00:00:00Z`))

function dayBefore(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

export default async function BooksSettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  const [company, { yearEnd, booksStart }, lockDate] = await Promise.all([
    getCompanySettings(supabase),
    loadYearEnd(supabase),
    loadLockDate(supabase),
  ])
  const fy = financialYear(londonToday(), yearEnd)
  const lastYearEnd = dayBefore(fy.start)

  return (
    <div className="space-y-5">
      <SectionHeading slug="books" />

      <SettingsCard
        title="Financial year"
        description={`This year runs ${fmt(fy.start)} to ${fmt(fy.end)}. Use the accounting reference date Companies House holds for the company.`}
      >
        <SettingsForm save={saveSettings.bind(null, 'year_end')}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[6rem_12rem_minmax(0,1fr)] sm:items-start">
            <Field label="Day">
              <input name="year_end_day" type="number" min={1} max={31} defaultValue={yearEnd.day} className="os-input w-full" />
            </Field>
            <Field label="Month">
              <select name="year_end_month" defaultValue={yearEnd.month} className="os-select w-full">
                {MONTHS.map((label, i) => (
                  <option key={label} value={i + 1}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Books start" hint="Optional. Nothing before this date is read into the ledger.">
              <input name="books_start_date" type="date" defaultValue={booksStart ?? ''} className="os-input w-full max-w-[14rem]" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard
        title="Lock date"
        description="Nothing dated on or before the lock date can be added, changed or removed in journals, bills, the asset register or adjustments."
        status={lockDate ? <SettingsPill tone="green">Locked to {fmt(lockDate)}</SettingsPill> : <SettingsPill tone="grey">Not locked</SettingsPill>}
        actions={
          <Link href="/books/year-end" className="btn btn-ghost btn-sm">
            Year end checklist
          </Link>
        }
      >
        <LockDateControl lockDate={lockDate} suggested={lastYearEnd} />
      </SettingsCard>

      <SettingsCard
        title="VAT"
        description="When registered, new invoices default to 20% VAT, the number prints on invoices and quotes, and Books reclaims VAT on costs."
        status={company.vat_registered ? <SettingsPill tone="green">Registered</SettingsPill> : <SettingsPill tone="grey">Not registered</SettingsPill>}
        actions={
          company.vat_registered ? (
            <Link href="/books/vat" className="btn btn-ghost btn-sm">
              VAT return
            </Link>
          ) : null
        }
      >
        <SettingsForm save={saveSettings.bind(null, 'vat')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="flex items-center gap-3 self-end rounded-control border border-[color:var(--border)] px-4 py-3 text-sm text-[color:var(--text)] md:col-span-2 md:w-fit">
              <input type="checkbox" name="vat_registered" defaultChecked={company.vat_registered} className="h-4 w-4 accent-[var(--accent)]" />
              The company is VAT registered
            </label>
            <Field label="VAT number">
              <input name="vat_number" defaultValue={company.vat_number ?? ''} placeholder="GB123456789" className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>
    </div>
  )
}
