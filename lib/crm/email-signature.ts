import { domainMatches, normaliseLinkedInUrl, OWN_DOMAINS } from '@/lib/leads/detect'

/**
 * Read contact details out of an email: the sender's signature block, plus
 * what the From header already tells us. Pure (no network, no database) so
 * every rule is unit tested in email-signature.test.ts.
 *
 * Used by "Add to CRM" in Mail. The results only prefill a form; nothing is
 * saved until the user checks it.
 */

export type SignatureFields = {
  name: string | null
  role: string | null
  company: string | null
  phone: string | null
  mobile: string | null
  website: string | null
  linkedin_url: string | null
  address: string | null
}

export const EMPTY_SIGNATURE: SignatureFields = {
  name: null,
  role: null,
  company: null,
  phone: null,
  mobile: null,
  website: null,
  linkedin_url: null,
  address: null,
}

/** Where the quoted earlier message starts in a reply. */
const QUOTE_START = [
  /^On .{4,200}wrote:\s*$/i,
  /^On .{4,120}$/i, // Gmail wraps long "On ... wrote:" lines; checked with the next line below
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Forwarded message\s*-{2,}/i,
  /^_{8,}\s*$/,
  /^From:\s.+/i,
  /^Sent from my (iPhone|iPad|Android|Samsung|mobile)/i,
  /^Get Outlook for (iOS|Android)/i,
]

/** Drop quoted replies, forwarded history and "Sent from my iPhone". */
export function stripQuoted(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line.startsWith('>')) break
    if (QUOTE_START[0].test(line)) break
    if (QUOTE_START[1].test(line) && /wrote:\s*$/i.test(`${line} ${lines[i + 1]?.trim() ?? ''}`) && !/wrote:\s*$/i.test(line)) break
    if (QUOTE_START.slice(2).some((re) => re.test(line))) break
    out.push(lines[i])
  }
  return out.join('\n').trim()
}

const SIGN_OFF =
  /^(kind(est)? regards|best regards|warm(est)? regards|many thanks|thanks( again| very much| so much)?|thank you|best wishes|all the best|best|regards|cheers|speak soon|talk soon|yours sincerely|yours faithfully|yours|sincerely|with thanks|ta|rgds|kr|br)[,.!\s-]*$/i

/**
 * The signature block: after a "-- " line, or after the last sign-off
 * ("Kind regards,"), or failing both the last few lines of the message.
 */
export function signatureBlock(body: string): string[] {
  const lines = stripQuoted(body)
    .split('\n')
    .map((l) => l.replace(/ /g, ' ').trim())
  let start = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === '--' || lines[i] === '-- ') { start = i + 1; break }
  }
  if (start < 0) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (SIGN_OFF.test(lines[i])) { start = i + 1; break }
    }
  }
  const nonEmpty = (from: number) => lines.slice(from).filter((l) => l && !/^[-_=*~.|•]+$/.test(l))
  if (start >= 0) return nonEmpty(start).slice(0, 18)
  return nonEmpty(0).slice(-10)
}

// ---- Phones ------------------------------------------------------------------

/** UK and international numbers as people write them. */
const PHONE_RE = /(?:\+|00)\s?\d{1,3}[\s.-]?\(?0?\)?[\s.-]?\d(?:[\s.-]?\d){7,11}|\(?0\d{2,4}\)?(?:[\s.-]?\d){6,8}/g

const HAS_PHONE = new RegExp(PHONE_RE.source)

const MOBILE_LABEL = /\b(m|mob|mobile|cell|cellphone)\b\.?\s*[:.]?/i
const PHONE_LABEL = /\b(t|tel|telephone|phone|p|office|direct|dd|ddi|landline|switchboard|main)\b\.?\s*[:.]?/i
const FAX_LABEL = /\b(f|fax)\b\.?\s*[:.]/i

/** Tidy a number: keep + and digits, group UK numbers the usual way. */
export function tidyPhone(raw: string): string | null {
  let s = raw.replace(/\(0\)/g, '').replace(/[^\d+]/g, '')
  if (s.startsWith('00')) s = `+${s.slice(2)}`
  const digits = s.replace(/\D/g, '')
  if (digits.length < 10 || digits.length > 15) return null
  if (s.startsWith('+44')) {
    const rest = s.slice(3).replace(/^0/, '')
    if (rest.length !== 10) return `+44 ${rest}`
    return rest.startsWith('7') ? `+44 ${rest.slice(0, 4)} ${rest.slice(4)}` : rest.startsWith('20') ? `+44 20 ${rest.slice(2, 6)} ${rest.slice(6)}` : `+44 ${rest.slice(0, 4)} ${rest.slice(4)}`
  }
  if (s.startsWith('+')) return s
  if (s.startsWith('07') && s.length === 11) return `${s.slice(0, 5)} ${s.slice(5)}`
  if (s.startsWith('020') && s.length === 11) return `020 ${s.slice(3, 7)} ${s.slice(7)}`
  if (s.startsWith('0') && s.length === 11) return `${s.slice(0, 5)} ${s.slice(5)}`
  return s
}

