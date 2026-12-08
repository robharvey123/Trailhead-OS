import Link from 'next/link'
import { redirect } from 'next/navigation'
import BooksTabs from '@/components/os/BooksTabs'
import PageHeader from '@/components/ui/PageHeader'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import type { SupabaseClient } from '@supabase/supabase-js'
import { SavedReportsList } from '@/components/os/SavedReportsClient'
import { REPORTS } from '@/lib/books/reports/catalogue'
import { listSavedReports } from '@/lib/books/reports/saved'
import { getCompanySettings } from '@/lib/company-settings'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Reports' }
export const dynamic = 'force-dynamic'

export default async function ReportsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/dashboard')

  const groups = [...new Set(REPORTS.map((r) => r.group))]
  const [saved, settings] = await Promise.all([listSavedReports(supabase as unknown as SupabaseClient), getCompanySettings(supabase)])
  const titles = Object.fromEntries(REPORTS.map((r) => [r.key, r.title]))
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Reports"
        description="Every report from the one ledger, for any period, compared with another, and exported to Excel or PDF."
        tabs={<BooksTabs active="/books/reports" />}
      />
      <section className="space-y-3">
        <h2 className="os-label">Saved reports</h2>
        {!saved.ready ? (
          <p className="text-sm text-[color:var(--text-3)]">Run the Books reporting SQL (20261205150000_books_reporting.sql) to save reports.</p>
        ) : saved.reports.length === 0 ? (
          <p className="text-sm text-[color:var(--text-3)]">Open any report, set it up how you want it, and press Save report.</p>
        ) : (
          <SavedReportsList reports={saved.reports} titles={titles} defaultRecipient={settings.company_email ?? ''} />
        )}
      </section>
      {groups.map((g) => (
        <section key={g} className="space-y-3">
          <h2 className="os-label">{g}</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {REPORTS.filter((r) => r.group === g).map((r) => (
              <Link
                key={r.key}
                href={`/books/reports/${r.key}`}
                className="os-card block p-4 transition hover:border-[color:var(--accent)]"
              >
                <p className="font-semibold text-[color:var(--text)]">{r.title}</p>
                <p className="mt-1 text-sm text-[color:var(--text-2)]">{r.description}</p>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
