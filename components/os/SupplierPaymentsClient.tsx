'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { formatCurrencyWithCode } from '@/lib/format'
import type { Payee, SupplierPayment, SupplierPaymentStatus } from '@/lib/types'

const STATUS: Record<SupplierPaymentStatus, { label: string; tone: string }> = {
  awaiting_approval: { label: 'Approve in Revolut', tone: 'text-[var(--amber-strong)]' },
  processing: { label: 'Processing', tone: 'text-[color:var(--text-2)]' },
  paid: { label: 'Paid', tone: 'text-[var(--emerald-strong)]' },
  failed: { label: 'Failed', tone: 'text-[var(--red-strong)]' },
  cancelled: { label: 'Cancelled', tone: 'text-[color:var(--text-3)]' },
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' })

function payeeKey(p: Payee): string {
  return `${p.counterparty_id}:${p.account_id ?? ''}`
}

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string; payees?: Payee[] }
  if (!res.ok) {
    toast.error(data.error ?? 'Something went wrong')
    return null
  }
  return data
}

export default function SupplierPaymentsClient({
  configured,
  payees: initialPayees,
  payeeError,
  payments,
  paymentsError,
  currencies,
}: {
  configured: boolean
  payees: Payee[]
  payeeError: string | null
  payments: SupplierPayment[]
  paymentsError: string | null
  currencies: string[]
}) {
  const router = useRouter()
  const [payees, setPayees] = useState(initialPayees)
  const [selected, setSelected] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState(currencies.includes('GBP') ? 'GBP' : currencies[0])
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [scheduledFor, setScheduledFor] = useState('')
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [adding, setAdding] = useState(false)
  const [kind, setKind] = useState<'company' | 'individual'>('company')
  const [name, setName] = useState('')
  const [payeeCurrency, setPayeeCurrency] = useState('GBP')
  const [sortCode, setSortCode] = useState('')
  const [accountNo, setAccountNo] = useState('')
  const [iban, setIban] = useState('')
  const [bic, setBic] = useState('')
  const [savingPayee, setSavingPayee] = useState(false)

  const payee = useMemo(() => payees.find((p) => payeeKey(p) === selected) ?? null, [payees, selected])

  function choosePayee(key: string) {
    setSelected(key)
    const next = payees.find((p) => payeeKey(p) === key)
    if (next?.currency && currencies.includes(next.currency)) setCurrency(next.currency)
  }

  async function savePayee() {
    setSavingPayee(true)
    try {
      const data = await send('/api/bank/payees', 'POST', {
        kind,
        name,
        currency: payeeCurrency,
        sort_code: sortCode,
        account_no: accountNo,
        iban,
        bic,
      })
      const created = data?.payees ?? []
      if (created.length === 0) return
      setPayees((prev) => [...prev, ...created].sort((a, b) => a.name.localeCompare(b.name)))
      setSelected(payeeKey(created[0]))
      if (created[0].currency && currencies.includes(created[0].currency)) setCurrency(created[0].currency)
      setAdding(false)
      setName('')
      setSortCode('')
      setAccountNo('')
      setIban('')
      setBic('')
      toast.success('Payee saved in Revolut.')
    } finally {
      setSavingPayee(false)
    }
  }

  async function queue() {
    if (!payee) {
      toast.error('Choose who to pay.')
      return
    }
    setSaving(true)
    try {
      const data = await send('/api/bank/payments', 'POST', {
        counterparty_id: payee.counterparty_id,
        counterparty_account_id: payee.account_id,
        payee_name: payee.name,
        amount: Number(amount),
        currency,
        reference,
        note,
        scheduled_for: scheduledFor,
      })
      if (!data) return
      toast.success('Draft created. Approve it in the Revolut app to send it.')
      setAmount('')
      setReference('')
      setNote('')
      setScheduledFor('')
      router.refresh()
    } finally {
      setSaving(false)
    }
  }

  async function rowAction(id: string, method: 'PATCH' | 'DELETE', done: string) {
    setBusyId(id)
    try {
      const data = await send(`/api/bank/payments/${id}`, method)
      if (!data) return
      toast.success(done)
      router.refresh()
    } finally {
      setBusyId(null)
    }
  }

  if (!configured) {
    return (
      <div className="os-card p-6 text-sm text-[color:var(--text-2)]">
        Revolut is not connected yet. Add the API key in Vercel, then sync from{' '}
        <Link href="/settings/banking" className="text-[color:var(--accent-strong)]">
          Settings
        </Link>
        .
      </div>
    )
  }

  const ukPayee = payeeCurrency === 'GBP'

  return (
    <div className="space-y-6">
      <div className="os-card space-y-4 p-6">
        <h2 className="text-base font-semibold text-[color:var(--text)]">New payment</h2>
        {payeeError ? (
          <p className="rounded-card border border-[color:var(--border)] px-4 py-3 text-sm text-[var(--red-strong)]">{payeeError}</p>
        ) : null}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="block space-y-1.5 md:col-span-2">
            <span className="os-label">Pay</span>
            <div className="flex flex-wrap gap-2">
              <select value={selected} onChange={(e) => choosePayee(e.target.value)} className="os-select min-w-0 flex-1 px-3 py-2 text-sm">
                <option value="">{payees.length ? 'Choose a payee' : 'No payees saved in Revolut yet'}</option>
                {payees.map((p) => (
                  <option key={payeeKey(p)} value={payeeKey(p)}>
                    {p.name}
                    {p.currency ? ` (${p.currency}${p.hint ? `, ${p.hint}` : ''})` : p.hint ? ` (${p.hint})` : ''}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => setAdding((v) => !v)} className="btn btn-ghost">
                {adding ? 'Close' : 'New payee'}
              </button>
            </div>
          </label>

          {adding ? (
            <div className="space-y-4 rounded-card border border-[color:var(--border)] p-4 md:col-span-2">
              <p className="text-sm text-[color:var(--text-2)]">
                Saved in Revolut as a counterparty. The bank details are sent to Revolut and not kept in Trailhead OS.
              </p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <label className="block space-y-1.5">
                  <span className="os-label">Type</span>
                  <select value={kind} onChange={(e) => setKind(e.target.value as 'company' | 'individual')} className="os-select w-full px-3 py-2 text-sm">
                    <option value="company">Company</option>
                    <option value="individual">Individual</option>
                  </select>
                </label>
                <label className="block space-y-1.5">
                  <span className="os-label">{kind === 'company' ? 'Company name' : 'Full name'}</span>
                  <input value={name} onChange={(e) => setName(e.target.value)} className="os-input w-full px-3 py-2 text-sm" />
                </label>
                <label className="block space-y-1.5">
                  <span className="os-label">Currency</span>
                  <select value={payeeCurrency} onChange={(e) => setPayeeCurrency(e.target.value)} className="os-select w-full px-3 py-2 text-sm">
                    <option value="GBP">GBP</option>
                    <option value="EUR">EUR</option>
                    <option value="USD">USD</option>
                  </select>
                </label>
                {ukPayee ? (
                  <>
                    <label className="block space-y-1.5">
                      <span className="os-label">Sort code</span>
                      <input value={sortCode} onChange={(e) => setSortCode(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="00-00-00" className="os-input w-full px-3 py-2 text-sm" />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="os-label">Account number</span>
                      <input value={accountNo} onChange={(e) => setAccountNo(e.target.value)} inputMode="numeric" autoComplete="off" className="os-input w-full px-3 py-2 text-sm" />
                    </label>
                  </>
                ) : (
                  <>
                    <label className="block space-y-1.5">
                      <span className="os-label">IBAN</span>
                      <input value={iban} onChange={(e) => setIban(e.target.value)} autoComplete="off" className="os-input w-full px-3 py-2 text-sm" />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="os-label">BIC</span>
                      <input value={bic} onChange={(e) => setBic(e.target.value)} autoComplete="off" className="os-input w-full px-3 py-2 text-sm" />
                    </label>
                  </>
                )}
              </div>
              <button type="button" onClick={savePayee} disabled={savingPayee} className="btn btn-primary">
                {savingPayee ? 'Saving...' : 'Save payee'}
              </button>
            </div>
          ) : null}

          <label className="block space-y-1.5">
            <span className="os-label">Amount</span>
            <div className="flex gap-2">
              <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min="0" step="0.01" inputMode="decimal" className="os-input min-w-0 flex-1 px-3 py-2 text-sm" />
              <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="os-select px-3 py-2 text-sm" aria-label="Currency">
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </label>
          <label className="block space-y-1.5">
            <span className="os-label">Reference (the payee sees this)</span>
            <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} className="os-input w-full px-3 py-2 text-sm" />
          </label>
          <label className="block space-y-1.5">
            <span className="os-label">Pay on (optional)</span>
            <input value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} type="date" className="os-input w-full px-3 py-2 text-sm" />
          </label>
          <label className="block space-y-1.5">
            <span className="os-label">Note for you (optional)</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} className="os-input w-full px-3 py-2 text-sm" />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={queue} disabled={saving || !payee || !amount || !reference.trim()} className="btn btn-primary">
            {saving ? 'Creating draft...' : 'Create draft in Revolut'}
          </button>
          <p className="text-xs text-[color:var(--text-3)]">No money moves until you approve the draft in the Revolut app.</p>
        </div>
      </div>

      <div className="os-card p-6">
        <h2 className="mb-4 text-base font-semibold text-[color:var(--text)]">Queued and recent</h2>
        {paymentsError ? (
          <p className="text-sm text-[var(--red-strong)]">{paymentsError}</p>
        ) : payments.length === 0 ? (
          <div className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-10 text-center text-sm text-[color:var(--text-3)]">
            No payments yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="text-left">
                <tr>
                  <th className="os-label pb-3">Created</th>
                  <th className="os-label pb-3">Payee</th>
                  <th className="os-label pb-3 text-right">Amount</th>
                  <th className="os-label pb-3">Status</th>
                  <th className="os-label pb-3" />
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const open = p.status === 'awaiting_approval' || p.status === 'processing'
                  return (
                    <tr key={p.id} className="border-t border-[color:var(--border)] align-top">
                      <td className="whitespace-nowrap py-4 pr-4 text-[color:var(--text-2)]">{dateFmt.format(new Date(p.created_at))}</td>
                      <td className="py-4 pr-4">
                        <p className="font-medium text-[color:var(--text)]">{p.payee_name}</p>
                        <p className="text-xs text-[color:var(--text-3)]">
                          {p.reference}
                          {p.note ? ` · ${p.note}` : ''}
                        </p>
                      </td>
                      <td className="whitespace-nowrap py-4 pr-4 text-right font-medium text-[color:var(--text)]">
                        {formatCurrencyWithCode(p.amount, p.currency)}
                      </td>
                      <td className="py-4 pr-4">
                        <p className={`font-medium ${STATUS[p.status].tone}`}>{STATUS[p.status].label}</p>
                        {p.scheduled_for && open ? (
                          <p className="text-xs text-[color:var(--text-3)]">Scheduled for {dateFmt.format(new Date(`${p.scheduled_for}T12:00:00Z`))}</p>
                        ) : null}
                        {p.status_detail ? <p className="text-xs text-[color:var(--text-3)]">{p.status_detail}</p> : null}
                      </td>
                      <td className="py-4">
                        {open ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            <button type="button" disabled={busyId === p.id} onClick={() => rowAction(p.id, 'PATCH', 'Status updated.')} className="btn btn-ghost">
                              Check status
                            </button>
                            {p.status === 'awaiting_approval' ? (
                              <button type="button" disabled={busyId === p.id} onClick={() => rowAction(p.id, 'DELETE', 'Draft cancelled.')} className="btn btn-ghost">
                                Cancel
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
