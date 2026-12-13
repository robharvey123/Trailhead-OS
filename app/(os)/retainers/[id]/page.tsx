import Link from 'next/link'
import { notFound } from 'next/navigation'
import RetainerActions, { CollectButton } from '@/components/os/RetainerActions'
import PageHeader from '@/components/ui/PageHeader'
import { gocardlessEnvironment } from '@/lib/gocardless/client'
import { londonDate } from '@/lib/invoices/schedule'
import { formatMoney } from '@/lib/money'
import { directDebitUrl, loadRetainer, MANDATE_LABEL, MANDATE_USABLE, monthlyTotals } from '@/lib/retainers/data'
import { loadRetainerLinkNames } from '@/lib/retainers/links'
import { longDate, ordinal } from '@/lib/retainers/schedule'
import { createClient } from '@/lib/supabase/server'
import { CONTRACT_STATUS_PILL } from '@/lib/contracts/status'
import type { ContractStatus } from '@/lib/contracts/types'
import { calculateTotals, roundMoney, type Invoice } from '@/lib/types'

export const metadata = { title: 'Retainer' }
export const dynamic = 'force-dynamic'

const PAYMENT_LABEL: Record<string, string> = {
  pending_customer_approval: 'Waiting for approval',
  pending_submission: 'Scheduled',
  submitted: 'Submitted to the bank',
  confirmed: 'Collected',
  paid_out: 'Paid out',
  cancelled: 'Cancelled',
  customer_approval_denied: 'Denied',
  failed: 'Failed',
  charged_back: 'Charged back',
  late_failure_settled: 'Failed late',
}

interface PaymentLite {
  invoice_id: string | null
  status: string
  charge_date: string | null
  failure_reason: string | null
  retry_due_on: string | null
  created_at: string
}

