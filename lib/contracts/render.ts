import type {
  ContractClause,
  ContractRenderInput,
  ContractTerms,
  RenderedContract,
  RenderedParagraph,
  RenderedSection,
  RenderedServiceLine,
} from './types'

/**
 * Turn a template plus the deal into the exact text both parties sign.
 *
 * Pure and deterministic: no Intl, no clock, no locale. The same input renders
 * the same text on any server, so the document hash taken when the client
 * reviews it matches the hash checked when they sign. Money and dates are
 * formatted by hand for that reason.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function money(value: number): string {
  const pence = Math.round(Math.abs(value) * 100)
  const pounds = Math.floor(pence / 100)
  const rest = String(pence % 100).padStart(2, '0')
  const grouped = String(pounds).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${value < 0 ? '-' : ''}£${grouped}.${rest}`
}

export function contractDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

export const DEFAULT_TERMS: ContractTerms = {
  start_date: null,
  initial_term_months: 0,
  notice_days: 30,
  uptime_percent: 99.9,
  response_hours: 8,
  payment_days: 14,
  liability_months: 12,
}

/** Merge stored overrides over template defaults, dropping anything malformed. */
export function mergeTerms(defaults: Partial<ContractTerms> | null | undefined, overrides: Partial<ContractTerms> | null | undefined): ContractTerms {
  const out: ContractTerms = { ...DEFAULT_TERMS }
  for (const source of [defaults, overrides]) {
    if (!source || typeof source !== 'object') continue
    if (source.start_date === null || (typeof source.start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(source.start_date))) {
      if ('start_date' in source) out.start_date = source.start_date ?? null
    }
    for (const key of ['initial_term_months', 'notice_days', 'uptime_percent', 'response_hours', 'payment_days', 'liability_months'] as const) {
      const v = Number(source[key])
      if (source[key] !== undefined && source[key] !== null && Number.isFinite(v) && v >= 0) out[key] = v
    }
  }
  return out
}

/** The named values a clause can use as {{name}}. Listed in Settings so Rob knows what is available. */
export const CONTRACT_VARIABLES: { name: string; description: string }[] = [
  { name: 'provider_name', description: 'Your company name' },
  { name: 'provider_number', description: 'Your company number' },
  { name: 'client_name', description: "The client's legal name" },
  { name: 'reference', description: 'Proposal or contract number' },
  { name: 'start_date', description: 'The start date, or "the date both parties have signed this Agreement"' },
  { name: 'term_sentence', description: 'A full sentence on the term and notice, rolling or with a minimum term' },
  { name: 'initial_term', description: 'e.g. "6 months", or "no minimum term"' },
  { name: 'notice_period', description: 'e.g. "30 days"' },
  { name: 'uptime', description: 'e.g. "99.9%"' },
  { name: 'response_time', description: 'e.g. "8 working hours"' },
  { name: 'payment_days', description: 'e.g. "14 days"' },
  { name: 'liability_cap', description: 'The cap wording, based on months of fees' },
  { name: 'monthly_fee', description: 'Monthly total, or "none"' },
  { name: 'one_off_fee', description: 'One-off total, or "none"' },
]

export function contractVariables(input: ContractRenderInput, totals: { monthly: number; oneOff: number }): Record<string, string> {
  const t = input.terms
  const notice = plural(t.notice_days, 'day', 'days')
  const startDate = t.start_date ? contractDate(t.start_date) : 'the date both parties have signed this Agreement'
  const termSentence =
    t.initial_term_months > 0
      ? `This Agreement starts on the Start Date and continues for an initial term of ${plural(t.initial_term_months, 'month', 'months')} (the "Initial Term"). After the Initial Term it continues month to month until either party ends it by giving at least ${notice}' written notice. Notice may be given during the Initial Term but cannot take effect before the Initial Term ends.`
      : `This Agreement starts on the Start Date and continues month to month, with no minimum term, until either party ends it by giving at least ${notice}' written notice.`
  const vatNote = input.vat_rate > 0 ? ' plus VAT' : ''
  return {
    provider_name: input.provider.legal_name,
    provider_number: input.provider.company_number ?? '',
    client_name: input.client.legal_name,
    reference: input.reference,
    start_date: startDate,
    term_sentence: termSentence,
    initial_term: t.initial_term_months > 0 ? plural(t.initial_term_months, 'month', 'months') : 'no minimum term',
    notice_period: notice,
    uptime: `${t.uptime_percent}%`,
    response_time: plural(t.response_hours, 'working hour', 'working hours'),
    payment_days: plural(t.payment_days, 'day', 'days'),
    liability_cap: `the total Fees paid and payable by the Client under this Agreement in the ${plural(t.liability_months, 'month', 'months')} before the event giving rise to the claim`,
    monthly_fee: totals.monthly > 0 ? `${money(totals.monthly)} a month${vatNote}` : 'none',
    one_off_fee: totals.oneOff > 0 ? `${money(totals.oneOff)}${vatNote}` : 'none',
  }
}

const VAR = /\{\{\s*([a-z_]+)\s*\}\}/g

function fill(text: string, vars: Record<string, string>, missing: Set<string>): string {
  return text.replace(VAR, (whole, name: string) => {
    const value = vars[name]
    if (value === undefined || value === '') {
      missing.add(name)
      return `[${name}]`
    }
    return value
  })
}