export function isMobile(phone: string): boolean {
  const d = phone.replace(/\D/g, '')
  return /^07\d{9}$/.test(d) || /^447\d{9}$/.test(d)
}

export function extractPhones(lines: string[]): { phone: string | null; mobile: string | null } {
  let phone: string | null = null
  let mobile: string | null = null
  for (const line of lines) {
    if (/@/.test(line) && !/\b(t|tel|m|mob|mobile|phone)\b/i.test(line)) continue
    // Split "T: 01234 567890 | M: 07700 900123" into labelled parts.
    const parts = line.split(/\s(?:\||•|·|\/)\s|\s{3,}|\t/)
    for (const part of parts) {
      if (FAX_LABEL.test(part)) continue
      for (const m of part.match(PHONE_RE) ?? []) {
        const n = tidyPhone(m)
        if (!n) continue
        const labelledMobile = MOBILE_LABEL.test(part) && !PHONE_LABEL.test(part.replace(MOBILE_LABEL, ''))
        if ((labelledMobile || isMobile(n)) && !mobile) mobile = n
        else if (!phone && !(labelledMobile || isMobile(n))) phone = n
        else if (!phone && n !== mobile) phone = n
      }
    }
  }
  return { phone, mobile }
}

// ---- Web --------------------------------------------------------------------

const SOCIAL_HOSTS = /(^|\.)(linkedin\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|tiktok\.com|wa\.me|calendly\.com|bit\.ly|google\.com|goo\.gl|apple\.com|microsoft\.com|aka\.ms)$/i

function hostOf(raw: string): string | null {
  const h = raw.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#\s]/)[0].replace(/[).,;:]+$/, '')
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null
}

export function extractLinkedIn(text: string): string | null {
  const m = text.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]+/i)
  return m ? normaliseLinkedInUrl(m[0]) : null
}

/** The company website: a bare or linked domain that isn't social, preferring the email's own domain. */
export function extractWebsite(lines: string[], emailDomain: string | null): string | null {
  const found: string[] = []
  for (const raw of lines) {
    // Email addresses carry a domain too; take them out first.
    const line = raw.replace(/[\w.+-]+@[\w.-]+/g, ' ')
    for (const m of line.matchAll(/\b(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:co\.uk|org\.uk|ac\.uk|gov\.uk|me\.uk|ltd\.uk|com|uk|net|org|io|co|app|ai|eu|de|ie|fr|nl|se|it|es|biz|info|tech|digital|agency|studio|club|golf|cricket)\b(?:\/[^\s<>)]*)?/gi)) {
      const host = hostOf(m[0])
      if (host && !SOCIAL_HOSTS.test(host)) found.push(host)
    }
  }
  if (found.length === 0) return null
  const mine = emailDomain ? found.find((h) => h === emailDomain || h.endsWith(`.${emailDomain}`) || emailDomain.endsWith(`.${h}`)) : null
  return `https://${mine ?? found[0]}`
}

// ---- Name, role, company ------------------------------------------------------

const ROLE_WORDS =
  /\b(director|manager|founder|co-?founder|ceo|cfo|coo|cto|cmo|md|owner|proprietor|head|lead|officer|executive|partner|consultant|engineer|technician|coordinator|co-ordinator|administrator|assistant|secretary|chair(man|woman|person)?|treasurer|president|vice|vp|buyer|specialist|analyst|account|associate|advisor|adviser|principal|chief|supervisor|representative|rep|surveyor|estimator|planner|controller|accountant|captain|committee|recruiter|designer|developer|operations|marketing|sales|commercial|category|procurement|purchasing|brand|trading)\b/i

const COMPANY_WORDS =
  /\b(ltd|limited|llp|plc|inc|llc|gmbh|srl|s\.r\.l|sas|bv|ab|group|holdings|& co|and co|company|services|solutions|partners|associates|consulting|consultancy|agency|studio|trading|enterprises|industries|international|uk|cricket club|golf club|cc|fc|rfc|society|club|council|trust|foundation|school|college|university)\b/i

const NOISE =
  /(@|https?:\/\/|www\.|\b(t|tel|phone|m|mob|mobile|e|email|fax|w|web)\s*[:.]|disclaimer|confidential|privileged|intended recipient|registered (in|office|address|number)|company (no|number|reg)|vat (no|number|reg)|please consider the environment|this (e-?mail|message)|virus|\bunsubscribe\b)/i