export default async function RetainerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const retainer = await loadRetainer(id, supabase).catch(() => null)
  if (!retainer) notFound()

  const [{ data: invoiceRows }, { data: paymentRows }, accountRes, contactRes, linked] = await Promise.all([
    supabase.from('invoices').select('*').eq('retainer_id', id).is('deleted_at', null).order('issue_date', { ascending: false }).limit(24),
    supabase.from('gocardless_payments').select('invoice_id, status, charge_date, failure_reason, retry_due_on, created_at').eq('retainer_id', id).order('created_at', { ascending: false }),
    retainer.account_id ? supabase.from('accounts').select('name').eq('id', retainer.account_id).maybeSingle() : Promise.resolve({ data: null }),
    retainer.contact_id ? supabase.from('contacts').select('email').eq('id', retainer.contact_id).maybeSingle() : Promise.resolve({ data: null }),
    loadRetainerLinkNames(supabase, retainer).catch(() => ({ engagement: null, project: null })),
  ])
  const agreementFilter = retainer.quote_id ? `retainer_id.eq.${id},quote_id.eq.${retainer.quote_id}` : `retainer_id.eq.${id}`
  const { data: agreementRows } = await supabase
    .from('contracts')
    .select('id, contract_number, title, status, client_signed_at')
    .or(agreementFilter)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(5)
  const agreements = (agreementRows ?? []) as { id: string; contract_number: string; title: string; status: ContractStatus; client_signed_at: string | null }[]
  const clientEmail = retainer.signer_email?.trim() || (contactRes.data as { email: string | null } | null)?.email?.trim() || null
  const invoices = (invoiceRows ?? []) as Invoice[]
  const invoiceIds = invoices.map((i) => i.id)
  const { data: paidRows } = invoiceIds.length
    ? await supabase.from('invoice_payments').select('invoice_id, amount').in('invoice_id', invoiceIds)
    : { data: [] as { invoice_id: string; amount: number }[] }
  const paidBy = new Map<string, number>()
  for (const p of paidRows ?? []) paidBy.set(p.invoice_id, (paidBy.get(p.invoice_id) ?? 0) + Number(p.amount))
  const latestPayment = new Map<string, PaymentLite>()
  for (const p of (paymentRows ?? []) as PaymentLite[]) {
    if (p.invoice_id && !latestPayment.has(p.invoice_id)) latestPayment.set(p.invoice_id, p)
  }

  const totals = monthlyTotals(retainer.lines, retainer.vat_rate)
  const dd = retainer.collection_method === 'direct_debit'
  const mandateReady = MANDATE_USABLE.has(retainer.mandate_status ?? '')
  const setupUrl = retainer.public_token ? directDebitUrl(retainer.public_token) : null
  const account = (accountRes.data as { name: string } | null)?.name ?? null
  const today = londonDate()
  const sandbox = gocardlessEnvironment() === 'sandbox'

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<Link href="/retainers" className="hover:underline">Retainers</Link>}
        title={retainer.title}
        description={[account, `${formatMoney(totals.total)} a month`, `billed on the ${ordinal(retainer.billing_day)}`].filter(Boolean).join(' · ')}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <section className="os-card p-0">
            <div className="border-b border-[color:var(--border)] px-5 py-3">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Each month</h2>
            </div>
            <table className="min-w-full text-sm">
              <tbody>
                {retainer.lines.map((line) => (
                  <tr key={line.id} className="border-b border-[color:var(--border)]">
                    <td className="px-5 py-3 text-[color:var(--text)]">
                      {line.description}
                      {line.qty !== 1 ? <span className="text-[color:var(--text-3)]"> × {line.qty}</span> : null}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-[color:var(--text-2)]">{formatMoney(roundMoney(line.qty * line.unit_price))}</td>
                  </tr>
                ))}
                <tr className="border-b border-[color:var(--border)]">
                  <td className="px-5 py-2 text-[color:var(--text-3)]">Subtotal</td>
                  <td className="px-5 py-2 text-right tabular-nums text-[color:var(--text-2)]">{formatMoney(totals.subtotal)}</td>
                </tr>
                {totals.vat_amount > 0 ? (
                  <tr className="border-b border-[color:var(--border)]">
                    <td className="px-5 py-2 text-[color:var(--text-3)]">VAT at {retainer.vat_rate}%</td>
                    <td className="px-5 py-2 text-right tabular-nums text-[color:var(--text-2)]">{formatMoney(totals.vat_amount)}</td>
                  </tr>
                ) : null}
                <tr>
                  <td className="px-5 py-3 font-semibold text-[color:var(--text)]">Total each month</td>
                  <td className="px-5 py-3 text-right font-semibold tabular-nums text-[color:var(--text)]">{formatMoney(totals.total)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="os-card overflow-x-auto p-0">
            <div className="border-b border-[color:var(--border)] px-5 py-3">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Invoices</h2>
            </div>
            <table className="min-w-full text-sm">
              <thead className="text-left">
                <tr className="os-label border-b border-[color:var(--border)]">
                  <th className="px-5 py-3 font-semibold">Invoice</th>
                  <th className="px-3 py-3 font-semibold">Month</th>
                  <th className="px-3 py-3 font-semibold">Due</th>
                  <th className="px-3 py-3 font-semibold">Payment</th>
                  <th className="px-5 py-3 text-right font-semibold">Balance</th>
                </tr>
              </thead>
              <tbody>
                {invoices.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-[color:var(--text-3)]">
                      No invoices yet. The first one is raised {retainer.next_invoice_date ? `on ${longDate(retainer.next_invoice_date)}` : 'when the retainer is active'}.
                    </td>
                  </tr>
                ) : null}
                {invoices.map((inv) => {
                  const total = calculateTotals(inv.line_items, inv.vat_rate).total
                  const balance = Math.max(roundMoney(total - (paidBy.get(inv.id) ?? 0)), 0)
                  const gc = latestPayment.get(inv.id)
                  const live = gc && !['failed', 'cancelled', 'charged_back', 'late_failure_settled', 'customer_approval_denied'].includes(gc.status)
                  const canCollect = dd && mandateReady && balance > 0.005 && (inv.status === 'sent' || inv.status === 'overdue') && !live
                  let payment: string
                  if (balance <= 0.005) payment = 'Paid'
                  else if (gc) {
                    payment = PAYMENT_LABEL[gc.status] ?? gc.status
                    if (gc.charge_date && live) payment += `, ${longDate(gc.charge_date)}`
                    if (gc.status === 'failed' && gc.retry_due_on) payment += `, retry ${longDate(gc.retry_due_on)}`
                  } else if (inv.status === 'draft') payment = 'Draft'
                  else payment = inv.due_date && inv.due_date < today ? 'Overdue' : 'Unpaid'
                  const bad = gc && !live && balance > 0.005
                  return (
                    <tr key={inv.id} className="border-b border-[color:var(--border)] last:border-0 hover:bg-[var(--surface-2)]">
                      <td className="px-5 py-3">
                        <Link href={`/invoicing/${inv.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                          {inv.invoice_number}
                        </Link>
                      </td>
                      <td className="px-3 py-3 text-[color:var(--text-2)]">
                        {inv.retainer_period_start ? new Date(`${inv.retainer_period_start}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''}
                      </td>
                      <td className="px-3 py-3 text-[color:var(--text-2)]">{inv.due_date ? longDate(inv.due_date) : ''}</td>
                      <td className="px-3 py-3">
                        <span className={bad ? 'text-[color:var(--red-strong)]' : 'text-[color:var(--text-2)]'}>{payment}</span>
                        {gc?.failure_reason && bad ? <span className="block text-xs text-[color:var(--text-3)]">{gc.failure_reason}</span> : null}
                        {canCollect ? (
                          <span className="mt-1 block">
                            <CollectButton retainerId={retainer.id} invoiceId={inv.id} />
                          </span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3 text-right font-medium tabular-nums text-[color:var(--text)]">{formatMoney(balance)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </div>

        <aside className="space-y-6">
          <section className="os-card space-y-3 p-5 text-sm">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">Schedule</h2>
            <dl className="space-y-2">
              <Row label="Status" value={retainer.status[0].toUpperCase() + retainer.status.slice(1)} />
              <Row label="Started" value={longDate(retainer.start_date)} />
              {retainer.end_date ? <Row label="Ends" value={longDate(retainer.end_date)} /> : null}
              <Row label="Next invoice" value={retainer.status === 'active' && retainer.next_invoice_date ? longDate(retainer.next_invoice_date) : 'None'} />
              <Row label="Sending" value={retainer.auto_send ? 'Emailed automatically' : 'Draft for you to send'} />
              {!dd ? <Row label="Payment terms" value={`${retainer.payment_terms_days} days`} /> : null}
            </dl>
          </section>

          <section className="os-card space-y-3 p-5 text-sm">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Linked to</h2>
              <Link href={`/retainers/${retainer.id}/edit`} className="text-xs text-[color:var(--accent-strong)] hover:underline">
                Change
              </Link>
            </div>
            {linked.engagement || linked.project ? (
              <dl className="space-y-2">
                {linked.engagement ? (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[color:var(--text-3)]">Engagement</dt>
                    <dd className="text-right font-medium">
                      <Link href={`/engagements/${linked.engagement.id}`} className="text-[color:var(--accent-strong)] hover:underline">
                        {linked.engagement.label}
                      </Link>
                    </dd>
                  </div>
                ) : null}
                {linked.project ? (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-[color:var(--text-3)]">Project</dt>
                    <dd className="text-right font-medium">
                      <Link href={`/projects/records/${linked.project.id}`} className="text-[color:var(--accent-strong)] hover:underline">
                        {linked.project.label}
                      </Link>
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="text-[color:var(--text-3)]">Not linked to an engagement yet. Link one so its invoices show there.</p>
            )}
          </section>

          <section className="os-card space-y-3 p-5 text-sm">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">{dd ? 'Direct Debit' : 'Bank transfer'}</h2>
            {dd ? (
              <dl className="space-y-2">
                <Row
                  label="Mandate"
                  value={retainer.mandate_status ? MANDATE_LABEL[retainer.mandate_status] ?? retainer.mandate_status : 'Not set up yet'}
                  tone={mandateReady ? 'ok' : 'warn'}
                />
                {retainer.mandate_reference ? <Row label="Reference" value={retainer.mandate_reference} /> : null}
                {retainer.mandate_next_possible_charge_date ? <Row label="Earliest charge" value={longDate(retainer.mandate_next_possible_charge_date)} /> : null}
                {sandbox ? <p className="text-xs text-[color:var(--amber-strong)]">Sandbox mode: no real money moves.</p> : null}
              </dl>
            ) : (
              <p className="text-[color:var(--text-2)]">Invoices show your bank details and chase automatically when overdue.</p>
            )}
            <RetainerActions
              id={retainer.id}
              status={retainer.status}
              directDebit={dd}
              mandateReady={mandateReady}
              hasMandate={Boolean(retainer.gocardless_mandate_id)}
              setupUrl={setupUrl}
              email={clientEmail}
            />
          </section>

          <section className="os-card space-y-3 p-5 text-sm">
            <h2 className="text-sm font-semibold text-[color:var(--text)]">Agreement</h2>
            {agreements.length ? (
              <ul className="space-y-2">
                {agreements.map((a) => {
                  const pill = CONTRACT_STATUS_PILL[a.status]
                  return (
                    <li key={a.id} className="flex items-baseline justify-between gap-3">
                      <Link href={`/contracts/${a.id}`} className="truncate text-[color:var(--accent-strong)] hover:underline">
                        {a.contract_number} {a.title}
                      </Link>
                      <span className={`status-badge no-dot shrink-0 ${pill.cls}`}>{pill.text}</span>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-[color:var(--text-2)]">No signed agreement for this retainer yet.</p>
            )}
            <Link href={`/contracts/new?retainer=${id}`} className="inline-block text-[color:var(--accent-strong)] hover:underline">
              New agreement for this retainer
            </Link>
          </section>

          {retainer.notes ? (
            <section className="os-card space-y-2 p-5 text-sm">
              <h2 className="text-sm font-semibold text-[color:var(--text)]">Notes</h2>
              <p className="whitespace-pre-line text-[color:var(--text-2)]">{retainer.notes}</p>
            </section>
          ) : null}
          {retainer.quote_id ? (
            <Link href={`/quotes/${retainer.quote_id}`} className="block text-sm text-[color:var(--accent-strong)] hover:underline">
              View the accepted quote
            </Link>
          ) : null}
        </aside>
      </div>
    </div>
  )
}

function Row({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' }) {
  const cls = tone === 'ok' ? 'text-[color:var(--emerald-strong)]' : tone === 'warn' ? 'text-[color:var(--amber-strong)]' : 'text-[color:var(--text)]'
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[color:var(--text-3)]">{label}</dt>
      <dd className={`text-right font-medium ${cls}`}>{value}</dd>
    </div>
  )
}
