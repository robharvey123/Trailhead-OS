/**
 * Turn a phone number as typed in the CRM into a number the phone can dial.
 * UK numbers are normalised to +44 so they dial correctly from any handset
 * (and through an iPhone from a Mac). Returns null when there is nothing to dial.
 */
export function dialNumber(raw: string | null | undefined): string | null {
  if (!raw) return null
  // Drop extensions ("x123", "ext 12").
  const main = raw.split(/\s*(?:x|ext\.?|extension)\s*\d/i)[0] ?? ''
  const plus = main.trim().startsWith('+')
  let digits = main.replace(/\D/g, '')
  if (!digits) return null

  if (digits.startsWith('00')) digits = digits.slice(2)
  else if (!plus && digits.startsWith('0') && digits.length >= 10) digits = `44${digits.slice(1)}`
  else if (!plus && !(digits.startsWith('44') && digits.length >= 12)) return digits // short code or unknown format: dial as typed

  // "+44 (0)20 ..." keeps the trunk 0 by mistake; UK numbers never start +440.
  if (digits.startsWith('440')) digits = `44${digits.slice(3)}`
  return `+${digits}`
}

export function telHref(raw: string | null | undefined): string | null {
  const n = dialNumber(raw)
  return n ? `tel:${n}` : null
}