const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/

function cleanLine(line: string): string {
  return line.replace(/^[*_|•·\-\s]+|[*_|•·\s]+$/g, '').replace(/\s{2,}/g, ' ').trim()
}

function sameName(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z\s'-]/g, '').replace(/\s+/g, ' ').trim()
  return norm(a) === norm(b)
}

/** First and last word of a display name ("Smith, Jane" → "Jane Smith"). */
export function tidyName(raw: string | null | undefined): string | null {
  if (!raw) return null
  let s = raw.replace(/["']/g, '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s || s.includes('@')) return null
  const comma = s.match(/^([^,]+),\s*([^,]+)$/)
  if (comma && !COMPANY_WORDS.test(s)) s = `${comma[2]} ${comma[1]}`
  // ALL CAPS or all lower → Title Case
  if (s === s.toUpperCase() || s === s.toLowerCase()) s = s.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase())
  return s.slice(0, 120)
}

/** A name from the local part when the header has none: "jane.smith@" → "Jane Smith". */
export function nameFromLocalPart(email: string): string | null {
  const local = email.split('@')[0] ?? ''
  const parts = local.split(/[._-]+/).filter((p) => /^[a-z]{2,}$/i.test(p))
  if (parts.length < 2 || parts.length > 3) return null
  if (/^(info|hello|sales|admin|office|accounts|support|contact|team|enquiries|no|reply|noreply)$/i.test(parts[0])) return null
  return parts.map((p) => p[0].toUpperCase() + p.slice(1).toLowerCase()).join(' ')
}

/** Split "Director | Acme Ltd" or "Director, Acme Ltd" or "Director at Acme". */
function splitRoleCompany(line: string): { role: string | null; company: string | null } | null {
  const m = line.match(/^(.{2,60}?)\s+(?:at|@)\s+(.{2,80})$/i) ?? line.match(/^(.{2,60}?)\s*(?:\||,|–|—|-|•|·)\s*(.{2,80})$/)
  if (!m) return null
  const [a, b] = [cleanLine(m[1]), cleanLine(m[2])]
  if (ROLE_WORDS.test(a) && !ROLE_WORDS.test(b)) return { role: a, company: b }
  if (ROLE_WORDS.test(b) && !ROLE_WORDS.test(a)) return { role: b, company: a }
  if (ROLE_WORDS.test(a) && COMPANY_WORDS.test(b)) return { role: a, company: b }
  return null
}

export type ParseInput = {
  body: string | null | undefined
  fromName?: string | null
  fromEmail: string
}

/** Everything the rules can find. Blank where unsure: the form shows what is missing. */
export function parseEmailContact(input: ParseInput): SignatureFields {
  const out: SignatureFields = { ...EMPTY_SIGNATURE }
  const emailDomain = input.fromEmail.split('@')[1]?.toLowerCase() ?? null
  const headerName = tidyName(input.fromName)
  out.name = headerName && !COMPANY_WORDS.test(headerName) ? headerName : nameFromLocalPart(input.fromEmail)

  const body = input.body ?? ''
  if (!body.trim()) return out
  const block = signatureBlock(body)
  const whole = stripQuoted(body)

  out.linkedin_url = extractLinkedIn(block.join('\n')) ?? extractLinkedIn(whole)
  const phones = extractPhones(block)
  out.phone = phones.phone
  out.mobile = phones.mobile
  out.website = extractWebsite(block, emailDomain)

  // Name line, then the role and company usually follow it.
  const lines = block.map(cleanLine).filter(Boolean)
  let i = out.name ? lines.findIndex((l) => sameName(l, out.name!) || (l.toLowerCase().startsWith(out.name!.toLowerCase()) && l.length <= out.name!.length + 40)) : -1
  if (i < 0 && !headerName) {
    // No header name: a short first line of two or three capitalised words is a name.
    const first = lines[0]
    if (first && /^[A-Z][a-z'-]+(\s[A-Z][a-z'-]+){1,2}$/.test(first) && !ROLE_WORDS.test(first) && !COMPANY_WORDS.test(first)) {
      out.name = first
      i = 0
    }
  }
  // "Jane Smith | Operations Director" on the name line itself.
  if (i >= 0) {
    const rest = lines[i].slice(out.name!.length).replace(/^[\s|,–—\-•·]+/, '')
    if (rest) {
      const split = splitRoleCompany(rest)
      if (split) { out.role = split.role; out.company = split.company }
      else if (ROLE_WORDS.test(rest)) out.role = rest.slice(0, 120)
    }
  }
  const candidates = (i >= 0 ? lines.slice(i + 1, i + 5) : lines.slice(0, 6)).filter((l) => !NOISE.test(l) && l.length <= 90)
  for (const line of candidates) {
    if (HAS_PHONE.test(line)) continue
    if (out.role && out.company) break
    const split = splitRoleCompany(line)
    if (split) {
      out.role ??= split.role
      out.company ??= split.company
      continue
    }
    if (!out.role && ROLE_WORDS.test(line) && !COMPANY_WORDS.test(line.replace(ROLE_WORDS, '')) && line.split(/\s+/).length <= 8) {
      out.role = line
      continue
    }
    if (!out.company && (COMPANY_WORDS.test(line) || companyMatchesDomain(line, emailDomain)) && !POSTCODE.test(line) && line.split(/\s+/).length <= 8) {
      out.company = line
    }
  }

  // Address: a line (or the line before) carrying a UK postcode.
  const pc = lines.findIndex((l) => POSTCODE.test(l) && !NOISE.test(l.replace(POSTCODE, '')))
  if (pc >= 0) {
    const line = lines[pc]
    const prev = lines[pc - 1]
    const addr = line.includes(',') || !prev || prev === out.company || prev === out.role || HAS_PHONE.test(prev) || NOISE.test(prev) ? line : `${prev}, ${line}`
    out.address = addr.slice(0, 200)
  }
  return out
}

