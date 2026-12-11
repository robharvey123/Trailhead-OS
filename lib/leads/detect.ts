import { PUBLIC_DOMAINS, emailDomain, parseAddress } from '@/lib/google/autolink'

/**
 * Inbound lead detection. Pure: no database, no network, so every rule is
 * unit tested in detect.test.ts.
 *
 * Three ways a person reaches us by email:
 *   1. A product site form notification (noreply@mvpcricket.app,
 *      hello@mvpgolf.app, noreply@engineeros.uk). The sender is our own
 *      system; the enquirer's name and email are in the body.
 *   2. A person writing in directly (often to hello@mvpcricket.app etc).
 *   3. Everything else: newsletters, receipts, alerts, vendors. Skipped.
 */

export type ProductSlug = 'engineer-os' | 'mvp-cricket' | 'mvp-golf'

export const PRODUCT_DOMAINS: Record<string, ProductSlug> = {
  'mvpcricket.app': 'mvp-cricket',
  'mvpgolf.app': 'mvp-golf',
  'engineeros.uk': 'engineer-os',
}

/** Our own domains. Mail from these is never a lead, except parsed form notifications. */
export const OWN_DOMAINS = new Set(['trailheadholdings.uk', ...Object.keys(PRODUCT_DOMAINS)])

/** More free/personal providers on top of the autolink list. */
const EXTRA_FREE_DOMAINS = [
  'yahoo.co.in', 'outlook.co.uk', 'msn.com', 'protonmail.com', 'proton.me', 'sky.com', 'virginmedia.com',
  'talktalk.net', 'ntlworld.com', 'blueyonder.co.uk', 'tiscali.co.uk', 'mail.com', 'gmx.com', 'gmx.co.uk',
  'ymail.com', 'rocketmail.com', 'mac.com', 'icloud.co.uk', 'live.com', 'hotmail.fr', 'aol.co.uk',
]
const FREE_DOMAINS = new Set([...PUBLIC_DOMAINS, ...EXTRA_FREE_DOMAINS])

export function isFreeMailDomain(domain: string | null | undefined): boolean {
  return !!domain && FREE_DOMAINS.has(domain.toLowerCase())
}

/**
 * Services that send Rob mail but are never prospects. Matched on the domain
 * and any subdomain. Kept short on purpose: the category, local-part and
 * unsubscribe rules catch most of it; this is for what slips through.
 */
const VENDOR_DOMAINS = [
  'google.com', 'googlemail.com', 'youtube.com', 'linkedin.com', 'facebookmail.com', 'facebook.com', 'instagram.com',
  'x.com', 'twitter.com', 'tiktok.com', 'stripe.com', 'revolut.com', 'tide.co', 'gocardless.com', 'paypal.com',
  'paypal.co.uk', 'github.com', 'vercel.com', 'supabase.com', 'supabase.io', 'resend.com', 'resend.dev',
  'anthropic.com', 'openai.com', 'amazon.com', 'amazon.co.uk', 'amazonses.com', 'ebay.com', 'ebay.co.uk',
  'apple.com', 'microsoft.com', 'office.com', 'xero.com', 'freeagent.com', 'hmrc.gov.uk', 'gov.uk',
  'companieshouse.gov.uk', 'granola.ai', 'granola.so', 'notion.so', 'slack.com', 'zoom.us', 'calendly.com',
  'docusign.net', 'docusign.com', 'mailchimp.com', 'hubspot.com', 'hubspotemail.net', 'seranking.com',
  'ahrefs.com', 'canva.com', 'figma.com', 'intercom.io', 'intercom-mail.com', 'zendesk.com', 'atlassian.com',
  'godaddy.com', 'namecheap.com', 'cloudflare.com', 'daily.co', 'dropbox.com', 'wetransfer.com', 'trustpilot.com',
  'play-cricket.com', 'ecb.co.uk', 'uber.com', 'deliveroo.co.uk', 'just-eat.co.uk', 'booking.com', 'airbnb.com',
  'royalmail.com', 'dpd.co.uk', 'evri.com', 'shopify.com', 'squareup.com', 'sumup.com', 'wise.com', 'monzo.com',
  'starlingbank.com', 'natwest.com', 'barclays.co.uk', 'hsbc.co.uk', 'lloydsbank.co.uk', 'santander.co.uk',
]

