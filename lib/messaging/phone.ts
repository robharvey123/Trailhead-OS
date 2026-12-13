// Phone matching for the messaging bridge. Mirrors public.phone_key() in
// 20261212200000_messaging_bridge.sql: the last 10 digits, so a contact saved
// as '07700 900123' matches WhatsApp's '447700900123@s.whatsapp.net'.

/** Digits of the part before any '@' (WhatsApp JIDs carry the number there). */
function digitsOf(raw: string): string {
  return raw.split('@')[0].replace(/\D/g, '')
}

/** Match key, or null when the value is not a phone number (fewer than 9 digits). */
export function phoneKey(raw: string | null | undefined): string | null {
  if (!raw) return null
  const digits = digitsOf(raw)
  return digits.length >= 9 ? digits.slice(-10) : null
}

/**
 * A WhatsApp id that carries a real number: '447700900123@s.whatsapp.net',
 * '447700900123@c.us', or a bare '+44 7700 900123'. Groups (@g.us), broadcast
 * lists and privacy ids (@lid) carry no number.
 */
export function whatsappPhone(providerId: string | null | undefined): string | null {
  if (!providerId) return null
  const [left, domain] = providerId.split('@')
  if (domain && !['s.whatsapp.net', 'c.us'].includes(domain.toLowerCase())) return null
  const digits = left.replace(/\D/g, '')
  if (digits.length < 9 || digits.length > 15) return null
  return `+${digits}`
}

/** '+447700900123' → '+44 7700 900123' for UK numbers, unchanged otherwise. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return ''
  const m = /^\+44(\d{4})(\d{6})$/.exec(e164)
  return m ? `+44 ${m[1]} ${m[2]}` : e164
}

/**
 * Digits WhatsApp dials for a saved contact number, assuming UK when it has no
 * country code: '07700 900123' and '+44 7700 900123' both give '447700900123'.
 * Null when it cannot be a phone number.
 */
export function dialDigits(raw: string | null | undefined, defaultCountry = '44'): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  let digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) {
    // already international
  } else if (digits.startsWith('00')) {
    digits = digits.slice(2)
  } else if (digits.startsWith('0')) {
    digits = defaultCountry + digits.slice(1)
  }
  return digits.length >= 10 && digits.length <= 15 ? digits : null
}
