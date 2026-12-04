'use client'

import { VAT_CODES, VAT_CODE_LABELS, vatFromGross, type VatCode } from '@/lib/books/books'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import PageHeader from '@/components/ui/PageHeader'
import type {
  Account,
  Expense,
  ExpenseCategory,
  Workstream,
} from '@/lib/types'

const CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: 'travel', label: 'Travel' },
  { value: 'software', label: 'Software' },
  { value: 'equipment', label: 'Equipment' },
  { value: 'meals', label: 'Meals' },
  { value: 'subscriptions', label: 'Subscriptions' },
  { value: 'other', label: 'Other' },
]

function formatMoney(value: number) {
  return `£${value.toFixed(2)}`
}

export type ExpenseEngagementOption = { id: string; code: string | null; name: string; end_client_account_id: string | null }

export default function ExpenseForm({
  accounts,
  workstreams,
  engagements = [],
  initialExpense,
}: {
  accounts: Account[]
  workstreams: Workstream[]
  engagements?: ExpenseEngagementOption[]
  initialExpense?: Expense
}) {
  const router = useRouter()
  const isEdit = Boolean(initialExpense)

  const [date, setDate] = useState(
    initialExpense?.date ?? new Date().toISOString().slice(0, 10)
  )
  const [description, setDescription] = useState(initialExpense?.description ?? '')
  const [amount, setAmount] = useState(
    initialExpense ? String(initialExpense.amount) : ''
  )
  const [currency] = useState(initialExpense?.currency ?? 'GBP')
  const [category, setCategory] = useState<ExpenseCategory>(
    (initialExpense?.category as ExpenseCategory) ?? 'other'
  )
  const [workstreamId, setWorkstreamId] = useState(initialExpense?.workstream_id ?? '')
  const [accountId, setAccountId] = useState(initialExpense?.account_id ?? '')
  const [engagementId, setEngagementId] = useState(initialExpense?.engagement_id ?? '')
  const [billable, setBillable] = useState(initialExpense?.billable ?? false)
  const [taxDeductible, setTaxDeductible] = useState(initialExpense?.tax_deductible ?? true)
  const [notes, setNotes] = useState(initialExpense?.notes ?? '')
  const [vatCode, setVatCode] = useState<VatCode | ''>(initialExpense?.vat_code ?? '')
  const [vatAmount, setVatAmount] = useState(
    initialExpense?.vat_amount != null ? String(initialExpense.vat_amount) : ''
  )
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit() {
    setSaving(true)
    setError(null)

    const trimmedDescription = description.trim()
    if (!trimmedDescription) {
      setError('Description is required.')
      setSaving(false)
      return
    }

    const numAmount = Number(amount)
    if (!Number.isFinite(numAmount) || numAmount < 0) {
      setError('Enter a valid amount.')
      setSaving(false)
      return
    }

    try {
      const payload = {
        date,
        description: trimmedDescription,
        amount: numAmount,
        currency,
        category,
        workstream_id: workstreamId || null,
        account_id: accountId || null,
        engagement_id: engagementId || null,
        billable,
        tax_deductible: taxDeductible,
        notes: notes.trim() || null,
        // Left out when no VAT treatment is involved, so saving works before
        // the VAT columns exist.
        ...(vatCode
          ? { vat_code: vatCode, vat_amount: vatAmount === '' ? vatFromGross(numAmount, vatCode) : Number(vatAmount) }
          : initialExpense?.vat_code
            ? { vat_code: null }
            : {}),
      }

      let expenseId: string

      if (isEdit && initialExpense) {
        const res = await fetch(`/api/expenses/${initialExpense.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Failed to update expense')
        expenseId = data.expense.id
      } else {
        const res = await fetch('/api/expenses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Failed to create expense')
        expenseId = data.expense.id
      }

      // Upload receipt if a file was selected
      if (receiptFile) {
        const formData = new FormData()
        formData.append('file', receiptFile)

        const uploadRes = await fetch(`/api/expenses/${expenseId}/receipt`, {
          method: 'POST',
          body: formData,
        })

        if (!uploadRes.ok) {
          const uploadData = await uploadRes.json()
          console.error('Receipt upload failed:', uploadData.error)
        }
      }

      router.push(`/expenses/${expenseId}`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save expense')
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!initialExpense) return
    if (!confirm('Delete this expense? This cannot be undone.')) return

    setDeleting(true)
    setError(null)

    try {
      const res = await fetch(`/api/expenses/${initialExpense.id}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error || 'Failed to delete expense')
      }
      router.push('/expenses')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete expense')
      setDeleting(false)
    }
  }

  return (
    <div className="os-narrow">
      <PageHeader eyebrow="Finance" title={isEdit ? 'Edit expense' : 'Add expense'} />
      <div className="os-card space-y-6 p-6">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-2">
            <span className="field-label block">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="os-input w-full"
            />
          </label>

          <label className="space-y-2">
            <span className="field-label block">Category</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="os-select w-full"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2 md:col-span-2">
            <span className="field-label block">Description</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Train to London for client meeting"
              className="os-input w-full"
            />
          </label>

          <label className="space-y-2">
            <span className="field-label block">Amount (£)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="os-input w-full"
            />
          </label>

          <label className="space-y-2">
            <span className="field-label block">Currency</span>
            <input
              type="text"
              value={currency}
              disabled
              className="os-input w-full opacity-50"
            />
          </label>

          <label className="space-y-2">
            <span className="field-label block">VAT treatment</span>
            <select
              value={vatCode}
              onChange={(e) => {
                const next = e.target.value as VatCode | ''
                setVatCode(next)
                setVatAmount(next ? String(vatFromGross(Number(amount) || 0, next)) : '')
              }}
              className="os-select w-full"
            >
              <option value="">Not set</option>
              {VAT_CODES.map((code) => (
                <option key={code} value={code}>
                  {VAT_CODE_LABELS[code]}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2">
            <span className="field-label block">VAT in the amount (£)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={vatAmount}
              onChange={(e) => setVatAmount(e.target.value)}
              disabled={!vatCode || vatCode === 'reverse_charge'}
              placeholder="0.00"
              className="os-input w-full disabled:opacity-50"
            />
          </label>

          <label className="space-y-2">
            <span className="field-label block">Workstream</span>
            <select
              value={workstreamId}
              onChange={(e) => setWorkstreamId(e.target.value)}
              className="os-select w-full"
            >
              <option value="">No workstream</option>
              {workstreams.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2">
            <span className="field-label block">Account</span>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="os-select w-full"
            >
              <option value="">No account</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2">
            <span className="field-label block">Engagement</span>
            <select
              value={engagementId}
              onChange={(e) => {
                const id = e.target.value
                setEngagementId(id)
                const eng = engagements.find((x) => x.id === id)
                if (eng?.end_client_account_id && !accountId) setAccountId(eng.end_client_account_id)
              }}
              className="os-select w-full"
            >
              <option value="">No engagement</option>
              {engagements.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.code ? `${eng.code} · ${eng.name}` : eng.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2 md:col-span-2">
            <span className="field-label block">Notes</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Optional notes…"
              className="os-textarea w-full"
            />
          </label>

          <label className="space-y-2 md:col-span-2">
            <span className="field-label block">Receipt</span>
            <input
              type="file"
              accept="image/*,.pdf"
              onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
              className="os-input w-full file:mr-4 file:rounded-pill file:border-0 file:bg-[var(--surface-2)] file:px-4 file:py-2 file:text-sm file:font-medium file:text-[color:var(--text-2)]"
            />
            {initialExpense?.receipt_url && !receiptFile && (
              <a
                href={`/api/expenses/${initialExpense.id}/receipt`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-block text-sm text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]"
              >
                View existing receipt ↗
              </a>
            )}
          </label>
        </div>

        {/* Toggles */}
        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={billable}
              onChange={(e) => setBillable(e.target.checked)}
            />
            <span className="text-sm text-[color:var(--text-2)]">Billable to client</span>
          </label>

          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={taxDeductible}
              onChange={(e) => setTaxDeductible(e.target.checked)}
            />
            <span className="text-sm text-[color:var(--text-2)]">Tax deductible</span>
          </label>
        </div>

        {/* Summary */}
        {amount && Number(amount) > 0 && (
          <div className="os-card-inset rounded-card px-4 py-3">
            <p className="text-sm text-[color:var(--text-2)]">
              Amount: <span className="font-medium text-[color:var(--text)]">{formatMoney(Number(amount))}</span>
              {billable && (
                <span className="ml-3 rounded-pill border border-[color:var(--accent)] bg-[var(--accent-dim)] px-2 py-0.5 text-xs text-[color:var(--accent-strong)]">
                  Billable
                </span>
              )}
            </p>
          </div>
        )}

        {/* Error */}
        {error && (
          <p className="rounded-card border border-[color:var(--red)] bg-[var(--red-dim)] px-4 py-3 text-sm text-[color:var(--red-strong)]">
            {error}
          </p>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving || deleting}
            className="btn btn-primary"
          >
            {saving ? 'Saving…' : isEdit ? 'Update expense' : 'Save expense'}
          </button>

          <button
            type="button"
            onClick={() => router.back()}
            disabled={saving || deleting}
            className="btn btn-ghost"
          >
            Cancel
          </button>

          {isEdit && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving || deleting}
              className="btn btn-danger ml-auto"
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
