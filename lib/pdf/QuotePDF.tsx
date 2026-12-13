import { Document, Link, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { COMPANY, TrailheadMark } from '@/lib/pdf/brand'
import { gbp, longDate, noteLines } from '@/lib/quotes/format'
import { selectionTotals } from '@/lib/quotes/selection'
import { priceLine, priceShape } from '@/lib/quotes/price-shape'
import type { PublicQuote, PublicQuoteAcceptance, PublicQuoteItem } from '@/lib/types'

/**
 * Client proposal PDF. Takes a PublicQuote, never a Quote, so it is
 * structurally unable to print internal fields (internal_notes, estimated
 * hours, complexity breakdown, AI drafts). The same renderer serves the public
 * download, the signed copy emailed on acceptance and the OS download.
 *
 * Laid out like the invoice PDF: mark and company top left, QUOTE and the
 * dates top right, a lines table with totals, and a dark "accept online" box
 * linking to the client page while the quote is open.
 *
 * react-pdf 4.x notes:
 * - lineHeight must NOT sit on the page style: it silently suppresses the
 *   fixed footer (see lib/reports/pdf.tsx). It lives on paragraphs.
 * - lineHeight inside a wrap={false} block roughly doubles the line gap in
 *   this version, so those blocks (items, panels, lists) use the default.
 * - The page's paddingBottom (64) is well above the footer (bottom 24), so
 *   body content never runs under it.
 */

const s = StyleSheet.create({
  // Same page, header, table and pay-box treatment as lib/pdf/InvoicePDF.tsx.
  page: { paddingTop: 36, paddingBottom: 64, paddingHorizontal: 36, fontFamily: 'Helvetica', fontSize: 10, color: '#0f172a' },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 24 },
  brandLockup: { flexDirection: 'row', alignItems: 'flex-start' },
  brandMark: { marginRight: 10 },
  companyName: { fontSize: 16, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  muted: { color: '#475569', marginBottom: 2 },
  faint: { color: '#64748b' },
  heading: { fontSize: 24, fontFamily: 'Helvetica-Bold', letterSpacing: 2, marginBottom: 2, textAlign: 'right' },
  number: { fontSize: 14, fontFamily: 'Helvetica-Bold', marginBottom: 6, textAlign: 'right' },
  metaRight: { color: '#475569', marginBottom: 2, textAlign: 'right' },
  stamp: { marginTop: 8, marginLeft: 'auto', borderWidth: 2, borderColor: '#059669', color: '#059669', fontFamily: 'Helvetica-Bold', fontSize: 12, letterSpacing: 2, paddingVertical: 3, paddingHorizontal: 10 },
  sectionTitle: { fontSize: 8, textTransform: 'uppercase', letterSpacing: 1, color: '#64748b', marginBottom: 4 },
  metaGrid: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 20 },
  metaBlock: { width: '48%' },
  title: { fontSize: 15, fontFamily: 'Helvetica-Bold', marginBottom: 6 },
  summary: { color: '#334155', lineHeight: 1.45, marginBottom: 16 },
  tableHeader: { flexDirection: 'row', borderBottom: '1 solid #cbd5e1', paddingBottom: 6, marginBottom: 2 },
  th: { fontSize: 8, textTransform: 'uppercase', letterSpacing: 0.8, color: '#64748b' },
  tableRow: { flexDirection: 'row', borderBottom: '0.5 solid #e2e8f0', paddingVertical: 6 },
  colDescription: { width: '52%', paddingRight: 8 },
  colQty: { width: '10%', textAlign: 'right' },
  colUnit: { width: '18%', textAlign: 'right' },
  colTotal: { width: '20%', textAlign: 'right' },
  optionalTag: { fontSize: 7.5, color: '#64748b', marginTop: 1 },
  summaryBox: { marginTop: 14, marginLeft: 'auto', width: 220 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', borderTop: '1 solid #0f172a', paddingTop: 8, marginTop: 4, fontFamily: 'Helvetica-Bold' },
  extrasNote: { marginTop: 4, fontSize: 8, color: '#64748b', textAlign: 'right' },
  payBox: { marginTop: 20, padding: 12, borderRadius: 4, backgroundColor: '#0F172A', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  payTitle: { color: '#FFFFFF', fontSize: 11, fontFamily: 'Helvetica-Bold', marginBottom: 3 },
  paySub: { color: '#CBD5E1', fontSize: 8 },
  payButton: { backgroundColor: '#0EA5E9', color: '#FFFFFF', fontSize: 10, fontFamily: 'Helvetica-Bold', paddingVertical: 7, paddingHorizontal: 14, borderRadius: 3, textDecoration: 'none' },
  payUrl: { marginTop: 4, fontSize: 7, color: '#64748b' },
  block: { marginTop: 20, paddingTop: 12, borderTop: '1 solid #e2e8f0' },
  h2: { fontSize: 12, fontFamily: 'Helvetica-Bold', marginBottom: 10 },
  item: { borderLeftWidth: 2, borderColor: '#0EA5E9', paddingLeft: 10, marginBottom: 12 },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  itemTitle: { fontFamily: 'Helvetica-Bold', flex: 1, paddingRight: 8 },
  itemMeta: { fontSize: 8, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 3 },
  itemDetail: { color: '#334155', marginBottom: 3 },
  bulletRow: { flexDirection: 'row', marginBottom: 2 },
  bullet: { width: 10, color: '#0EA5E9' },
  bulletText: { flex: 1, color: '#334155' },
  accept: { marginTop: 20, border: '1 solid #cbd5e1', borderRadius: 4, padding: 12 },
  signRow: { flexDirection: 'row', marginTop: 18 },
  signCell: { flex: 1, marginRight: 14 },
  signLine: { borderBottomWidth: 0.75, borderColor: '#0f172a', height: 22, marginBottom: 4 },
  footer: { position: 'absolute', bottom: 24, left: 36, right: 36, flexDirection: 'row', justifyContent: 'space-between', fontSize: 8, color: '#64748b' },
})

function itemPrice(item: PublicQuoteItem): string {
  return item.included ? 'Included' : item.monthly ? `${gbp(item.line_total)} a month` : gbp(item.line_total)
}

function Footer({ quote }: { quote: PublicQuote }) {
  return (
    <View style={s.footer} fixed>
      <Text>
        {quote.company.name} · {quote.quote_number}
      </Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

function ProposalDocument({
  quote,
  selectedIds,
  acceptance,
  proposalUrl,
}: {
  quote: PublicQuote
  selectedIds: string[]
  acceptance: PublicQuoteAcceptance | null
  proposalUrl: string | null
}) {
  // An accepted proposal always prints what was accepted, whatever was asked for.
  const selection = acceptance ? acceptance.selected_line_item_ids : selectedIds
  const totals = selectionTotals(quote.items, selection, quote.vat_rate)
  const shape = priceShape(totals.total, totals.monthly.total)
  const counted = new Set(totals.counted_ids)
  const chosen = quote.items.filter((item) => counted.has(item.id))
  const notChosen = quote.items.filter((item) => item.optional && !counted.has(item.id))
  const notes = noteLines(quote.client_notes)
  const company = quote.prepared_for.company
  const number = quote.company.number ?? COMPANY.number
  const detailed = chosen.filter((item) => item.detail || item.deliverables.length > 0 || item.duration)
  const canAccept = quote.state === 'open' && Boolean(proposalUrl)

  return (
    <Document title={`Quote ${quote.quote_number}`} author={quote.company.name} subject={quote.title}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View style={s.brandLockup}>
            <View style={s.brandMark}>
              <TrailheadMark size={32} />
            </View>
            <View>
              <Text style={s.companyName}>{quote.company.name}</Text>
              <Text style={s.muted}>Registered in England and Wales. Company number {number}.</Text>
              {quote.company.email ? <Text style={s.muted}>{quote.company.email}</Text> : null}
            </View>
          </View>
          <View>
            <Text style={s.heading}>QUOTE</Text>
            <Text style={s.number}>{quote.quote_number}</Text>
            <Text style={s.metaRight}>Issued {longDate(quote.issue_date)}</Text>
            {quote.valid_until ? <Text style={s.metaRight}>Valid until {longDate(quote.valid_until)}</Text> : null}
            {quote.estimated_timeline ? <Text style={s.metaRight}>Timeline: {quote.estimated_timeline}</Text> : null}
            {acceptance ? <Text style={s.stamp}>ACCEPTED</Text> : null}
          </View>
        </View>

        <View style={s.metaGrid}>
          <View style={s.metaBlock}>
            <Text style={s.sectionTitle}>Prepared for</Text>
            <Text>{company ?? 'You'}</Text>
            {quote.prepared_for.contact_first_name ? <Text style={s.muted}>For the attention of {quote.prepared_for.contact_first_name}</Text> : null}
          </View>
        </View>

        <Text style={s.title}>{quote.title}</Text>
        {quote.summary ? <Text style={s.summary}>{quote.summary}</Text> : null}

        <View>
          <View style={s.tableHeader}>
            <Text style={[s.th, s.colDescription]}>Description</Text>
            <Text style={[s.th, s.colQty]}>Qty</Text>
            <Text style={[s.th, s.colUnit]}>Unit price</Text>
            <Text style={[s.th, s.colTotal]}>Amount</Text>
          </View>
          {chosen.map((item) => (
            <View key={item.id} style={s.tableRow} wrap={false}>
              <View style={s.colDescription}>
                <Text>{item.title}</Text>
                {item.optional ? <Text style={s.optionalTag}>Optional extra</Text> : null}
              </View>
              <Text style={s.colQty}>{item.qty}</Text>
              <Text style={s.colUnit}>{item.included ? '' : gbp(item.unit_price)}</Text>
              <Text style={s.colTotal}>{itemPrice(item)}</Text>
            </View>
          ))}
        </View>

        <View style={s.summaryBox} wrap={false}>
          {shape !== 'monthly' ? (
            <>
              <View style={s.summaryRow}>
                <Text>{shape === 'both' ? 'One-off subtotal' : 'Subtotal'}</Text>
                <Text>{gbp(totals.subtotal)}</Text>
              </View>
              {quote.vat_rate > 0 ? (
                <View style={s.summaryRow}>
                  <Text>VAT ({quote.vat_rate}%)</Text>
                  <Text>{gbp(totals.vat_amount)}</Text>
                </View>
              ) : null}
              <View style={s.totalRow}>
                <Text>{shape === 'both' ? 'One-off total' : 'Total'}</Text>
                <Text>{gbp(totals.total)}</Text>
              </View>
            </>
          ) : (
            <>
              <View style={s.summaryRow}>
                <Text>Monthly subtotal</Text>
                <Text>{gbp(totals.monthly.subtotal)}</Text>
              </View>
              {quote.vat_rate > 0 ? (
                <View style={s.summaryRow}>
                  <Text>VAT ({quote.vat_rate}%)</Text>
                  <Text>{gbp(totals.monthly.vat_amount)}</Text>
                </View>
              ) : null}
            </>
          )}
          {shape !== 'one_off' ? (
            <View style={s.totalRow}>
              <Text>Each month{quote.vat_rate > 0 ? ' incl. VAT' : ''}</Text>
              <Text>{gbp(totals.monthly.total)}</Text>
            </View>
          ) : null}
          {shape !== 'one_off' ? (
            <Text style={s.extrasNote}>
              {shape === 'monthly' ? 'Nothing to pay upfront. ' : ''}Monthly fees are invoiced each month and paid by Direct Debit.
            </Text>
          ) : null}
          {notChosen.length > 0 ? (
            <Text style={s.extrasNote}>
              {notChosen.length} optional extra{notChosen.length === 1 ? '' : 's'} not included, listed below
            </Text>
          ) : null}
        </View>

        {canAccept && proposalUrl ? (
          <View wrap={false}>
            <View style={s.payBox}>
              <View>
                <Text style={s.payTitle}>
                  Accept {priceLine(totals.total, totals.monthly.total)} online
                </Text>
                <Text style={s.paySub}>Switch options on or off, see the total update, and accept in a couple of clicks.</Text>
              </View>
              <Link src={proposalUrl} style={s.payButton}>
                View and accept
              </Link>
            </View>
            <Link src={proposalUrl} style={s.payUrl}>
              {proposalUrl}
            </Link>
          </View>
        ) : null}

        {notChosen.length > 0 ? (
          <View style={s.block} wrap={false}>
            <Text style={s.sectionTitle}>Also available</Text>
            {notChosen.map((item) => (
              <View key={item.id} style={s.tableRow}>
                <Text style={s.colDescription}>{item.title}</Text>
                <Text style={s.colQty} />
                <Text style={s.colUnit} />
                <Text style={s.colTotal}>+{itemPrice(item)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {quote.payment_terms ? (
          <View style={s.block} wrap={false}>
            <Text style={s.sectionTitle}>Payment terms</Text>
            <Text>{quote.payment_terms}</Text>
          </View>
        ) : null}

        {notes.length > 0 ? (
          <View style={s.block} wrap={false}>
            <Text style={s.sectionTitle}>Good to know</Text>
            {notes.map((line, index) => (
              <View key={index} style={s.bulletRow}>
                <Text style={s.bullet}>•</Text>
                <Text style={s.bulletText}>{line}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {detailed.length > 0 ? (
          <View break>
            <Text style={s.h2}>What you get</Text>
            {detailed.map((item) => (
              <View key={item.id} style={s.item} wrap={false}>
                <View style={s.itemHead}>
                  <Text style={s.itemTitle}>{item.title}</Text>
                  <Text>{itemPrice(item)}</Text>
                </View>
                {item.duration ? <Text style={s.itemMeta}>{item.duration}</Text> : null}
                {item.detail ? <Text style={s.itemDetail}>{item.detail}</Text> : null}
                {item.deliverables.map((deliverable) => (
                  <View key={deliverable} style={s.bulletRow}>
                    <Text style={s.bullet}>•</Text>
                    <Text style={s.bulletText}>{deliverable}</Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        ) : null}

        <View style={s.accept} wrap={false}>
          <Text style={s.sectionTitle}>Acceptance</Text>
          {acceptance ? (
            <>
              <Text style={{ fontFamily: 'Helvetica-Bold', marginBottom: 2 }}>
                Accepted by {acceptance.signer_name} on {longDate(acceptance.accepted_at)}
              </Text>
              <Text style={s.faint}>
                Accepted online. {shape === 'monthly' ? 'Agreed' : 'Total agreed'}: {priceLine(acceptance.total, totals.monthly.total)}
                {quote.vat_rate > 0 ? ' including VAT' : ''}.
              </Text>
            </>
          ) : (
            <>
              <Text style={s.faint}>
                Accept online from your quote link, or sign below and return a copy to {quote.company.email ?? COMPANY.email}.
              </Text>
              <View style={s.signRow}>
                <View style={s.signCell}>
                  <View style={s.signLine} />
                  <Text style={s.faint}>Accepted by</Text>
                </View>
                <View style={s.signCell}>
                  <View style={s.signLine} />
                  <Text style={s.faint}>Signature</Text>
                </View>
                <View style={[s.signCell, { marginRight: 0, flex: 0.6 }]}>
                  <View style={s.signLine} />
                  <Text style={s.faint}>Date</Text>
                </View>
              </View>
            </>
          )}
        </View>

        <Footer quote={quote} />
      </Page>
    </Document>
  )
}

export async function renderQuotePdf(input: {
  quote: PublicQuote
  selectedIds: string[]
  acceptance?: PublicQuote['acceptance']
  /** Client page. Printed as a "View and accept" button while the quote is open. */
  proposalUrl?: string | null
}): Promise<Buffer> {
  return renderToBuffer(
    <ProposalDocument
      quote={input.quote}
      selectedIds={input.selectedIds}
      acceptance={input.acceptance ?? null}
      proposalUrl={input.proposalUrl ?? null}
    />
  )
}

export function proposalPdfFilename(quote: Pick<PublicQuote, 'quote_number'>): string {
  return `Trailhead-Proposal-${quote.quote_number.replace(/[^A-Za-z0-9_-]/g, '')}.pdf`
}
