import Link from 'next/link'
import { notFound } from 'next/navigation'
import ContractView from '@/components/contracts/ContractView'
import SignatureImage from '@/components/contracts/SignatureImage'
import ContractActions from '@/components/os/ContractActions'
import ContractForm, { type ContractFormValues } from '@/components/os/ContractForm'
import PageHeader from '@/components/ui/PageHeader'
import { loadContract } from '@/lib/contracts/data'
import { loadContractFormOptions } from '@/lib/contracts/form-options'
import { renderDraft } from '@/lib/contracts/issue'
import { contractSignUrl } from '@/lib/contracts/sign'
import { readStoredInputs } from '@/lib/contracts/standalone'
import { CONTRACT_EVENT_LABEL, CONTRACT_STATUS_PILL } from '@/lib/contracts/status'
import type { ContractEvent } from '@/lib/contracts/types'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'Agreement' }
export const dynamic = 'force-dynamic'

function when(iso: string | null): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }).format(new Date(iso))
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-[color:var(--text-3)]">{label}</dt>
      <dd className="min-w-0 text-right text-[color:var(--text)]">{children}</dd>
    </div>
  )
}

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const supabase = await createClient()
  const contract = await loadContract(id, supabase).catch(() => null)
  if (!contract) notFound()

  const editing = contract.status === 'draft' && query.edit === '1'
  const [doc, eventsRes, links] = await Promise.all([
    renderDraft(contract),
    supabase.from('contract_events').select('id, contract_id, type, meta, ip, user_agent, created_at').eq('contract_id', id).order('created_at', { ascending: false }).limit(50),
    Promise.all([
      contract.quote_id ? supabase.from('quotes').select('id, quote_number').eq('id', contract.quote_id).maybeSingle() : Promise.resolve({ data: null }),
      contract.retainer_id ? supabase.from('retainers').select('id, title').eq('id', contract.retainer_id).maybeSingle() : Promise.resolve({ data: null }),
      contract.engagement_id ? supabase.from('engagements').select('id, code, name').eq('id', contract.engagement_id).maybeSingle() : Promise.resolve({ data: null }),
    ]),
  ])
  const events = (eventsRes.data ?? []) as ContractEvent[]
  const [quote, retainer, engagement] = links.map((l) => l.data as Record<string, string> | null)
  const pill = CONTRACT_STATUS_PILL[contract.status]
  const inputs = readStoredInputs(contract.inputs)
  const clientEmail = doc?.client.email ?? inputs.client.email
  const signUrl = contract.status === 'issued' && contract.public_token ? contractSignUrl(contract.public_token) : null

  let form: React.ReactNode = null
  if (editing) {
    const options = await loadContractFormOptions(supabase)
    const initial: ContractFormValues = {
      template_id: contract.template_id ?? '',
      account_id: contract.account_id,
      contact_id: contract.contact_id,
      engagement_id: contract.engagement_id,
      retainer_id: contract.retainer_id,
      client: {
        legal_name: inputs.client.legal_name,
        company_number: inputs.client.company_number ?? '',
        address: inputs.client.address ?? '',
        email: inputs.client.email ?? '',
        signatory_name: inputs.client.signatory_name ?? '',
        signatory_role: inputs.client.signatory_role ?? '',
      },
      services: inputs.services.length > 0 ? inputs.services : [{ title: '', detail: '', qty: 1, unit_price: 0, monthly: true }],
      vat_rate: inputs.vat_rate,
      payment_terms: inputs.payment_terms ?? '',
      terms: inputs.terms,
    }
    form = <ContractForm contractId={contract.id} options={options} initial={initial} />
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<Link href="/contracts" className="hover:underline">Contracts</Link>}
        title={contract.title}
        description={[contract.contract_number, doc?.client.legal_name].filter(Boolean).join(' · ')}
        actions={editing ? null : <ContractActions id={contract.id} status={contract.status} signUrl={signUrl} clientEmail={clientEmail} driveUrl={contract.drive_web_url} />}
      />

      {editing ? (
        form
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="os-card p-5 sm:p-8">
            {doc ? <ContractView doc={doc} /> : <p className="text-sm text-[color:var(--text-2)]">The template for this agreement no longer exists.</p>}
            {doc && doc.missing.length > 0 ? (
              <p className="mt-4 text-sm text-[color:var(--amber-strong)]">Placeholders with no value: {doc.missing.join(', ')}. Fix them in the template before issuing.</p>
            ) : null}
          </section>

          <aside className="space-y-4">
            <section className="os-card space-y-3 p-5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[color:var(--text)]">Status</h2>
                <span className={`status-badge no-dot ${pill.cls}`}>{pill.text}</span>
              </div>
              <dl className="space-y-2">
                {contract.issued_at ? <Row label="Issued">{when(contract.issued_at)}</Row> : null}
                {contract.client_signed_at ? <Row label="Signed">{when(contract.client_signed_at)}</Row> : null}
                {contract.voided_at ? <Row label="Voided">{when(contract.voided_at)}</Row> : null}
                {contract.void_reason ? <Row label="Reason">{contract.void_reason}</Row> : null}
                {quote ? (
                  <Row label="Proposal">
                    <Link href={`/quotes/${quote.id}`} className="text-[color:var(--accent-strong)] hover:underline">
                      {quote.quote_number}
                    </Link>
                  </Row>
                ) : null}
                {retainer ? (
                  <Row label="Retainer">
                    <Link href={`/retainers/${retainer.id}`} className="text-[color:var(--accent-strong)] hover:underline">
                      {retainer.title}
                    </Link>
                  </Row>
                ) : null}
                {engagement ? (
                  <Row label="Engagement">
                    <Link href={`/engagements/${engagement.id}`} className="text-[color:var(--accent-strong)] hover:underline">
                      {[engagement.code, engagement.name].filter(Boolean).join(' · ')}
                    </Link>
                  </Row>
                ) : null}
              </dl>
              {signUrl ? (
                <div>
                  <p className="field-label">Signing link</p>
                  <input readOnly value={signUrl} className="os-input mt-1 w-full font-[family-name:var(--mono)] text-xs" />
                </div>
              ) : null}
            </section>

            {contract.provider_signed_at || contract.client_signed_at ? (
              <section className="os-card space-y-3 p-5 text-sm">
                <h2 className="text-sm font-semibold text-[color:var(--text)]">Signatures</h2>
                {contract.provider_signed_at ? (
                  <div className="rounded-control border border-[color:var(--border)] p-3 text-[#0f172a]">
                    <SignatureImage path={contract.provider_signature_svg} name={contract.provider_signed_name ?? ''} className="h-12 w-auto" />
                    <p className="mt-1 text-xs text-[color:var(--text-2)]">
                      {contract.provider_signed_name}, {when(contract.provider_signed_at)}
                    </p>
                  </div>
                ) : null}
                {contract.client_signed_at ? (
                  <div className="rounded-control border border-[color:var(--border)] p-3 text-[#0f172a]">
                    <SignatureImage path={contract.client_signature_svg} name={contract.client_signed_name ?? ''} className="h-12 w-auto" />
                    <p className="mt-1 text-xs text-[color:var(--text-2)]">
                      {contract.client_signed_name}
                      {contract.client_signed_role ? `, ${contract.client_signed_role}` : ''}, {when(contract.client_signed_at)}
                    </p>
                    <p className="text-xs text-[color:var(--text-3)]">
                      {contract.client_signed_email} · IP {contract.client_ip ?? 'not recorded'}
                    </p>
                  </div>
                ) : null}
                {contract.document_hash ? (
                  <div>
                    <p className="field-label">Document hash (SHA-256)</p>
                    <p className="mt-1 break-all font-[family-name:var(--mono)] text-[11px] text-[color:var(--text-2)]">{contract.document_hash}</p>
                  </div>
                ) : null}
              </section>
            ) : null}

            <section className="os-card space-y-3 p-5 text-sm">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Audit trail</h2>
              {events.length === 0 ? (
                <p className="text-[color:var(--text-3)]">Nothing yet.</p>
              ) : (
                <ol className="space-y-2">
                  {events.map((e) => (
                    <li key={e.id} className="flex items-baseline justify-between gap-3">
                      <span className="text-[color:var(--text)]">
                        {CONTRACT_EVENT_LABEL[e.type] ?? e.type}
                        {e.type === 'emailed' && typeof e.meta?.to === 'string' ? ` to ${e.meta.to === 'provider' ? 'you' : 'the client'}` : ''}
                        {e.ip ? <span className="block text-xs text-[color:var(--text-3)]">IP {e.ip}</span> : null}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-[color:var(--text-3)]">{when(e.created_at)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}
