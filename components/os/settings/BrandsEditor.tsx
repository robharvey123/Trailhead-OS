'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { deleteBrand, saveBrand } from '@/app/(os)/settings/booking/actions'
import type { BrandRow } from '@/lib/booking/types'

function BrandForm({ brand, inUse }: { brand: BrandRow | null; inUse: number }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [armed, setArmed] = useState(false)
  const [pending, start] = useTransition()

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    setError(null)
    start(async () => {
      const res = await saveBrand(data)
      if (res.error) return setError(res.error)
      setSaved(true)
      if (!brand) form.reset()
      router.refresh()
    })
  }

  function remove() {
    if (!brand) return
    if (!armed) return setArmed(true)
    start(async () => {
      const res = await deleteBrand(brand.key)
      if (res.error) setError(res.error)
      else router.refresh()
    })
  }

  return (
    <form onSubmit={submit} onInput={() => setSaved(false)} className="grid gap-2 border-b border-[var(--border)] py-3 last:border-b-0">
      {brand ? <input type="hidden" name="key" value={brand.key} /> : null}
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.2fr)_auto] sm:items-end">
        <label className="grid min-w-0 gap-1">
          <span className="os-label">{brand ? 'Brand' : 'New brand'}</span>
          <input name="name" required maxLength={80} defaultValue={brand?.name ?? ''} placeholder="MVP Golf" className="os-input w-full min-w-0" />
        </label>
        <label className="grid min-w-0 gap-1">
          <span className="os-label">Link name</span>
          <input name="link" maxLength={40} defaultValue={brand?.link ?? ''} placeholder="mvp-golf" className="os-input w-full min-w-0" />
        </label>
        <label className="grid min-w-0 gap-1">
          <span className="os-label">Website</span>
          <input name="site_url" maxLength={200} defaultValue={brand?.site_url ?? ''} placeholder="https://mvpgolf.app" className="os-input w-full min-w-0" />
        </label>
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>{pending ? 'Saving…' : brand ? 'Save' : 'Add'}</button>
          {brand ? (
            <button
              type="button"
              className={armed ? 'btn btn-danger btn-sm' : 'btn btn-text btn-sm'}
              disabled={pending || inUse > 0}
              title={inUse > 0 ? `${inUse} call${inUse === 1 ? '' : 's'} use this brand` : undefined}
              onBlur={() => setArmed(false)}
              onClick={remove}
            >
              {armed ? 'Delete for good' : 'Delete'}
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className="m-0 text-xs text-[var(--red-strong)]">{error}</p> : saved ? <p className="m-0 text-xs text-[var(--green-strong)]">Saved</p> : null}
    </form>
  )
}

/** The brands calls can belong to. Each gets a ?for= link and is shown on the booking page. */
export default function BrandsEditor({ brands, usage }: { brands: BrandRow[]; usage: Record<string, number> }) {
  return (
    <div className="grid">
      {brands.map((b) => (
        <BrandForm key={b.key} brand={b} inUse={usage[b.key] ?? 0} />
      ))}
      <BrandForm key={`new-${brands.length}`} brand={null} inUse={0} />
    </div>
  )
}
