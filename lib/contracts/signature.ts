/**
 * Drawn signatures travel and are stored as SVG path data in a fixed 600 x 200
 * box: "M12 80L14 82L..." with whole-number coordinates. Tiny next to a PNG,
 * crisp at any size, and drawable by react-pdf's <Path> as well as an <svg>.
 * Pure, so the signing pad and the server share it.
 */

export const SIGNATURE_BOX = { width: 600, height: 200 } as const

/** Upper bound on stored path length (about 6,000 points). */
export const SIGNATURE_MAX_CHARS = 48_000

const PATH_RE = /^(?:[ML]-?\d{1,4} -?\d{1,4})+$/

/** Strokes of points in box coordinates to compact path data. */
export function strokesToPath(strokes: { x: number; y: number }[][]): string {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)))
  let out = ''
  for (const stroke of strokes) {
    if (stroke.length === 0) continue
    let lastX = -1
    let lastY = -1
    stroke.forEach((point, i) => {
      const x = clamp(point.x, SIGNATURE_BOX.width)
      const y = clamp(point.y, SIGNATURE_BOX.height)
      if (i > 0 && x === lastX && y === lastY) return
      out += `${i === 0 ? 'M' : 'L'}${x} ${y}`
      lastX = x
      lastY = y
    })
    // A single tap still shows as a dot.
    if (stroke.length === 1) out += `L${lastX + 1} ${lastY}`
  }
  return out
}

/** A stored or submitted path, or null if it is not a plausible signature. */
export function cleanSignaturePath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const path = value.replace(/\s+(?=[ML])/g, '').trim()
  if (!path || path.length > SIGNATURE_MAX_CHARS || !PATH_RE.test(path)) return null
  // At least a little ink: a few points, not one stray tap.
  const points = path.match(/[ML]/g)?.length ?? 0
  return points >= 6 ? path : null
}
