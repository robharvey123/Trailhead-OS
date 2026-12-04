'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { VAT_CODES, VAT_CODE_LABELS, type VatCode } from '@/lib/books/books'
import { formatMoney } from '@/lib/money'

export interface BooksSaleRow {
  id: string
  number: string
  date: string
  customer: string
  netGbp: number
  workstreamId: string | null
  /** Set on the invoice. Null means worked out automatically. */
  vatCode: VatCode | null
  inferredCode: VatCode
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** Invoices behind the P&L, with the category and VAT treatment editable in
 * place. Sent and paid invoices are locked on the edit page, but these two
 * fields only affect the books, never what the client sees. */
export default function BooksSalesTable({
  rows,
  workstreams,
  vatReady,
}: {
  rows: BooksSaleRow[]
  workstreams: Array<{ id: string; label: string }>
  vatReady: boolean
}) {
  const router = useRouter()
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function save(id: string, patch: Record<string, string | null>) {
    setSaving(id)
    setError(null)
    try {
      const res = await fetch(`/api/invoices/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error || 'Could not save')
      }
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setSaving(null)
    }
  }

  if (rows.length === 0) {
    return <p className="text-sm text-[color:var(--text-3)]">No invoices in this period.</p>
  }

  return (
    <div className="space-y-3">
      {error ? <p className="text-sm text-[var(--red-strong)]">{error}</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[color:var(--text-3)]">
              <th className="py-2 pr-4 font-medium">Date</th>
              <th className="py-2 pr-4 font-medium">Invoice</th>
              <th className="py-2 pr-4 font-medium">Customer</th>
              <th className="py-2 pr-4 text-right font-medium">Net</th>
              <th className="py-2 pr-4 font-medium">Category</th>
              {vatReady ? <th className="py-2 font-medium">VAT treatment</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-[color:var(--border)]">
                <td className="whitespace-nowrap py-2 pr-4 text-[color:var(--text-2)]">
                  {dateFmt.format(new Date(`${row.date}T00:00:00Z`))}
                </td>
                <td className="py-2 pr-4">
                  <Link href={`/invoicing/${row.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                    {row.number}
                  </Link>
                </td>
                <td className="py-2 pr-4 text-[color:var(--text-2)]">{row.customer}</td>
                <td className="py-2 pr-4 text-right tabular-nums text-[color:var(--text)]">{formatMoney(row.netGbp)}</td>
                <td className="py-2 pr-4">
                  <select
                    aria-label={`Category for ${row.number}`}
                    value={row.workstreamId ?? ''}
                    disabled={saving === row.id}
                    onChange={(e) => save(row.id, { workstream_id: e.target.value || null })}
                    className={`os-select w-full min-w-40 ${row.workstreamId ? '' : 'border-[var(--amber-strong)]'}`}
                  >
                    <option value="">Unassigned</option>
                    {workstreams.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label}
                      </option>
                    ))}
                  </select>
                </td>
                {vatReady ? (
                  <td className="py-2">
                    <select
                      aria-label={`VAT treatment for ${row.number}`}
                      value={row.vatCode ?? ''}
                      disabled={saving === row.id}
                      onChange={(e) => save(row.id, { vat_code: e.target.value || null })}
                      className="os-select w-full min-w-48"
                    >
                      <option value="">Automatic: {VAT_CODE_LABELS[row.inferredCode]}</option>
                      {VAT_CODES.map((code) => (
                        <option key={code} value={code}>
                          {VAT_CODE_LABELS[code]}
                        </option>
                      ))}
                    </select>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
