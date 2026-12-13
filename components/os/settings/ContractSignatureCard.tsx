'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { saveContractSignature } from '@/app/(os)/settings/contracts/actions'
import SignatureImage from '@/components/contracts/SignatureImage'
import SignaturePad from '@/components/contracts/SignaturePad'

/** Rob's name, title and drawn signature, applied to every agreement issued. */
export default function ContractSignatureCard({ name, title, svg }: { name: string; title: string; svg: string | null }) {
  const router = useRouter()
  const [signatory, setSignatory] = useState(name)
  const [role, setRole] = useState(title)
  const [drawing, setDrawing] = useState(!svg)
  const [path, setPath] = useState<string | null>(svg)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, start] = useTransition()

  const dirty = signatory !== name || role !== title || path !== svg

  function save() {
    setError(null)
    start(async () => {
      const result = await saveContractSignature({ signatory_name: signatory, signatory_title: role, signature_svg: path })
      if (result.error) {
        setError(result.error)
        return
      }
      setSaved(true)
      setDrawing(false)
      router.refresh()
    })
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="block text-sm">
          <span className="field-label block">Signs as</span>
          <input value={signatory} onChange={(e) => (setSignatory(e.target.value), setSaved(false))} className="os-input mt-1.5 w-full" maxLength={120} />
        </label>
        <label className="block text-sm">
          <span className="field-label block">Title</span>
          <input value={role} onChange={(e) => (setRole(e.target.value), setSaved(false))} className="os-input mt-1.5 w-full" maxLength={120} />
        </label>
      </div>

      {drawing ? (
        <SignaturePad onChange={(p) => (setPath(p), setSaved(false))} label="Draw your signature" />
      ) : (
        <div>
          <span className="field-label block">Signature</span>
          <div className="mt-1.5 flex items-center justify-between gap-3 rounded-control border border-[color:var(--border)] bg-white px-4 py-2 text-[#0f172a]">
            <SignatureImage path={path} name={signatory} className="h-16 w-auto" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setDrawing(true), setPath(null))}>
              Redraw
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[color:var(--border)] pt-4">
        {error ? <p className="mr-auto text-sm text-[color:var(--red-strong)]">{error}</p> : saved && !dirty ? <p className="mr-auto text-sm text-[color:var(--text-3)]">Saved</p> : null}
        <button type="button" className="btn btn-primary btn-sm" disabled={!dirty || pending} onClick={save}>
          {pending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  )
}
