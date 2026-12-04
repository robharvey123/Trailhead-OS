import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { BRAND, COMPANY, TrailheadLockup } from '@/lib/pdf/brand'

/** Dividend voucher (one per shareholder) and the board minute declaring it. */

const styles = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 56, paddingHorizontal: 52, fontSize: 10.5, color: BRAND.ink, fontFamily: 'Helvetica', lineHeight: 1.5 },
  rule: { marginTop: 10, height: 2, backgroundColor: BRAND.blue, borderRadius: 1 },
  title: { fontSize: 18, fontFamily: 'Helvetica-Bold', marginTop: 20, marginBottom: 4, color: BRAND.navy },
  muted: { color: BRAND.muted },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BRAND.line, paddingVertical: 6 },
  label: { width: '45%', color: BRAND.muted },
  value: { width: '55%', fontFamily: 'Helvetica-Bold' },
  para: { marginTop: 10 },
  sign: { marginTop: 40, width: 220, borderTopWidth: 1, borderTopColor: BRAND.ink, paddingTop: 4 },
  footer: { position: 'absolute', bottom: 28, left: 52, right: 52, fontSize: 8, color: BRAND.muted, textAlign: 'center' },
})

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))
const money = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const perShare = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`

export interface DividendDoc {
  companyName: string
  companyNumber: string
  registeredOffice: string
  reference: string
  declaredOn: string
  shareClass: string
  perShare: number
  total: number
  totalShares: number
  directors: string[]
  reservesAvailable: number | null
}

function Footer({ doc }: { doc: DividendDoc }) {
  return (
    <Text style={styles.footer} fixed>
      {doc.companyName}. Company number {doc.companyNumber}. {COMPANY.registered}. {doc.registeredOffice}
    </Text>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  )
}

export async function renderVoucherPdf(doc: DividendDoc, holder: { name: string; address: string | null; shares: number; amount: number }): Promise<Buffer> {
  return renderToBuffer(
    <Document title={`Dividend voucher ${doc.reference}, ${holder.name}`}>
      <Page size="A4" style={styles.page}>
        <TrailheadLockup />
        <View style={styles.rule} />
        <Text style={styles.title}>Dividend voucher</Text>
        <Text style={styles.muted}>
          {doc.companyName}, company number {doc.companyNumber}
        </Text>
        <View style={{ marginTop: 16 }}>
          <Row label="Voucher" value={doc.reference} />
          <Row label="Shareholder" value={holder.name} />
          {holder.address ? <Row label="Address" value={holder.address} /> : null}
          <Row label="Date declared and paid" value={longDate(doc.declaredOn)} />
          <Row label="Share class" value={doc.shareClass} />
          <Row label="Shares held" value={holder.shares.toLocaleString('en-GB')} />
          <Row label="Dividend per share" value={perShare(doc.perShare)} />
          <Row label="Dividend payable" value={money(holder.amount)} />
        </View>
        <Text style={styles.para}>
          The directors of {doc.companyName} declared this interim dividend on {longDate(doc.declaredOn)} on the {doc.shareClass.toLowerCase()} shares of the company, payable to
          the shareholders on the register on that date. It is paid out of profits available for distribution.
        </Text>
        <Text style={styles.sign}>Director, for and on behalf of {doc.companyName}</Text>
        <Footer doc={doc} />
      </Page>
    </Document>
  )
}

export async function renderMinutesPdf(doc: DividendDoc): Promise<Buffer> {
  const chair = doc.directors[0] ?? 'The director'
  return renderToBuffer(
    <Document title={`Board minutes, dividend ${doc.reference}`}>
      <Page size="A4" style={styles.page}>
        <TrailheadLockup />
        <View style={styles.rule} />
        <Text style={styles.title}>Minutes of a meeting of the board of directors</Text>
        <Text style={styles.muted}>
          {doc.companyName}, company number {doc.companyNumber}, held at {doc.registeredOffice} on {longDate(doc.declaredOn)}
        </Text>
        <Text style={styles.para}>Present: {doc.directors.length > 0 ? doc.directors.join(', ') : '________________'}</Text>
        <Text style={styles.para}>1. {chair} took the chair and noted that a quorum was present.</Text>
        <Text style={styles.para}>
          2. The board considered the company&apos;s management accounts to {longDate(doc.declaredOn)}
          {doc.reservesAvailable != null ? `, which show profits available for distribution of ${money(doc.reservesAvailable)} after an estimate of corporation tax` : ''}, and was
          satisfied that the company has sufficient distributable reserves to pay the dividend below and will remain able to pay its debts as they fall due.
        </Text>
        <Text style={styles.para}>
          3. It was resolved that an interim dividend of {perShare(doc.perShare)} per {doc.shareClass.toLowerCase()} share be declared, payable on {longDate(doc.declaredOn)} to the
          shareholders on the register at that date: {doc.totalShares.toLocaleString('en-GB')} shares, {money(doc.total)} in total. Dividend vouchers are to be issued to each
          shareholder.
        </Text>
        <Text style={styles.para}>4. There being no further business, the meeting closed.</Text>
        <Text style={styles.sign}>{chair}, chair</Text>
        <Footer doc={doc} />
      </Page>
    </Document>
  )
}
