// Pure view-model for the quote list and the quote page: one row per quote and
// the summary cards. No IO, so it is unit tested. Mirrors lib/invoices/list.ts.
// Quotes are GBP today, but amounts are still kept per currency so a foreign
// quote can never be added into a sterling total.

import { formatInvoiceDate, daysBetween } from '@/lib/invoices/schedule'
import { sortCurrencies, type CurrencyAmounts } from '@/lib/invoices/list'
import { buildPublicItems } from '@/lib/quotes/projection'
import { defaultSelection, selectionTotals } from '@/lib/quotes/selection'
import { quoteDeleteHint } from '@/lib/quotes/remove'
import { roundMoney, type Quote } from '@/lib/types'

export type QuoteStage = 'draft' | 'open' | 'expired' | 'accepted' | 'declined'

export interface QuoteListAcceptance {
  quote_id: string
  signer_name: string
  accepted_at: string
  total: number
  manual: boolean
  /** Lines the client accepted, to work out the agreed monthly fee. */
  selected_line_item_ids?: string[] | null
}

export interface QuoteListEvent {
  quote_id: string
  type: string
  created_at: string
}

export type QuoteForList = Pick<
  Quote,
  | 'id'
  | 'quote_number'
  | 'title'
  | 'status'
  | 'issue_date'
  | 'valid_until'
  | 'line_items'
  | 'scope'
  | 'vat_rate'
  | 'account_id'
  | 'created_at'
  | 'updated_at'
  | 'sent_at'
  | 'public_token'
  | 'published_at'
  | 'view_count'
  | 'last_viewed_at'
  | 'first_viewed_at'
  | 'archived_at'
  | 'converted_invoice_id'
>

export interface QuoteRow {
  id: string
  number: string
  title: string
  client: string | null
  clientSub: string | null
  accountId: string | null
  currency: string
  /** One-off total at the default selection, or the accepted total once accepted. */
  value: number
  /** Monthly (retainer) total incl. VAT at the same selection; 0 when there are no monthly lines. */
  monthly: number
  /** Total with every optional item switched on, when that is higher. */
  maxValue: number | null
  hasOptional: boolean
  stage: QuoteStage
  statusLabel: string
  issueDate: string
  issueLabel: string
  validUntil: string | null
  validLabel: string
  validNote: string | null
  validTone: 'late' | 'soon' | 'normal'
  /** Date the quote was decided (accepted, declined or expired). */
  decidedOn: string | null
  activity: string
  hasLink: boolean
  views: number
  converted: boolean
  invoiceNumber: string | null
  /** Filed away: only listed under the Archived tab, left out of the open numbers. */
  archived: boolean
  /** Why delete is not offered (accepted or invoiced), or null when it is. */
  deleteBlocked: string | null
  sortKey: string
}

export interface QuoteKpis {
  open: CurrencyAmounts
  /** Monthly fees on open quotes, kept apart from the one-off amounts. */
  openMonthly: CurrencyAmounts
  expiringMonthly: CurrencyAmounts
  won90Monthly: CurrencyAmounts
  openCount: number
  openViewed: number
  expiring: CurrencyAmounts
  expiringCount: number
  soonestDays: number | null
  won90: CurrencyAmounts
  won90Count: number
  winRate: number | null
  decided90: number
}

function shortDate(iso: string): string {
  return formatInvoiceDate(iso.slice(0, 10)).replace(/ \d{4}$/, '')
}

function addTo(map: Map<string, number>, currency: string, amount: number) {
  map.set(currency, roundMoney((map.get(currency) ?? 0) + amount))
}

export function quoteStageOf(quote: Pick<Quote, 'status' | 'valid_until'>, today: string): QuoteStage {
  switch (quote.status) {
    case 'draft':
    case 'review':
      return 'draft'
    case 'accepted':
    case 'converted':
      return 'accepted'
    case 'declined':
    case 'rejected':
      return 'declined'
    case 'expired':
      return 'expired'
    default:
      return quote.valid_until && quote.valid_until.slice(0, 10) < today ? 'expired' : 'open'
  }
}

