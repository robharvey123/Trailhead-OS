'use client'

import { useEffect, useRef, useState } from 'react'
import { SIGNATURE_BOX, cleanSignaturePath, strokesToPath } from '@/lib/contracts/signature'

type Point = { x: number; y: number }

/**
 * Draw a signature with a finger, stylus or mouse. Reports compact SVG path
 * data in the shared 600 x 200 box (or null while empty or too short).
 * Pointer events cover touch and mouse; touch-action none stops the page
 * scrolling while signing on a phone.
 */
export default function SignaturePad({
  onChange,
  label = 'Draw your signature',
  initialPath = null,
}: {
  onChange: (path: string | null) => void
  label?: string
  initialPath?: string | null
}) {
  const svgRef = useRef<SVGSVGElement>(null)
  const strokes = useRef<Point[][]>([])
  const drawing = useRef(false)
  const [path, setPath] = useState<string>(initialPath ?? '')

  useEffect(() => {
    if (initialPath) onChange(cleanSignaturePath(initialPath))
    // Only on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toBox(event: React.PointerEvent): Point {
    const rect = svgRef.current!.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) / rect.width) * SIGNATURE_BOX.width,
      y: ((event.clientY - rect.top) / rect.height) * SIGNATURE_BOX.height,
    }
  }

  function redraw(final: boolean) {
    const next = strokesToPath(strokes.current)
    setPath(next)
    if (final) onChange(cleanSignaturePath(next))
  }

  function down(event: React.PointerEvent<SVGSVGElement>) {
    event.preventDefault()
    svgRef.current?.setPointerCapture(event.pointerId)
    drawing.current = true
    if (initialPath && strokes.current.length === 0 && path === initialPath) setPath('')
    strokes.current.push([toBox(event)])
    redraw(false)
  }

  function move(event: React.PointerEvent<SVGSVGElement>) {
    if (!drawing.current) return
    event.preventDefault()
    const stroke = strokes.current[strokes.current.length - 1]
    stroke?.push(toBox(event))
    redraw(false)
  }

  function up() {
    if (!drawing.current) return
    drawing.current = false
    redraw(true)
  }

  function clear() {
    strokes.current = []
    setPath('')
    onChange(null)
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-medium text-[color:var(--text)]">{label}</span>
        <button type="button" onClick={clear} className="text-sm font-medium text-[color:var(--accent-strong,var(--accent))] underline-offset-2 hover:underline">
          Clear
        </button>
      </div>
      <div className="relative rounded-[var(--radius-control,10px)] border border-dashed border-[color:var(--border-light,var(--border))] bg-white">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`}
          className="block aspect-[3/1] w-full cursor-crosshair touch-none select-none text-[#0f172a]"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={up}
          role="img"
          aria-label={label}
        >
          <line x1="40" x2="560" y1="160" y2="160" stroke="#cbd5e1" strokeWidth="2" />
          {path ? <path d={path} fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" /> : null}
        </svg>
        {!path ? <span className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-sm text-[color:var(--text-3)]">Sign here</span> : null}
      </div>
    </div>
  )
}
