import Link from 'next/link'
import PackagesClient from '@/components/os/PackagesClient'
import PageHeader from '@/components/ui/PageHeader'
import { gocardlessConfigured, gocardlessEnvironment } from '@/lib/gocardless/client'
import { formatMoney } from '@/lib/money'
import { MANDATE_LABEL, MANDATE_USABLE, mapLine, mapRetainer, monthlyTotals } from '@/lib/retainers/data'
import { listPackages } from '@/lib/retainers/packages'
import { longDate } from '@/lib/retainers/schedule'
import { createClient } from '@/lib/supabase/server'
import type { RetainerStatus } from '@/lib/types'

export const metadata = { title: 'Retainers' }
export const dynamic = 'force-dynamic'

const STATUS: Record<RetainerStatus, { text: string; cls: string }> = {
  draft: { text: 'Draft', cls: 'bg-[var(--grey-dim)] text-[color:var(--grey-strong)]' },
  active: { text: 'Active', cls: 'bg-[var(--emerald-dim)] text-[color:var(--emerald-strong)]' },
  paused: { text: 'Paused', cls: 'bg-[var(--amber-dim)] text-[color:var(--amber-strong)]' },
  cancelled: { text: 'Cancelled', cls: 'bg-[var(--grey-dim)] text-[color:var(--grey-strong)]' },
}

export default async function RetainersPage() {
  const supabase = await createClient()
  const [{ data, error }, packages] = await Promise.all([
    supabase.from('retainers').select('*, retainer_lines(*), accounts(name)').order('created_at', { ascending: false }),
    listPackages(supabase),
  ])
  const migrationMissing = Boolean(error)
  const rows = (data ?? []).map((raw) => {
    const r = raw as Record<string, unknown> & { retainer_lines?: Record<string, unknown>[]; accounts?: { name: string } | { name: string }[] | null }
    const retainer = mapRetainer(r)
    const lines = (r.retainer_lines ?? []).map(mapLine)
    const account = Array.isArray(r.accounts) ? r.accounts[0] : r.accounts
    return { retainer, account: account?.name ?? null, totals: monthlyTotals(lines, retainer.vat_rate) }
  })
  const active = rows.filter((r) => r.retainer.status === 'active')
  const mrr = active.reduce((sum, r) => sum + r.totals.subtotal, 0)
  const awaitingDd = active.filter((r) => r.retainer.collection_method === 'direct_debit' && !MANDATE_USABLE.has(r.retainer.mandate_status ?? '')).length
  const env = gocardlessEnvironment()

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Billing"
        title="Retainers"
        count={rows.length}
        description="Monthly packages billed automatically. Each retainer raises its invoice every month and collects it by Direct Debit or bank transfer."
        actions={
          <Link href="/retainers/new" className="btn btn-primary">
            New retainer
          </Link>
        }
      />

      {migrationMissing ? (
        <div className="rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-5 py-4 text-sm text-[color:var(--amber-strong)]">
          Run supabase/migrations/20261206100000_retainers_gocardless.sql in the Supabase SQL editor to switch retainers on.
        </div>
      ) : null}
      {!gocardlessConfigured() ? (
        <div className="rounded-card border border-[color:var(--accent)] bg-[var(--accent-dim)] px-5 py-4 text-sm text-[color:var(--accent-strong)]">
          GoCardless is not connected yet. Add GOCARDLESS_ACCESS_TOKEN and GOCARDLESS_WEBHOOK_SECRET in Vercel (see docs/retainers.md). Until then retainers still raise and send invoices, paid by bank transfer.
        </div>
      ) : env === 'sandbox' ? (
        <div className="rounded-card border border-[color:var(--amber)] bg-[var(--amber-dim)] px-5 py-4 text-sm text-[color:var(--amber-strong)]">
          GoCardless is in sandbox mode: no real money moves. Set GOCARDLESS_ENVIRONMENT=live with a live token when you are ready.
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="os-card p-5">
          <p className="text-xs font-medium text-[color:var(--text-3)]">Monthly recurring, ex VAT</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-[color:var(--text)]">{formatMoney(mrr)}</p>
          <p className="text-xs text-[color:var(--text-3)]">{formatMoney(mrr * 12)} a year</p>
        </div>
        <div className="os-card p-5">
          <p className="text-xs font-medium text-[color:var(--text-3)]">Active retainers</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums text-[color:var(--text)]">{active.length}</p>
        </div>
        <div className="os-card p-5">
          <p className="text-xs font-medium text-[color:var(--text-3)]">Waiting for a Direct Debit</p>
          <p className={`mt-1 text-3xl font-semibold tabular-nums ${awaitingDd > 0 ? 'text-[color:var(--amber-strong)]' : 'text-[color:var(--text)]'}`}>{awaitingDd}</p>
        </div>
      </div>

      <section className="os-card overflow-x-auto p-0">
        <table className="min-w-full text-sm">
          <thead className="text-left">
            <tr className="os-label border-b border-[color:var(--border)]">
              <th className="px-5 py-3 font-semibold">Retainer</th>
              <th className="px-3 py-3 font-semibold">Status</th>
              <th className="px-3 py-3 font-semibold">Paid by</th>
              <th className="px-3 py-3 font-semibold">Next invoice</th>
              <th className="px-5 py-3 text-right font-semibold">Each month</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-5 py-8 text-center text-[color:var(--text-3)]">
                  No retainers yet. Add a monthly package to a quote, or create one here.
                </td>
              </tr>
            ) : null}
            {rows.map(({ retainer, account, totals }) => {
              const dd = retainer.collection_method === 'direct_debit'
              const ready = MANDATE_USABLE.has(retainer.mandate_status ?? '')
              return (
                <tr key={retainer.id} className="border-b border-[color:var(--border)] last:border-0 hover:bg-[var(--surface-2)]">
                  <td className="px-5 py-3">
                    <Link href={`/retainers/${retainer.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                      {retainer.title}
                    </Link>
                    {account ? <span className="block text-xs text-[color:var(--text-3)]">{account}</span> : null}
                  </td>
                  <td className="px-3 py-3">
                    <span className={`rounded-pill px-2.5 py-0.5 text-xs font-semibold ${STATUS[retainer.status].cls}`}>{STATUS[retainer.status].text}</span>
                  </td>
                  <td className="px-3 py-3 text-[color:var(--text-2)]">
                    {dd ? (
                      <span className={ready ? '' : 'text-[color:var(--amber-strong)]'}>
                        Direct Debit{ready ? '' : `: ${retainer.mandate_status ? MANDATE_LABEL[retainer.mandate_status] ?? retainer.mandate_status : 'not set up'}`}
                      </span>
                    ) : (
                      'Bank transfer'
                    )}
                  </td>
                  <td className="px-3 py-3 text-[color:var(--text-2)]">{retainer.next_invoice_date && retainer.status === 'active' ? longDate(retainer.next_invoice_date) : 'None'}</td>
                  <td className="px-5 py-3 text-right font-medium tabular-nums text-[color:var(--text)]">{formatMoney(totals.total)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>

      <PackagesClient packages={packages} />
    </div>
  )
}