/** Totals a quote can show: at the default selection, and with every option on. */
export function quoteValues(
  quote: Pick<Quote, 'line_items' | 'scope' | 'vat_rate'>,
  acceptedIds?: readonly string[] | null
): { value: number; monthly: number; maxValue: number; hasOptional: boolean } {
  const items = buildPublicItems(quote.line_items ?? [], quote.scope ?? [])
  const vat = Number(quote.vat_rate) || 0
  const chosen = selectionTotals(items, acceptedIds ? [...acceptedIds] : defaultSelection(items), vat)
  const optional = items.filter((i) => i.optional)
  const maxValue = selectionTotals(items, optional.map((i) => i.id), vat).total
  return { value: chosen.total, monthly: roundMoney(chosen.monthly.total), maxValue, hasOptional: optional.length > 0 }
}

export function buildQuoteRows(input: {
  quotes: QuoteForList[]
  acceptances: QuoteListAcceptance[]
  events: QuoteListEvent[]
  names: Map<string, { client: string | null; sub: string | null }>
  invoices: Map<string, string>
  today: string
}): QuoteRow[] {
  const acceptanceBy = new Map(input.acceptances.map((a) => [a.quote_id, a]))
  const eventsBy = new Map<string, QuoteListEvent[]>()
  for (const e of input.events) eventsBy.set(e.quote_id, [...(eventsBy.get(e.quote_id) ?? []), e])

  return input.quotes.map((quote) => {
    const stage = quoteStageOf(quote, input.today)
    const acceptance = acceptanceBy.get(quote.id) ?? null
    const accepted = stage === 'accepted' && acceptance
    const values = quoteValues(quote, accepted && Array.isArray(acceptance.selected_line_item_ids) ? acceptance.selected_line_item_ids : null)
    const value = stage === 'accepted' && acceptance ? roundMoney(Number(acceptance.total) || 0) : values.value
    const names = input.names.get(quote.id) ?? { client: null, sub: null }
    const validUntil = quote.valid_until ? quote.valid_until.slice(0, 10) : null
    const converted = quote.status === 'converted'
    const invoiceNumber = input.invoices.get(quote.id) ?? null
    const events = (eventsBy.get(quote.id) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at))
    const views = quote.view_count ?? 0

    let decidedOn: string | null = null
    if (stage === 'accepted') decidedOn = (acceptance?.accepted_at ?? events.find((e) => e.type === 'accepted')?.created_at ?? quote.updated_at).slice(0, 10)
    else if (stage === 'declined') decidedOn = (events.find((e) => e.type === 'declined')?.created_at ?? quote.updated_at).slice(0, 10)
    else if (stage === 'expired') decidedOn = validUntil ?? quote.updated_at.slice(0, 10)

    let statusLabel: string
    switch (stage) {
      case 'draft':
        statusLabel = quote.status === 'review' ? 'Ready to send' : 'Draft'
        break
      case 'accepted':
        statusLabel = converted ? 'Invoiced' : decidedOn ? `Accepted ${shortDate(decidedOn)}` : 'Accepted'
        break
      case 'declined':
        statusLabel = 'Declined'
        break
      case 'expired':
        statusLabel = 'Expired'
        break
      default:
        statusLabel = views > 0 ? 'Viewed' : 'Sent'
    }

    let validNote: string | null = null
    let validTone: QuoteRow['validTone'] = 'normal'
    if (validUntil && (stage === 'open' || stage === 'draft')) {
      const d = daysBetween(input.today, validUntil)
      if (d < 0) {
        validNote = `Passed ${-d} day${d === -1 ? '' : 's'} ago`
        validTone = 'late'
      } else if (d === 0) {
        validNote = 'Expires today'
        validTone = 'soon'
      } else {
        validNote = `in ${d} day${d === 1 ? '' : 's'}`
        validTone = d <= 7 && stage === 'open' ? 'soon' : 'normal'
      }
    } else if (stage === 'expired' && validUntil) {
      const d = daysBetween(validUntil, input.today)
      validNote = d <= 0 ? 'Expired' : `${d} day${d === 1 ? '' : 's'} ago`
      validTone = 'late'
    }

    const bits: string[] = []
    const sentOn = quote.sent_at ?? quote.published_at ?? null
    if (stage === 'draft') {
      bits.push(`Created ${shortDate(quote.created_at ?? quote.issue_date)}`)
      if (quote.public_token) bits.push('link live')
    } else if (stage === 'accepted') {
      if (acceptance) bits.push(acceptance.manual ? 'Recorded in the OS' : `Accepted online by ${acceptance.signer_name}`)
      if (converted) bits.push(invoiceNumber ? `invoice ${invoiceNumber}` : 'invoiced')
    } else if (stage === 'declined') {
      bits.push(events.some((e) => e.type === 'declined') ? 'Declined online' : 'Marked declined')
    } else {
      if (views > 0) bits.push(`Viewed${views > 1 ? ` ${views}x` : ''}${quote.last_viewed_at ? `, last ${shortDate(quote.last_viewed_at)}` : ''}`)
      else if (quote.public_token) bits.push('Not opened')
      if (sentOn) bits.push(`sent ${shortDate(sentOn)}`)
      else if (!quote.public_token) bits.push('Sent outside the OS')
      if (events.some((e) => e.type === 'question')) bits.push('question asked')
    }
    const activity = bits.length ? bits.join(' · ').replace(/^./, (c) => c.toUpperCase()) : ''

    return {
      id: quote.id,
      number: quote.quote_number,
      title: quote.title,
      client: names.client,
      clientSub: names.sub,
      accountId: quote.account_id ?? null,
      currency: 'GBP',
      value,
      monthly: values.monthly,
      maxValue: values.hasOptional && values.maxValue > values.value + 0.005 && (stage === 'open' || stage === 'draft') ? values.maxValue : null,
      hasOptional: values.hasOptional,
      stage,
      statusLabel,
      issueDate: quote.issue_date,
      issueLabel: formatInvoiceDate(quote.issue_date),
      validUntil,
      validLabel: validUntil ? shortDate(validUntil) : 'No expiry',
      validNote,
      validTone,
      decidedOn,
      activity,
      hasLink: Boolean(quote.public_token),
      views,
      converted,
      invoiceNumber,
      archived: Boolean(quote.archived_at),
      deleteBlocked: quoteDeleteHint(quote),
      sortKey: `${quote.issue_date}|${quote.quote_number}`,
    }
  })
}

