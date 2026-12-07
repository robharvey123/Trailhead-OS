'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { formatCurrencyWithCode } from '@/lib/format'
import type { OpenInvoice } from '@/lib/revolut/match'
import { DEFAULT_EXPENSE_ACCOUNT, resolveExpenseAccount, type ExpenseAccountOption } from '@/lib/books/expense-accounts'
import ExpenseAccountSelect from '@/components/os/ExpenseAccountSelect'
import type { BankTransaction } from '@/lib/types'

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/London' })

function title(tx: BankTransaction): string {
  return tx.merchant_name ?? tx.description ?? tx.reference ?? (tx.direction === 'in' ? 'Money in' : 'Money out')
}

type ExplainAccount = { code: string; name: string }
type OpenBill = { id: string; label: string; currency: string; outstanding: number; dueDate: string }

/** Pay a supplier bill entered in Books: the line goes to Trade creditors. */
function BillControl({ tx, bills, busy, act }: { tx: BankTransaction; bills: OpenBill[]; busy: boolean; act: Parameters<typeof Row>[0]['act'] }) {
  // Same currency first, and an exact amount match first of all.
  const options = [...bills].sort((a, b) => {
    const score = (x: OpenBill) => (x.currency === tx.currency ? (Math.abs(x.outstanding - tx.amount) < 0.005 ? 0 : 1) : 2)
    return score(a) - score(b) || a.dueDate.localeCompare(b.dueDate)
  })
  const exact = options.find((b) => b.currency === tx.currency && Math.abs(b.outstanding - tx.amount) < 0.005)
  const [billId, setBillId] = useState(exact?.id ?? '')
  if (bills.length === 0) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select value={billId} onChange={(e) => setBillId(e.target.value)} className="os-select px-3 py-2 text-sm" aria-label="Bill">
        <option value="">Or pay a bill</option>
        {options.map((b) => (
          <option key={b.id} value={b.id}>
            {b.label} ({formatCurrencyWithCode(b.outstanding, b.currency)} due)
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={busy || !billId}
        onClick={() => act(tx.id, { action: 'bill', bill_id: billId }, 'Recorded against the bill.')}
        className="btn btn-ghost"
      >
        Pay bill
      </button>
    </div>
  )
}

/** Explain a line straight to a ledger account: director's loan, transfer, tax and the like. */
function ExplainControl({ tx, accounts, busy, act }: { tx: BankTransaction; accounts: ExplainAccount[]; busy: boolean; act: Parameters<typeof Row>[0]['act'] }) {
  const [code, setCode] = useState('')
  if (accounts.length === 0) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select value={code} onChange={(e) => setCode(e.target.value)} className="os-select px-3 py-2 text-sm" aria-label="Account">
        <option value="">Or explain to an account</option>
        {accounts.map((a) => (
          <option key={a.code} value={a.code}>
            {a.code} {a.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={busy || !code}
        onClick={() => act(tx.id, { action: 'explain', ledger_account_code: code }, 'Explained.')}
        className="btn btn-ghost"
      >
        Explain
      </button>
    </div>
  )
}

function Row({
  tx,
  openInvoices,
  invoiceNumbers,
  explainAccounts,
  expenseAccounts,
  openBills,
  billLabels,
  busy,
  act,
}: {
  tx: BankTransaction
  openInvoices: OpenInvoice[]
  invoiceNumbers: Record<string, string>
  explainAccounts: ExplainAccount[]
  expenseAccounts: ExpenseAccountOption[]
  openBills: OpenBill[]
  billLabels: Record<string, string>
  busy: boolean
  act: (id: string, body: Record<string, unknown>, done: string) => Promise<{ expense_id?: string } | null>
}) {
  const candidates = openInvoices.filter((i) => i.currency === tx.currency)
  const [accountCode, setAccountCode] = useState(
    tx.suggested_account_code ?? resolveExpenseAccount(tx.suggested_category) ?? DEFAULT_EXPENSE_ACCOUNT
  )
  const [billable, setBillable] = useState(false)
  const [invoiceId, setInvoiceId] = useState(
    tx.suggested_invoice_id && candidates.some((i) => i.id === tx.suggested_invoice_id) ? tx.suggested_invoice_id : ''
  )
  const pending = tx.state !== 'completed'
  const bank = tx.provider && tx.provider !== 'revolut' ? tx.provider.charAt(0).toUpperCase() + tx.provider.slice(1) : null
  const sub = [bank, tx.reference && tx.reference !== title(tx) ? tx.reference : null, tx.merchant_name && tx.description !== tx.merchant_name ? tx.description : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <tr className="border-t border-[color:var(--border)] align-top">
      <td className="whitespace-nowrap py-4 pr-4 text-[color:var(--text-2)]">{dateFmt.format(new Date(tx.completed_at ?? tx.occurred_at))}</td>
      <td className="py-4 pr-4">
        <p className="font-medium text-[color:var(--text)]">{title(tx)}</p>
        {sub ? <p className="text-xs text-[color:var(--text-3)]">{sub}</p> : null}
        {pending ? <p className="text-xs text-[var(--amber-strong)]">Pending</p> : null}
        {tx.has_receipt || tx.revolut_category || tx.tax_rate_percent != null ? (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-[color:var(--text-3)]">
            {tx.has_receipt ? (
              <a
                href={`/api/bank/transactions/${tx.id}/receipt`}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]"
              >
                Receipt
              </a>
            ) : null}
            {tx.revolut_category ? <span>{tx.revolut_category}</span> : null}
            {tx.tax_rate_percent != null ? <span>VAT {tx.tax_rate_percent}%</span> : null}
          </p>
        ) : null}
        {tx.review_status === 'new' && tx.direction === 'in' && tx.review_note ? (
          <p className="text-xs text-[color:var(--text-3)]">{tx.review_note}</p>
        ) : null}
      </td>
      <td className={`whitespace-nowrap py-4 pr-4 text-right font-medium ${tx.direction === 'in' ? 'text-[var(--emerald-strong)]' : 'text-[color:var(--text)]'}`}>
        {tx.direction === 'in' ? '+' : '-'}
        {formatCurrencyWithCode(tx.amount, tx.currency)}
        {tx.bill_currency && tx.bill_currency !== tx.currency && tx.bill_amount != null ? (
          <p className="text-xs font-normal text-[color:var(--text-3)]">{formatCurrencyWithCode(tx.bill_amount, tx.bill_currency)}</p>
        ) : null}
      </td>
      <td className="py-4">
        {tx.review_status === 'matched' && tx.invoice_id ? (
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/invoicing/${tx.invoice_id}`} className="text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]">
              Paid {invoiceNumbers[tx.invoice_id] ?? 'invoice'}
            </Link>
            <button
              type="button"
              disabled={busy}
              title="Removes the payment from the invoice and moves this line back to review."
              onClick={() => act(tx.id, { action: 'unmatch' }, 'Unmatched. The payment was removed from the invoice.')}
              className="btn btn-ghost"
            >
              Unmatch
            </button>
          </div>
        ) : tx.review_status === 'expensed' && tx.expense_id ? (
          <Link href={`/expenses/${tx.expense_id}`} className="text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]">
            View expense
          </Link>
        ) : tx.review_status === 'explained' ? (
          <div className="flex flex-wrap items-center gap-2">
            {tx.bill_id ? (
              <Link href={`/books/bills#${tx.bill_id}`} className="text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]">
                Paid bill {billLabels[tx.bill_id] ?? ''}
              </Link>
            ) : (
              <Link href={`/books/accounts/${tx.ledger_account_code ?? ''}`} className="text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]">
                {tx.ledger_account_code} {explainAccounts.find((a) => a.code === tx.ledger_account_code)?.name ?? 'Explained'}
              </Link>
            )}
            <button type="button" disabled={busy} onClick={() => act(tx.id, { action: 'reopen' }, 'Moved back to review.')} className="btn btn-ghost">
              Undo
            </button>
          </div>
        ) : tx.review_status === 'ignored' ? (
          <button type="button" disabled={busy} onClick={() => act(tx.id, { action: 'reopen' }, 'Moved back to review.')} className="btn btn-ghost">
            Reopen
          </button>
        ) : tx.direction === 'out' ? (
          <div className="flex flex-wrap items-center gap-2">
            <ExpenseAccountSelect
              options={expenseAccounts}
              value={accountCode}
              onChange={setAccountCode}
              className="os-select max-w-[14rem] px-3 py-2 text-sm"
            />
            <label className="flex items-center gap-1.5 text-xs text-[color:var(--text-2)]">
              <input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} />
              Billable
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const res = await act(tx.id, { action: 'expense', ledger_account_code: accountCode, billable }, 'Added to expenses.')
                if (res?.expense_id) {
                  toast('Attach the receipt?', { action: { label: 'Open expense', onClick: () => window.location.assign(`/expenses/${res.expense_id}`) } })
                }
              }}
              className="btn btn-primary"
            >
              Add as expense
            </button>
            <button type="button" disabled={busy} onClick={() => act(tx.id, { action: 'ignore' }, 'Dismissed.')} className="btn btn-ghost">
              Dismiss
            </button>
            <BillControl tx={tx} bills={openBills} busy={busy} act={act} />
            <ExplainControl tx={tx} accounts={explainAccounts} busy={busy} act={act} />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className="os-select px-3 py-2 text-sm" aria-label="Invoice">
              <option value="">{candidates.length ? 'Choose invoice' : `No open ${tx.currency} invoices`}</option>
              {candidates.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoice_number} ({formatCurrencyWithCode(i.balance, i.currency)} due)
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || !invoiceId || pending}
              onClick={() => act(tx.id, { action: 'match', invoice_id: invoiceId }, 'Payment recorded on the invoice.')}
              className="btn btn-primary"
            >
              Match
            </button>
            <button type="button" disabled={busy} onClick={() => act(tx.id, { action: 'ignore' }, 'Dismissed.')} className="btn btn-ghost">
              Dismiss
            </button>
            <ExplainControl tx={tx} accounts={explainAccounts} busy={busy} act={act} />
          </div>
        )}
      </td>
    </tr>
  )
}

