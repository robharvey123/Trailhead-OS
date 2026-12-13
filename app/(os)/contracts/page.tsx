import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import { CONTRACT_COLUMNS, getContractSettings, mapContract } from '@/lib/contracts/data'
import { CONTRACT_STATUS_PILL } from '@/lib/contracts/status'
import type { ContractRecord } from '@/lib/contracts/types'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Contracts' }
export const dynamic = 'force-dynamic'

const STATUS_PILL = CONTRACT_STATUS_PILL

function shortDate(iso: string | null): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }).format(new Date(iso))
}

export default async function ContractsPage() {
  const supabase = await createClient()
  const [{ data, error }, settings] = await Promise.all([
    supabase.from('contracts').select(`${CONTRACT_COLUMNS}, accounts(name), quotes(quote_number)`).is('deleted_at', null).order('created_at', { ascending: false }).limit(500),
    getContractSettings(supabase),
  ])
  const rows = ((data ?? []) as Record<string, unknown>[]).map((raw) => {
    const account = Array.isArray(raw.accounts) ? raw.accounts[0] : raw.accounts
    const quote = Array.isArray(raw.quotes) ? raw.quotes[0] : raw.quotes
    const contract = mapContract(raw)
    return {
      contract,
      client: contract.rendered?.client.legal_name || (account as { name?: string } | null)?.name || ((contract.inputs.client as { legal_name?: string } | undefined)?.legal_name ?? ''),
      quoteNumber: (quote as { quote_number?: string } | null)?.quote_number ?? null,
    }
  })
  const awaiting = rows.filter((r) => r.contract.status === 'issued').length
  const signed = rows.filter((r) => r.contract.status === 'signed').length

  const when = (c: ContractRecord) => c.client_signed_at ?? c.issued_at ?? c.created_at

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sales"
        title="Contracts"
        count={rows.length}
        description="Service agreements signed online. Attach one to a quote and the client signs it when they accept, or issue one on its own for a retainer or consulting work."
        actions={
          <Link href="/contracts/new" className="btn btn-primary">
            New agreement
          </Link>
        }
      />

      {error ? (
        <div className="os-card p-5 text-sm text-[color:var(--text-2)]">Run the contracts SQL (supabase/migrations/20261213140000_contracts.sql) to start using contracts.</div>
      ) : null}

      {!error && (!settings.solicitor_reviewed_at || !settings.signature_svg) ? (
        <div className="os-card border-[color:var(--amber)] p-4 text-sm text-[color:var(--text-2)]">
          {!settings.solicitor_reviewed_at ? <p>Have the templates reviewed by a solicitor before the first agreement is signed, then mark them reviewed in Settings.</p> : null}
          {!settings.signature_svg ? <p>No signature saved yet. Agreements print your typed name until you draw one.</p> : null}
          <Link href="/settings/contracts" className="mt-2 inline-block font-medium text-[color:var(--accent-strong)] hover:underline">
            Open contract settings
          </Link>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="os-card p-4">
          <p className="text-xs text-[color:var(--text-3)]">Awaiting signature</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{awaiting}</p>
        </div>
        <div className="os-card p-4">
          <p className="text-xs text-[color:var(--text-3)]">Signed</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{signed}</p>
        </div>
      </div>

      <section className="os-card overflow-hidden p-0">
        {rows.length === 0 ? (
          <p className="p-6 text-sm text-[color:var(--text-2)]">No agreements yet. Attach a template to a quote from its page, or create one here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-[color:var(--border)] text-left text-xs text-[color:var(--text-3)]">
                  <th className="px-5 py-3 font-medium">Agreement</th>
                  <th className="px-3 py-3 font-medium">Client</th>
                  <th className="px-3 py-3 font-medium">From</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Date</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ contract, client, quoteNumber }) => (
                  <tr key={contract.id} className="border-b border-[color:var(--border)] last:border-0 hover:bg-[var(--surface-2)]">
                    <td className="px-5 py-3">
                      <Link href={`/contracts/${contract.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                        {contract.title}
                      </Link>
                      <span className="block text-xs text-[color:var(--text-3)]">{contract.contract_number}</span>
                    </td>
                    <td className="px-3 py-3 text-[color:var(--text-2)]">{client}</td>
                    <td className="px-3 py-3 text-[color:var(--text-2)]">
                      {contract.quote_id && quoteNumber ? (
                        <Link href={`/quotes/${contract.quote_id}`} className="hover:underline">
                          {quoteNumber}
                        </Link>
                      ) : (
                        'Standalone'
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span className={`status-badge no-dot ${STATUS_PILL[contract.status].cls}`}>{STATUS_PILL[contract.status].text}</span>
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-[color:var(--text-2)]">{shortDate(when(contract))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