export function buildQuoteKpis(rows: QuoteRow[], today: string): QuoteKpis {
  const open = new Map<string, number>()
  const expiring = new Map<string, number>()
  const won = new Map<string, number>()
  const openMonthly = new Map<string, number>()
  const expiringMonthly = new Map<string, number>()
  const wonMonthly = new Map<string, number>()
  let openCount = 0
  let openViewed = 0
  let expiringCount = 0
  let soonestDays: number | null = null
  let won90Count = 0
  let decided90 = 0

  const cutoff = new Date(`${today}T12:00:00Z`)
  cutoff.setUTCDate(cutoff.getUTCDate() - 90)
  const since = cutoff.toISOString().slice(0, 10)

  for (const row of rows) {
    // An archived quote is filed away, so it is not "awaiting reply", but an
    // archived win still counts towards the 90-day win numbers.
    if (row.stage === 'open' && !row.archived) {
      if (row.value > 0) addTo(open, row.currency, row.value)
      if (row.monthly > 0) addTo(openMonthly, row.currency, row.monthly)
      openCount += 1
      if (row.views > 0) openViewed += 1
      if (row.validUntil) {
        const d = daysBetween(today, row.validUntil)
        if (d >= 0 && d <= 7) {
          if (row.value > 0) addTo(expiring, row.currency, row.value)
          if (row.monthly > 0) addTo(expiringMonthly, row.currency, row.monthly)
          expiringCount += 1
          soonestDays = soonestDays === null ? d : Math.min(soonestDays, d)
        }
      }
    }
    if ((row.stage === 'accepted' || row.stage === 'declined' || row.stage === 'expired') && row.decidedOn && row.decidedOn >= since) {
      decided90 += 1
      if (row.stage === 'accepted') {
        if (row.value > 0) addTo(won, row.currency, row.value)
        if (row.monthly > 0) addTo(wonMonthly, row.currency, row.monthly)
        won90Count += 1
      }
    }
  }

  return {
    open: sortCurrencies(open),
    openMonthly: sortCurrencies(openMonthly),
    expiringMonthly: sortCurrencies(expiringMonthly),
    won90Monthly: sortCurrencies(wonMonthly),
    openCount,
    openViewed,
    expiring: sortCurrencies(expiring),
    expiringCount,
    soonestDays,
    won90: sortCurrencies(won),
    won90Count,
    winRate: decided90 > 0 ? Math.round((won90Count / decided90) * 100) : null,
    decided90,
  }
}
