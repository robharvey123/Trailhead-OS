import { SIGNATURE_BOX } from '@/lib/contracts/signature'

/** A stored signature path, drawn as an inline SVG. Falls back to the typed name in a script face. */
export default function SignatureImage({ path, name, className = 'h-14 w-auto' }: { path: string | null; name: string; className?: string }) {
  if (!path) {
    return <span className="font-serif text-2xl italic text-[color:var(--text)]">{name}</span>
  }
  return (
    <svg viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`} className={className} role="img" aria-label={`Signature of ${name}`}>
      <path d={path} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