/** Subdomain prefixes bulk senders use (news.brand.com, mail.brand.com, e.brand.com). */
const BULK_SUBDOMAIN = /^(e|em|email|emails|mail|mailer|mailing|mg|news|newsletter|notify|notification|notifications|info|marketing|send|sendgrid|bounce|bounces|reply|updates|campaign|crm|hello|go|t|m)\./

/** Local parts that are always a machine. */
const AUTOMATED_LOCAL =
  /^(no-?reply|do-?not-?reply|donotreply|noreply-[\w.-]+|notifications?|notify|alerts?|mailer-daemon|postmaster|bounces?|newsletters?|news|marketing|updates?|billing|invoices?|receipts?|statements?|digest|reports?|system|security|calendar-notification|drive-shares-[\w-]+|comments-noreply|accounts-payable|payments?|orders?|automated|robot|bot)(\+.*)?$/i

/** Shared inboxes that are sometimes a person, sometimes a mailshot. Skipped only with another bulk signal. */
const SHARED_LOCAL = /^(hello|hi|info|team|support|help|contact|enquiries|enquiry|sales|admin|office|accounts|service|customerservice|community)(\+.*)?$/i

const BULK_BODY =
  /\b(unsubscribe|opt[- ]out|manage (your )?(email )?preferences|update your preferences|view (this email )?in (your )?browser|you('| a)re receiving this (email|message) because|email preferences)\b/i

const AUTO_SUBJECT =
  /^(\s*(re|fw|fwd):\s*)*(out of (the )?office|automatic reply|auto(matic)?[- ]?reply|autoreply|delivery status notification|undeliverable|undelivered mail|mail delivery (failed|subsystem)|your (order|receipt|invoice|payment|booking|subscription)|receipt for|invoice \w*\d|payment (received|confirmation|failed)|security alert|verify your|confirm your (email|account)|password reset|reset your password|sign[- ]in|login (code|attempt)|your verification code)/i

const CATEGORY_SKIP = new Set(['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS', 'SPAM', 'TRASH', 'DRAFT'])

export type InboundEmail = {
  from_address: string
  from_name?: string | null
  to_addresses?: string[] | null
  cc_addresses?: string[] | null
  subject?: string | null
  body_text?: string | null
  snippet?: string | null
  labels?: string[] | null
}

export type DetectContext = {
  /** Mailbox owners and team logins: their mail is never a lead. */
  selfEmails: Set<string>
  /** Emails already on a contact (lowercase). */
  knownEmails: Set<string>
  /** lead_ignore patterns: an address, or a bare domain. */
  ignore: Set<string>
}

export type DetectedLead = {
  source: 'form_email' | 'email'
  email: string
  name: string | null
  company: string | null
  role: string | null
  message: string | null
  product: ProductSlug | null
}

export type DetectResult = { lead: DetectedLead } | { skip: string }

export function domainMatches(domain: string, list: Iterable<string>): boolean {
  for (const d of list) {
    if (domain === d || domain.endsWith(`.${d}`)) return true
  }
  return false
}

export function isIgnored(email: string, ignore: Set<string>): boolean {
  const e = email.toLowerCase()
  if (ignore.has(e)) return true
  const domain = emailDomain(e)
  if (!domain) return false
  for (const p of ignore) {
    if (!p.includes('@') && (domain === p || domain.endsWith(`.${p}`))) return true
  }
  return false
}

function clean(value: string | null | undefined, max = 200): string | null {
  if (!value) return null
  const v = value.replace(/\s+/g, ' ').trim().replace(/^[-:,\s]+|[-,\s]+$/g, '')
  return v ? v.slice(0, max) : null
}

const FIELD_NAMES = ['Name', 'Full name', 'Email', 'E-mail', 'Company', 'Business', 'Club', 'Society', 'Organisation', 'Organization', 'Role', 'Job title', 'Phone', 'Mobile', 'Page', 'Message', 'Members', 'Payments today', 'Came from', 'Trade']

/** Read `Label: value` from a form email, in either one-per-line or run-together layout. */
export function formField(text: string, labels: string[]): string | null {
  const next = FIELD_NAMES.map((f) => f.replace(/\s+/g, '\\s+')).join('|')
  for (const label of labels) {
    const re = new RegExp(`(?:^|\\n|\\s)${label.replace(/\s+/g, '\\s+')}\\s*:[ \\t]*([^\\n]*?)(?=\\s+(?:${next})\\s*:|\\n|$)`, 'i')
    const m = text.match(re)
    if (m) {
      const v = clean(m[1])
      if (v) return v
    }
  }
  return null
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** First address in the text that is not ours. */
function firstOutsideEmail(text: string, ctx: Pick<DetectContext, 'selfEmails'>): string | null {
  for (const m of text.matchAll(EMAIL_RE)) {
    const e = m[0].toLowerCase().replace(/\.$/, '')
    const d = emailDomain(e)
    if (!d || domainMatches(d, OWN_DOMAINS) || ctx.selfEmails.has(e)) continue
    return e
  }
  return null
}

/** Text between a marker and the first of the stop markers. */
function between(text: string, start: RegExp, stops: RegExp[]): string | null {
  const s = text.search(start)
  if (s < 0) return null
  const rest = text.slice(s).replace(start, '')
  let end = rest.length
  for (const stop of stops) {
    const i = rest.search(stop)
    if (i >= 0 && i < end) end = i
  }
  return clean(rest.slice(0, end), 1000)
}

/**
 * Parse a product site form notification. Returns null when the email is a
 * different kind of alert (a reply notice, a warning) or has no enquirer.
 */
export function parseFormNotification(email: InboundEmail, ctx: Pick<DetectContext, 'selfEmails'>): DetectedLead | null {
  const domain = emailDomain(email.from_address)
  if (!domain) return null
  const product = Object.entries(PRODUCT_DOMAINS).find(([d]) => domain === d || domain.endsWith(`.${d}`))?.[1]
  if (!product) return null
  const subject = email.subject ?? ''
  // Only enquiry-type notifications. "X replied", digests and system alerts are not new people.
  if (!/(enquiry|inquiry|early access|contact|demo|call request|sign ?up|waitlist|interest)/i.test(subject)) return null
  if (/\b(replied|reply|bounced|failed|digest)\b/i.test(subject)) return null
  const text = (email.body_text ?? email.snippet ?? '').replace(/\r/g, '')
  if (!text.trim()) return null

  let name = formField(text, ['Name', 'Full name'])
  let addr = formField(text, ['Email', 'E-mail'])?.toLowerCase().match(EMAIL_RE)?.[0] ?? null
  let company = formField(text, ['Company', 'Business', 'Club', 'Society', 'Organisation', 'Organization'])
  const role = formField(text, ['Role', 'Job title'])
  let message = formField(text, ['Message'])

  // MVP Golf layout: "<Society>\n<Name>, <email>" with no labels.
  if (!addr || !name) {
    const lines = text.split('\n').map((l) => l.trim())
    const idx = lines.findIndex((l) => /^[^,@\n]{2,80},\s*[^\s,]+@[^\s,]+$/.test(l))
    if (idx >= 0) {
      const [n, e] = lines[idx].split(/,\s*/)
      name = name ?? clean(n)
      addr = addr ?? e.toLowerCase()
      const prev = lines.slice(0, idx).reverse().find((l) => l && !/^[A-Z0-9 ,.'!?-]+$/.test(l) && !/^mvp golf$/i.test(l))
      company = company ?? clean(prev)
      const details = lines.slice(idx + 1).filter((l) => /^[A-Za-z ]{2,30}:\s*\S/.test(l)).join('; ')
      message = message ?? clean(details, 1000)
    }
  }

  if (!message) {
    // MVP Cricket layout: the free text follows the Role line.
    message = between(text, /\n\s*Role:[^\n]*\n/i, [/Open in (admin|platform)/i, /\n-{5,}/, /Sent automatically/i])
  }
  if (message) message = message.replace(/\s*Open in (admin|platform admin)\b.*$/i, '').trim() || null

  addr = addr ?? firstOutsideEmail(text, ctx)
  if (!addr) return null
  const addrDomain = emailDomain(addr)
  if (!addrDomain || domainMatches(addrDomain, OWN_DOMAINS)) return null
  return { source: 'form_email', email: addr, name: clean(name), company: clean(company), role: clean(role), message, product }
}

/** Which product an email is about: the address it was sent to, then keywords. */
export function guessProduct(email: Pick<InboundEmail, 'to_addresses' | 'cc_addresses' | 'subject' | 'body_text'>): ProductSlug | null {
  for (const addr of [...(email.to_addresses ?? []), ...(email.cc_addresses ?? [])]) {
    const d = emailDomain(addr)
    if (!d) continue
    for (const [domain, slug] of Object.entries(PRODUCT_DOMAINS)) {
      if (d === domain || d.endsWith(`.${domain}`)) return slug
    }
  }
  const text = `${email.subject ?? ''}\n${(email.body_text ?? '').slice(0, 4000)}`.toLowerCase()
  if (/engineer ?os\b|engineeros/.test(text)) return 'engineer-os'
  if (/\bmvp ?golf\b|golf society|\bgolf\b/.test(text)) return 'mvp-golf'
  if (/\bmvp ?cricket\b|cricket club|\bcricket\b/.test(text)) return 'mvp-cricket'
  return null
}

/** Company name from a business email domain: "acme-plumbing.co.uk" -> "Acme Plumbing". */
export function companyFromDomain(domain: string | null): string | null {
  if (!domain || isFreeMailDomain(domain)) return null
  const base = domain.replace(/\.(co|org|ltd|plc|me|net|gov|ac)\.[a-z]{2}$/, '').replace(/\.[a-z]{2,}$/, '').split('.').pop() ?? ''
  if (!base) return null
  return base
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** "Jane Smith" from a From display name, unless it is a brand or an address. */
export function personName(raw: string | null | undefined): string | null {
  const n = clean(raw?.replace(/^"|"$/g, ''))
  if (!n || n.includes('@')) return null
  if (/\b(team|support|ltd|limited|llc|inc|group|news|newsletter|notifications?|no-?reply|admin|info)\b/i.test(n)) return null
  return n
}

/** Decide whether one inbound email is a new lead. */
export function classifyInboundEmail(email: InboundEmail, ctx: DetectContext): DetectResult {
  const from = parseAddress(email.from_address).email || email.from_address.trim().toLowerCase()
  const domain = emailDomain(from)
  if (!domain) return { skip: 'no sender' }
  const labels = new Set(email.labels ?? [])
  if (labels.has('SENT')) return { skip: 'outbound' }
  for (const l of ['SPAM', 'TRASH', 'DRAFT']) if (labels.has(l)) return { skip: l.toLowerCase() }

  // 1. Our own form notifications carry the real enquirer in the body.
  if (domainMatches(domain, OWN_DOMAINS)) {
    const parsed = parseFormNotification({ ...email, from_address: from }, ctx)
    if (!parsed) return { skip: 'own domain' }
    if (ctx.selfEmails.has(parsed.email)) return { skip: 'team member' }
    if (ctx.knownEmails.has(parsed.email)) return { skip: 'existing contact' }
    if (isIgnored(parsed.email, ctx.ignore)) return { skip: 'ignored' }
    return { lead: parsed }
  }

  // 2. Everyone else.
  if (ctx.selfEmails.has(from)) return { skip: 'team member' }
  if (ctx.knownEmails.has(from)) return { skip: 'existing contact' }
  if (isIgnored(from, ctx.ignore)) return { skip: 'ignored' }
  for (const l of labels) if (CATEGORY_SKIP.has(l)) return { skip: 'bulk category' }
  if (domainMatches(domain, VENDOR_DOMAINS)) return { skip: 'vendor' }
  const local = from.split('@')[0]
  if (AUTOMATED_LOCAL.test(local)) return { skip: 'automated sender' }
  if (BULK_SUBDOMAIN.test(domain) && domain.split('.').length > 2) return { skip: 'bulk sender domain' }
  const body = email.body_text ?? email.snippet ?? ''
  if (BULK_BODY.test(body)) return { skip: 'newsletter' }
  if (AUTO_SUBJECT.test(email.subject ?? '')) return { skip: 'automated subject' }
  if (SHARED_LOCAL.test(local) && labels.has('CATEGORY_UPDATES')) return { skip: 'shared inbox mailshot' }
  const recipients = (email.to_addresses?.length ?? 0) + (email.cc_addresses?.length ?? 0)
  if (recipients > 10) return { skip: 'mass mail' }

  const message = clean(body.split(/\n\s*(On .+ wrote:|-{2,}\s*Original Message|From: )/)[0], 600)
  return {
    lead: {
      source: 'email',
      email: from,
      name: personName(email.from_name),
      company: companyFromDomain(domain),
      role: null,
      message,
      product: guessProduct(email),
    },
  }
}

/** Account size bands used by accounts.size. */
export type AccountSize = '1-10' | '11-50' | '51-200' | '201-500' | '500+'

/** Map a provider size ("11-50", "1001-5000", 37) to the accounts.size band. */
export function sizeBand(raw: string | number | null | undefined): AccountSize | null {
  if (raw == null || raw === '') return null
  let n: number | null = null
  if (typeof raw === 'number') n = raw
  else {
    const m = String(raw).replace(/,/g, '').match(/(\d+)/)
    if (m) n = Number(m[1])
  }
  if (n == null || Number.isNaN(n)) return null
  if (n <= 10) return '1-10'
  if (n <= 50) return '11-50'
  if (n <= 200) return '51-200'
  if (n <= 500) return '201-500'
  return '500+'
}

/** https://www.linkedin.com/in/<slug> or null. Accepts "linkedin.com/in/x" from providers. */
export function normaliseLinkedInUrl(raw: string | null | undefined, kind: 'in' | 'company' = 'in'): string | null {
  if (!raw) return null
  let v = raw.trim()
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`
  let url: URL
  try {
    url = new URL(v)
  } catch {
    return null
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return null
  const m = url.pathname.match(new RegExp(`^/${kind}/([^/?#]+)`, 'i'))
  if (!m) return null
  const slug = decodeURIComponent(m[1])
  if (!/^[\p{L}\p{N}_%.-]{2,100}$/u.test(slug)) return null
  return `https://www.linkedin.com/${kind}/${encodeURIComponent(slug).replace(/%2D/g, '-')}`
}

/** A people search on LinkedIn the user opens themselves. Free, no API, nothing automated. */
export function linkedInSearchUrl(name: string | null, company: string | null): string | null {
  const q = [name, company].filter(Boolean).join(' ').trim()
  if (!q) return null
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q)}`
}

export function websiteFromDomain(domain: string | null): string | null {
  if (!domain || isFreeMailDomain(domain)) return null
  return `https://${domain}`
}