/** "Acme Plumbing" for acmeplumbing.co.uk. */
function companyMatchesDomain(line: string, domain: string | null): boolean {
  if (!domain) return false
  const stem = domain.split('.')[0].replace(/[^a-z0-9]/g, '')
  const squashed = line.toLowerCase().replace(/[^a-z0-9]/g, '')
  return stem.length >= 4 && (squashed === stem || squashed.startsWith(stem))
}

/**
 * Merge AI-read fields over the rule results. The rules win for things a
 * pattern reads reliably (phones, LinkedIn, website); the model wins for
 * the judgement calls (role, company, name) when it found something.
 */
export function mergeSignature(rules: SignatureFields, ai: Partial<SignatureFields> | null): SignatureFields {
  if (!ai) return rules
  const pick = (k: keyof SignatureFields, aiFirst: boolean) => {
    const a = typeof ai[k] === 'string' && ai[k]!.trim() ? ai[k]!.trim() : null
    return aiFirst ? a ?? rules[k] : rules[k] ?? a
  }
  return {
    name: pick('name', true),
    role: pick('role', true),
    company: pick('company', true),
    phone: pick('phone', false),
    mobile: pick('mobile', false),
    website: rules.website ?? (ai.website ? (hostOf(ai.website) ? `https://${hostOf(ai.website)}` : null) : null),
    linkedin_url: rules.linkedin_url ?? normaliseLinkedInUrl(ai.linkedin_url ?? null),
    address: pick('address', true),
  }
}

// ---- Who is on the thread --------------------------------------------------------

export type Participant = { email: string; name: string | null; inbound: boolean }

export type ThreadMessage = {
  direction: 'inbound' | 'outbound'
  from_address: string
  from_name: string | null
  to_addresses: string[] | null
  cc_addresses: string[] | null
  received_at: string | null
  sent_at: string | null
  created_at: string
}

const lowerEmail = (v: string | null | undefined) => (v ?? '').replace(/^.*<([^>]+)>.*$/, '$1').trim().toLowerCase()
const domainOf = (e: string) => (e.includes('@') ? e.split('@').pop() ?? null : null)

/** Everyone on the thread who isn't us, latest inbound sender first. */
export function threadParticipants(messages: ThreadMessage[], self: Set<string>): Participant[] {
  const out = new Map<string, Participant>()
  const isUs = (e: string) => {
    const d = domainOf(e)
    return self.has(e) || (d != null && domainMatches(d, OWN_DOMAINS))
  }
  const ordered = [...messages].sort((a, b) => (b.received_at ?? b.sent_at ?? b.created_at).localeCompare(a.received_at ?? a.sent_at ?? a.created_at))
  for (const m of ordered) {
    const from = lowerEmail(m.from_address)
    if (m.direction === 'inbound' && from && !isUs(from) && !out.has(from)) out.set(from, { email: from, name: m.from_name?.trim() || null, inbound: true })
  }
  for (const m of ordered) {
    for (const raw of [...(m.to_addresses ?? []), ...(m.cc_addresses ?? [])]) {
      const e = lowerEmail(raw)
      if (e.includes('@') && !isUs(e) && !out.has(e)) out.set(e, { email: e, name: null, inbound: false })
    }
  }
  return [...out.values()]
}