export default function BankFeedClient({
  transactions,
  openInvoices,
  invoiceNumbers,
  configured,
  explainAccounts = [],
  expenseAccounts = [],
  openBills = [],
  billLabels = {},
}: {
  transactions: BankTransaction[]
  openInvoices: OpenInvoice[]
  invoiceNumbers: Record<string, string>
  configured: boolean
  /** Ledger accounts a line can be explained to. Empty until the ledger migration is run. */
  explainAccounts?: ExplainAccount[]
  /** Accounts a cost can be coded to. */
  expenseAccounts?: ExpenseAccountOption[]
  /** Unpaid supplier bills. Empty until the bills migration is run. */
  openBills?: OpenBill[]
  billLabels?: Record<string, string>
}) {
  const router = useRouter()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)

  async function act(id: string, body: Record<string, unknown>, done: string) {
    setBusyId(id)
    try {
      const res = await fetch(`/api/bank/transactions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; expense_id?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'Something went wrong')
        return null
      }
      toast.success(done)
      router.refresh()
      return data
    } finally {
      setBusyId(null)
    }
  }

  async function sync() {
    setSyncing(true)
    try {
      const res = await fetch('/api/bank/sync', { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        transactions?: number
        matched?: number
        receipts?: number
        receiptsNote?: string | null
      }
      if (!res.ok) toast.error(data.error ?? 'Sync failed')
      else {
        toast.success(
          `Synced ${data.transactions ?? 0} transactions${data.matched ? `, ${data.matched} matched to invoices` : ''}${data.receipts ? `, ${data.receipts} receipt${data.receipts === 1 ? '' : 's'} added` : ''}.`
        )
        if (data.receiptsNote) toast.message(data.receiptsNote)
        router.refresh()
      }
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="os-card p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="text-sm text-[color:var(--text-2)]">
          {transactions.length} transaction{transactions.length === 1 ? '' : 's'}
        </p>
        {configured ? (
          <button type="button" onClick={sync} disabled={syncing} className="btn btn-ghost">
            {syncing ? 'Syncing...' : 'Sync now'}
          </button>
        ) : (
          <Link href="/settings/banking" className="btn btn-ghost">
            Connect Revolut
          </Link>
        )}
      </div>
      {transactions.length === 0 ? (
        <div className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-10 text-center text-sm text-[color:var(--text-3)]">
          {configured ? 'Nothing here.' : 'Revolut is not connected yet. Add the API key in Vercel, then sync from Settings.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left">
              <tr>
                <th className="os-label pb-3">Date</th>
                <th className="os-label pb-3">Transaction</th>
                <th className="os-label pb-3 text-right">Amount</th>
                <th className="os-label pb-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <Row
                  key={tx.id}
                  tx={tx}
                  openInvoices={openInvoices}
                  invoiceNumbers={invoiceNumbers}
                  explainAccounts={explainAccounts}
                  expenseAccounts={expenseAccounts}
                  openBills={openBills}
                  billLabels={billLabels}
                  busy={busyId === tx.id}
                  act={act}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