function paragraphsOf(body: string): { text: string; bullets: string[] }[] {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((block) => block.split('\n').map((line) => line.trim()).filter(Boolean))
    .filter((lines) => lines.length > 0)
    .map((lines) => {
      const bullets = lines.filter((line) => line.startsWith('- ')).map((line) => line.slice(2).trim())
      const text = lines.filter((line) => !line.startsWith('- ')).join(' ')
      return { text, bullets }
    })
    .reduce<{ text: string; bullets: string[] }[]>((out, block) => {
      // A list typed after a blank line belongs to the paragraph that introduces it.
      const prev = out[out.length - 1]
      if (!block.text && prev) prev.bullets.push(...block.bullets)
      else out.push(block)
      return out
    }, [])
}

function renderClauses(clauses: ContractClause[], vars: Record<string, string>, missing: Set<string>, numbered: boolean, prefix: string): RenderedSection[] {
  return clauses
    .filter((clause) => clause.heading.trim() || clause.body.trim())
    .map((clause, index) => {
      const n = `${prefix}${index + 1}`
      const paragraphs: RenderedParagraph[] = paragraphsOf(clause.body).map((p, i) => ({
        number: numbered ? `${n}.${i + 1}` : null,
        text: fill(p.text, vars, missing),
        bullets: p.bullets.map((b) => fill(b, vars, missing)),
      }))
      return { number: n, heading: fill(clause.heading.trim(), vars, missing), paragraphs }
    })
}

export function renderContract(input: ContractRenderInput): RenderedContract {
  const lines: RenderedServiceLine[] = input.services.map((s) => ({
    title: s.title.trim(),
    detail: s.detail?.trim() || null,
    qty: Number(s.qty) || 0,
    unit_price: round2(Number(s.unit_price) || 0),
    amount: round2((Number(s.qty) || 0) * (Number(s.unit_price) || 0)),
    monthly: Boolean(s.monthly),
  }))
  const vatRate = Number(input.vat_rate) || 0
  const oneOffSub = round2(lines.filter((l) => !l.monthly).reduce((sum, l) => sum + l.amount, 0))
  const monthlySub = round2(lines.filter((l) => l.monthly).reduce((sum, l) => sum + l.amount, 0))
  const oneOffVat = round2((oneOffSub * vatRate) / 100)
  const monthlyVat = round2((monthlySub * vatRate) / 100)

  const vars = contractVariables(input, { monthly: monthlySub, oneOff: oneOffSub })
  const missing = new Set<string>()
  const sections = renderClauses(input.template.clauses, vars, missing, true, '')
  const schedules = renderClauses(input.template.schedules ?? [], vars, missing, false, '').map((s, i) => ({
    ...s,
    // Schedule 1 is always the services and fees table, so these start at 2.
    number: String(i + 2),
  }))

  return {
    title: fill(input.template.title, vars, missing),
    reference: input.reference,
    provider: input.provider,
    client: input.client,
    intro: fill(input.template.intro, vars, missing),
    sections,
    services: {
      lines,
      one_off_subtotal: oneOffSub,
      one_off_vat: oneOffVat,
      one_off_total: round2(oneOffSub + oneOffVat),
      monthly_subtotal: monthlySub,
      monthly_vat: monthlyVat,
      monthly_total: round2(monthlySub + monthlyVat),
      vat_rate: vatRate,
      payment_terms: input.payment_terms?.trim() || null,
    },
    schedules,
    missing: [...missing].sort(),
  }
}

function partyText(label: string, p: RenderedContract['provider']): string {
  return [
    label,
    p.legal_name,
    p.company_number ? `Company number ${p.company_number}` : '',
    p.address ?? '',
    p.email ?? '',
    p.signatory_name ? `Signatory: ${p.signatory_name}${p.signatory_role ? `, ${p.signatory_role}` : ''}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * The canonical text of the agreement: what the document hash is taken over.
 * Every word the client agrees to is in here, in reading order. Signatures are
 * not: they are the act of agreeing, recorded alongside.
 */
export function canonicalContractText(doc: RenderedContract): string {
  const out: string[] = [doc.title, `Reference: ${doc.reference}`, partyText('Provider', doc.provider), partyText('Client', doc.client), doc.intro]
  for (const section of doc.sections) {
    out.push(`${section.number}. ${section.heading}`)
    for (const p of section.paragraphs) {
      out.push(`${p.number ? `${p.number} ` : ''}${p.text}`)
      for (const b of p.bullets) out.push(`- ${b}`)
    }
  }
  out.push('Schedule 1. Services and fees')
  for (const line of doc.services.lines) {
    out.push(`${line.title} | ${line.detail ?? ''} | ${line.qty} x ${money(line.unit_price)} | ${money(line.amount)}${line.monthly ? ' a month' : ''}`)
  }
  const s = doc.services
  out.push(`One-off: ${money(s.one_off_subtotal)} + VAT ${s.vat_rate}% ${money(s.one_off_vat)} = ${money(s.one_off_total)}`)
  out.push(`Monthly: ${money(s.monthly_subtotal)} + VAT ${s.vat_rate}% ${money(s.monthly_vat)} = ${money(s.monthly_total)}`)
  if (s.payment_terms) out.push(`Payment: ${s.payment_terms}`)
  for (const section of doc.schedules) {
    out.push(`Schedule ${section.number}. ${section.heading}`)
    for (const p of section.paragraphs) {
      out.push(p.text)
      for (const b of p.bullets) out.push(`- ${b}`)
    }
  }
  return out.map((line) => line.normalize('NFC')).join('\n')
}

/** A short form of the hash for printing: first 8 and last 8 hex characters. */
export function shortHash(hash: string | null | undefined): string {
  if (!hash) return ''
  return hash.length > 20 ? `${hash.slice(0, 8)}…${hash.slice(-8)}` : hash
}
