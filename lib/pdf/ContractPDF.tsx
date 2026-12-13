import { Document, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { contractDate, money } from '@/lib/contracts/render'
import { SIGNATURE_BOX } from '@/lib/contracts/signature'
import type { ContractEvent, ContractParty, RenderedContract, RenderedSection } from '@/lib/contracts/types'
import { TrailheadMark } from '@/lib/pdf/brand'

/**
 * The service agreement as a PDF: numbered clauses, Schedule 1 (services and
 * fees) built from the deal, the other schedules, a signature page with both
 * signatures, and a signing certificate with the document hash and audit
 * trail. The same renderer serves previews (no client signature yet) and the
 * signed copy that is stored, filed and emailed.
 *
 * react-pdf notes as lib/pdf/QuotePDF.tsx: no lineHeight anywhere (it doubles the gap in this version).
 */

const ink = '#0f172a'
const body = '#334155'
const muted = '#64748b'
const hair = '#e2e8f0'
const blue = '#0EA5E9'

const s = StyleSheet.create({
  page: { paddingTop: 40, paddingBottom: 64, paddingHorizontal: 48, fontFamily: 'Helvetica', fontSize: 9.5, color: ink },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 22 },
  lockup: { flexDirection: 'row', alignItems: 'center' },
  companyName: { marginLeft: 10, fontSize: 13, fontFamily: 'Helvetica-Bold' },
  ref: { textAlign: 'right', color: muted, fontSize: 8.5 },
  title: { fontSize: 20, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  rule: { height: 2, width: 48, backgroundColor: blue, marginBottom: 16 },
  previewBanner: { marginBottom: 14, padding: 8, backgroundColor: '#FEF3C7', color: '#92400E', fontSize: 8.5 },
  parties: { flexDirection: 'row', marginBottom: 14 },
  party: { flex: 1, marginRight: 14, padding: 10, borderWidth: 0.75, borderColor: hair, borderRadius: 3 },
  partyLabel: { fontSize: 7.5, textTransform: 'uppercase', letterSpacing: 1, color: muted, marginBottom: 4 },
  partyName: { fontFamily: 'Helvetica-Bold', fontSize: 10.5, marginBottom: 3 },
  partyLine: { color: body, marginBottom: 1.5 },
  intro: { color: body, marginBottom: 12 },
  section: { marginTop: 8 },
  sectionHead: { fontFamily: 'Helvetica-Bold', fontSize: 10.5, marginBottom: 5 },
  para: { flexDirection: 'row', marginBottom: 5 },
  paraNum: { width: 28, color: muted },
  paraText: { flex: 1, color: body },
  bullet: { flexDirection: 'row', marginLeft: 28, marginBottom: 3 },
  bulletDot: { width: 10, color: blue },
  bulletText: { flex: 1, color: body },
  scheduleTitle: { fontSize: 13, fontFamily: 'Helvetica-Bold', marginBottom: 4, marginTop: 4 },
  th: { flexDirection: 'row', borderBottom: `1 solid #cbd5e1`, paddingBottom: 5, marginBottom: 2 },
  thText: { fontSize: 7.5, textTransform: 'uppercase', letterSpacing: 0.8, color: muted },
  tr: { flexDirection: 'row', borderBottom: `0.5 solid ${hair}`, paddingVertical: 5 },
  colDesc: { width: '56%', paddingRight: 8 },
  colQty: { width: '10%', textAlign: 'right' },
  colUnit: { width: '16%', textAlign: 'right' },
  colAmt: { width: '18%', textAlign: 'right' },
  detail: { color: muted, fontSize: 8, marginTop: 2 },
  totals: { marginTop: 10, marginLeft: 'auto', width: 240 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  totalStrong: { flexDirection: 'row', justifyContent: 'space-between', borderTop: `1 solid ${ink}`, paddingTop: 5, marginTop: 2, fontFamily: 'Helvetica-Bold' },
  payTerms: { marginTop: 12, color: body },
  signGrid: { flexDirection: 'row', marginTop: 12 },
  signCell: { flex: 1, marginRight: 18, padding: 12, borderWidth: 0.75, borderColor: hair, borderRadius: 3 },
  signLabel: { fontSize: 7.5, textTransform: 'uppercase', letterSpacing: 1, color: muted, marginBottom: 6 },
  signBox: { height: 62, borderBottomWidth: 0.75, borderColor: ink, justifyContent: 'flex-end', marginBottom: 6 },
  signTyped: { fontFamily: 'Times-Italic', fontSize: 20, color: ink, marginBottom: 6 },
  signMeta: { color: body, marginBottom: 2 },
  signPending: { color: muted, fontSize: 8.5, marginBottom: 8 },
  certTitle: { fontSize: 15, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  certRow: { flexDirection: 'row', borderBottom: `0.5 solid ${hair}`, paddingVertical: 5 },
  certKey: { width: 130, color: muted },
  certVal: { flex: 1, color: ink },
  mono: { fontFamily: 'Courier', fontSize: 8.5 },
  footer: { position: 'absolute', bottom: 26, left: 48, right: 48, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: muted },
})

export interface ContractPdfSigner {
  name: string
  role: string | null
  email: string | null
  svg: string | null
  signed_at: string | null
  ip?: string | null
  user_agent?: string | null
}

export interface ContractPdfInput {
  doc: RenderedContract
  /** CT-0001, or null on a preview. */
  number: string | null
  hash: string | null
  provider: ContractPdfSigner | null
  client: ContractPdfSigner | null
  events?: ContractEvent[]
  /** Not yet signed: shows a banner and no certificate page. */
  preview?: boolean
  /** Where a standalone contract is signed online. */
  signUrl?: string | null
}

/** "13 December 2026, 11:42:05 UTC". UTC on purpose: the audit record should not depend on a timezone database. */
function stamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${contractDate(d.toISOString().slice(0, 10))}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`
}

function PartyBox({ label, party }: { label: string; party: ContractParty }) {
  return (
    <View style={s.party}>
      <Text style={s.partyLabel}>{label}</Text>
      <Text style={s.partyName}>{party.legal_name}</Text>
      {party.company_number ? <Text style={s.partyLine}>Company number {party.company_number}</Text> : null}
      {party.address ? <Text style={s.partyLine}>{party.address}</Text> : null}
      {party.email ? <Text style={s.partyLine}>{party.email}</Text> : null}
    </View>
  )
}

function Section({ section, scheduleNumber }: { section: RenderedSection; scheduleNumber?: string }) {
  return (
    <View style={s.section}>
      {scheduleNumber ? (
        section.heading ? <Text style={s.sectionHead}>{section.heading}</Text> : null
      ) : (
        <Text style={s.sectionHead} minPresenceAhead={40}>
          {section.number}. {section.heading}
        </Text>
      )}
      {section.paragraphs.map((p, i) => (
        <View key={i}>
          <View style={s.para} wrap={p.text.length > 700}>
            {p.number ? <Text style={s.paraNum}>{p.number}</Text> : null}
            {p.text ? <Text style={s.paraText}>{p.text}</Text> : null}
          </View>
          {p.bullets.map((b, j) => (
            <View key={j} style={s.bullet} wrap={false}>
              <Text style={s.bulletDot}>•</Text>
              <Text style={s.bulletText}>{b}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

function SignatureMark({ svg, name }: { svg: string | null; name: string }) {
  if (svg) {
    return (
      <Svg width={180} height={60} viewBox={`0 0 ${SIGNATURE_BOX.width} ${SIGNATURE_BOX.height}`}>
        <Path d={svg} stroke={ink} strokeWidth={4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    )
  }
  return <Text style={s.signTyped}>{name}</Text>
}

function SignatureCell({ label, party, signer }: { label: string; party: ContractParty; signer: ContractPdfSigner | null }) {
  return (
    <View style={s.signCell} wrap={false}>
      <Text style={s.signLabel}>Signed for {label}</Text>
      <Text style={s.partyName}>{party.legal_name}</Text>
      <View style={s.signBox}>{signer?.signed_at ? <SignatureMark svg={signer.svg} name={signer.name} /> : null}</View>
      {signer?.signed_at ? (
        <>
          <Text style={s.signMeta}>
            {signer.name}
            {signer.role ? `, ${signer.role}` : ''}
          </Text>
          <Text style={s.signMeta}>Signed electronically {stamp(signer.signed_at)}</Text>
        </>
      ) : (
        <>
          <Text style={s.signPending}>Awaiting signature</Text>
          <Text style={s.signMeta}>Name: {party.signatory_name ?? ''}</Text>
          {party.signatory_role ? <Text style={s.signMeta}>Role: {party.signatory_role}</Text> : null}
        </>
      )}
    </View>
  )
}

const EVENT_LABEL: Record<string, string> = {
  created: 'Created',
  issued: 'Issued for signature',
  viewed: 'Opened by the client',
  provider_signed: 'Signed for the Provider (pre-authorised signature)',
  client_signed: 'Signed by the client',
  pdf_stored: 'Signed copy stored',
  emailed: 'Signed copy emailed',
  drive_filed: 'Filed to Google Drive',
  voided: 'Voided',
}

function ContractDocument(input: ContractPdfInput) {
  const { doc } = input
  const sv = doc.services
  const footerLeft = `${doc.provider.legal_name} · ${doc.title}${input.number ? ` · ${input.number}` : ''}`
  const events = (input.events ?? []).filter((e) => e.type !== 'pdf_stored' && e.type !== 'emailed' && e.type !== 'drive_filed')

  return (
    <Document title={`${doc.title} ${input.number ?? doc.reference}`} author={doc.provider.legal_name} subject={doc.title}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View style={s.lockup}>
            <TrailheadMark size={28} />
            <Text style={s.companyName}>{doc.provider.legal_name}</Text>
          </View>
          <View>
            {input.number ? <Text style={s.ref}>Agreement {input.number}</Text> : null}
            <Text style={s.ref}>Reference {doc.reference}</Text>
          </View>
        </View>

        <Text style={s.title}>{doc.title}</Text>
        <View style={s.rule} />

        {input.preview ? (
          <Text style={s.previewBanner}>
            Preview. This agreement is not in force until it has been signed by both parties.{input.signUrl ? ` Sign online: ${input.signUrl}` : ''}
          </Text>
        ) : null}

        <View style={s.parties}>
          <PartyBox label="Provider" party={doc.provider} />
          <PartyBox label="Client" party={doc.client} />
        </View>

        <Text style={s.intro}>{doc.intro}</Text>

        {doc.sections.map((section) => (
          <Section key={section.number} section={section} />
        ))}

        <View break>
          <Text style={s.scheduleTitle}>Schedule 1. Services and fees</Text>
          <View style={s.rule} />
          <View style={s.th}>
            <Text style={[s.thText, s.colDesc]}>Service</Text>
            <Text style={[s.thText, s.colQty]}>Qty</Text>
            <Text style={[s.thText, s.colUnit]}>Price</Text>
            <Text style={[s.thText, s.colAmt]}>Amount</Text>
          </View>
          {sv.lines.map((line, i) => (
            <View key={i} style={s.tr} wrap={false}>
              <View style={s.colDesc}>
                <Text>{line.title}</Text>
                {line.detail ? <Text style={s.detail}>{line.detail}</Text> : null}
              </View>
              <Text style={s.colQty}>{line.qty}</Text>
              <Text style={s.colUnit}>{money(line.unit_price)}</Text>
              <Text style={s.colAmt}>{line.amount === 0 ? 'Included' : `${money(line.amount)}${line.monthly ? ' /mo' : ''}`}</Text>
            </View>
          ))}
          <View style={s.totals}>
            {sv.one_off_subtotal > 0 ? (
              <>
                <View style={s.totalRow}>
                  <Text>One-off fees</Text>
                  <Text>{money(sv.one_off_subtotal)}</Text>
                </View>
                {sv.vat_rate > 0 ? (
                  <View style={s.totalRow}>
                    <Text>VAT ({sv.vat_rate}%)</Text>
                    <Text>{money(sv.one_off_vat)}</Text>
                  </View>
                ) : null}
                <View style={s.totalStrong}>
                  <Text>One-off total</Text>
                  <Text>{money(sv.one_off_total)}</Text>
                </View>
              </>
            ) : null}
            {sv.monthly_subtotal > 0 ? (
              <View style={[s.totalStrong, { marginTop: sv.one_off_subtotal > 0 ? 10 : 2 }]}>
                <Text>Monthly fee{sv.vat_rate > 0 ? ' incl. VAT' : ''}</Text>
                <Text>{money(sv.monthly_total)}</Text>
              </View>
            ) : null}
          </View>
          {sv.payment_terms ? <Text style={s.payTerms}>Payment: {sv.payment_terms}</Text> : null}

          {doc.schedules.map((section) => (
            <View key={section.number} style={{ marginTop: 18 }}>
              <Text style={s.scheduleTitle}>
                Schedule {section.number}. {section.heading}
              </Text>
              <View style={s.rule} />
              <Section section={{ ...section, heading: '' }} scheduleNumber={section.number} />
            </View>
          ))}
        </View>

        <View break>
          <Text style={s.scheduleTitle}>Signatures</Text>
          <View style={s.rule} />
          <Text style={s.intro}>
            Signed electronically by the parties. Each signatory confirms they are authorised to sign for the party named, and the parties agree that electronic signatures are binding.
          </Text>
          <View style={s.signGrid}>
            <SignatureCell label="the Provider" party={doc.provider} signer={input.provider} />
            <SignatureCell label="the Client" party={doc.client} signer={input.client} />
          </View>
        </View>

        {!input.preview && input.client?.signed_at ? (
          <View break>
            <Text style={s.certTitle}>Signing certificate</Text>
            <View style={s.rule} />
            <View style={s.certRow}>
              <Text style={s.certKey}>Agreement</Text>
              <Text style={s.certVal}>
                {doc.title}, {input.number ?? ''} (reference {doc.reference})
              </Text>
            </View>
            <View style={s.certRow}>
              <Text style={s.certKey}>Document hash (SHA-256)</Text>
              <Text style={[s.certVal, s.mono]}>{input.hash ?? ''}</Text>
            </View>
            <View style={s.certRow}>
              <Text style={s.certKey}>Client signatory</Text>
              <Text style={s.certVal}>
                {input.client.name}
                {input.client.role ? `, ${input.client.role}` : ''}
                {input.client.email ? ` <${input.client.email}>` : ''}
              </Text>
            </View>
            <View style={s.certRow}>
              <Text style={s.certKey}>Client signed</Text>
              <Text style={s.certVal}>{stamp(input.client.signed_at)}</Text>
            </View>
            <View style={s.certRow}>
              <Text style={s.certKey}>IP address</Text>
              <Text style={s.certVal}>{input.client.ip ?? 'Not recorded'}</Text>
            </View>
            <View style={s.certRow}>
              <Text style={s.certKey}>Device</Text>
              <Text style={s.certVal}>{input.client.user_agent ?? 'Not recorded'}</Text>
            </View>
            <View style={s.certRow}>
              <Text style={s.certKey}>Method</Text>
              <Text style={s.certVal}>
                {input.client.svg ? 'Typed name and drawn signature' : 'Typed name'}, after reviewing the full text and ticking to agree to it and to sign electronically.
              </Text>
            </View>
            {input.provider?.signed_at ? (
              <View style={s.certRow}>
                <Text style={s.certKey}>Provider signatory</Text>
                <Text style={s.certVal}>
                  {input.provider.name}
                  {input.provider.role ? `, ${input.provider.role}` : ''}, signature applied {stamp(input.provider.signed_at)}
                </Text>
              </View>
            ) : null}
            {events.length > 0 ? (
              <View style={{ marginTop: 14 }}>
                <Text style={s.sectionHead}>Audit trail</Text>
                {events.map((e) => (
                  <View key={e.id} style={s.certRow} wrap={false}>
                    <Text style={s.certKey}>{stamp(e.created_at)}</Text>
                    <Text style={s.certVal}>
                      {EVENT_LABEL[e.type] ?? e.type}
                      {e.ip ? ` · IP ${e.ip}` : ''}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            <Text style={[s.intro, { marginTop: 14 }]}>
              The document hash is taken over the full text of the agreement as shown to the client before signing. Any change to the text produces a different hash.
            </Text>
          </View>
        ) : null}

        <View style={s.footer} fixed>
          <Text>{footerLeft}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}

export async function renderContractPdf(input: ContractPdfInput): Promise<Buffer> {
  return renderToBuffer(<ContractDocument {...input} />)
}
