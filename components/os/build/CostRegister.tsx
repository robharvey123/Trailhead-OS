'use client'

import { useState } from 'react'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import { formatMoney as money, type StackService } from '@/lib/build/core'
import { ResultLine, useBuildAction, type BuildActionResult } from './useBuildAction'


function ServiceForm({ service, onDone, save }: { service: StackService | null; onDone: () => void; save: (fd: FormData) => Promise<BuildActionResult> }) {
  const { pending, result, run } = useBuildAction()
  return (
    <form
      className="grid gap-3 border-t border-[var(--border)] bg-[var(--surface-2)] px-5 py-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        run(() => save(fd), (r) => r.ok && onDone())
      }}
    >
      {service ? <input type="hidden" name="id" value={service.id} /> : null}
      <label className="text-sm">
        <span className="field-label block">Service</span>
        <input name="name" defaultValue={service?.name ?? ''} className="os-input mt-1.5 w-full" required />
      </label>
      <label className="text-sm">
        <span className="field-label block">Category</span>
        <input name="category" defaultValue={service?.category ?? ''} className="os-input mt-1.5 w-full" placeholder="Hosting" />
      </label>
      <label className="text-sm">
        <span className="field-label block">Plan</span>
        <input name="plan" defaultValue={service?.plan ?? ''} className="os-input mt-1.5 w-full" placeholder="Pro" />
      </label>
      <div className="grid grid-cols-[1fr_90px] gap-2 text-sm">
        <label>
          <span className="field-label block">Per month</span>
          <input name="monthly_cost" inputMode="decimal" defaultValue={service?.monthly_cost ?? ''} className="os-input mt-1.5 w-full" placeholder="Blank if unknown" />
        </label>
        <label>
          <span className="field-label block">Currency</span>
          <select name="currency" defaultValue={service?.currency ?? 'GBP'} className="os-input mt-1.5 w-full">
            <option>GBP</option>
            <option>USD</option>
            <option>EUR</option>
          </select>
        </label>
      </div>
      <label className="text-sm sm:col-span-2">
        <span className="field-label block">Billing link</span>
        <input name="billing_url" type="url" defaultValue={service?.billing_url ?? ''} className="os-input mt-1.5 w-full" placeholder="https://" />
      </label>
      <label className="text-sm">
        <span className="field-label block">Renews</span>
        <input name="renews_on" type="date" defaultValue={service?.renews_on ?? ''} className="os-input mt-1.5 w-full" />
      </label>
      <label className="text-sm">
        <span className="field-label block">Notes</span>
        <input name="notes" defaultValue={service?.notes ?? ''} className="os-input mt-1.5 w-full" />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
        <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
          {pending ? 'Saving...' : 'Save'}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onDone}>
          Cancel
        </button>
        <ResultLine result={result} />
      </div>
    </form>
  )
}

export default function CostRegister({
  services,
  save,
  remove,
}: {
  services: StackService[]
  save: (fd: FormData) => Promise<BuildActionResult>
  remove: (id: string) => Promise<BuildActionResult>
}) {
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [deleting, setDeleting] = useState<StackService | null>(null)
  const del = useBuildAction()
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>Service</th>
              <th>Plan</th>
              <th className="text-right">Per month</th>
              <th>Renews</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {services.map((s) =>
              editing === s.id ? (
                <tr key={s.id}>
                  <td colSpan={5} className="!p-0">
                    <ServiceForm service={s} save={save} onDone={() => setEditing(null)} />
                  </td>
                </tr>
              ) : (
                <tr key={s.id}>
                  <td className="text-sm">
                    <span className="font-semibold">{s.billing_url ? <a href={s.billing_url} target="_blank" rel="noreferrer">{s.name}</a> : s.name}</span>
                    <span className="block text-xs text-[color:var(--text-3)]">{s.category}{s.notes ? ` · ${s.notes}` : ''}</span>
                  </td>
                  <td className="text-sm">{s.plan ?? <span className="text-[color:var(--text-3)]">Not set</span>}</td>
                  <td className="td-num">{s.monthly_cost === null ? <span className="text-[color:var(--text-3)]">Unknown</span> : money(Number(s.monthly_cost), s.currency)}</td>
                  <td className="td-num whitespace-nowrap">{s.renews_on ? new Date(s.renews_on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</td>
                  <td className="whitespace-nowrap text-right">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(s.id)}>
                      Edit
                    </button>{' '}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleting(s)}>
                      Remove
                    </button>
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>
      {editing === 'new' ? (
        <ServiceForm service={null} save={save} onDone={() => setEditing(null)} />
      ) : (
        <div className="flex items-center gap-3 px-5 py-3 sm:px-6">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing('new')}>
            Add service
          </button>
          <ResultLine result={del.result} />
        </div>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Remove ${deleting?.name ?? 'service'}?`}
        description="Takes it off the running-costs list. It does not cancel anything with the provider."
        confirmLabel="Remove"
        loading={del.pending}
        onConfirm={() => deleting && del.run(() => remove(deleting.id), () => setDeleting(null))}
      />
    </div>
  )
}
