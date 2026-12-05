import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { BRAND, TrailheadLockup } from '@/lib/pdf/brand'
import type { Payslip } from './payroll'

/** A payslip: this month and year to date. */

const styles = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 56, paddingHorizontal: 52, fontSize: 10, color: BRAND.ink, fontFamily: 'Helvetica', lineHeight: 1.45 },
  rule: { marginTop: 10, height: 2, backgroundColor: BRAND.blue, borderRadius: 1 },
  title: { fontSize: 18, fontFamily: 'Helvetica-Bold', marginTop: 20, marginBottom: 2, color: BRAND.navy },
  muted: { color: BRAND.muted },
  grid: { flexDirection: 'row', marginTop: 14, gap: 24 },
  col: { flex: 1 },
  h: { fontFamily: 'Helvetica-Bold', color: BRAND.navy, marginTop: 16, marginBottom: 4 },
  row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BRAND.line, paddingVertical: 4 },
  label: { flex: 1, color: BRAND.muted },
  num: { width: 90, textAlign: 'right' },
  bold: { fontFamily: 'Helvetica-Bold' },
  netBox: { marginTop: 18, padding: 10, backgroundColor: BRAND.coolLight, flexDirection: 'row', justifyContent: 'space-between' },
  footer: { position: 'absolute', bottom: 28, left: 52, right: 52, fontSize: 8, color: BRAND.muted, textAlign: 'center' },
})

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const longDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`))
const money = (n: number) => `${n < 0 ? '-' : ''}£${Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export interface PayslipDoc {
  companyName: string
  payeReference: string | null
  payDate: string
  taxYear: string
  period: number
  employee: { name: string; niNumber: string | null; payrollId: string | null; address: string | null; isDirector: boolean }
  slip: Payslip
}

function Row({ label, now, ytd, bold }: { label: string; now: number; ytd?: number; bold?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={[styles.label, bold ? styles.bold : {}]}>{label}</Text>
      <Text style={[styles.num, bold ? styles.bold : {}]}>{money(now)}</Text>
      <Text style={[styles.num, styles.muted]}>{ytd == null ? '' : money(ytd)}</Text>
    </View>
  )
}

export async function renderPayslipPdf(doc: PayslipDoc): Promise<Buffer> {
  const s = doc.slip
  const y = s.details.ytd
  const deductions = s.tax + s.employeeNi + s.studentLoan + s.postgradLoan
  return renderToBuffer(
    <Document title={`Payslip ${doc.employee.name}, ${longDate(doc.payDate)}`}>
      <Page size="A4" style={styles.page}>
        <TrailheadLockup />
        <View style={styles.rule} />
        <Text style={styles.title}>Payslip</Text>
        <Text style={styles.muted}>
          {doc.companyName}
          {doc.payeReference ? `, employer PAYE reference ${doc.payeReference}` : ''}
        </Text>
        <View style={styles.grid}>
          <View style={styles.col}>
            <Text style={styles.bold}>{doc.employee.name}</Text>
            {doc.employee.address ? <Text>{doc.employee.address}</Text> : null}
            {doc.employee.isDirector ? <Text style={styles.muted}>Director</Text> : null}
          </View>
          <View style={styles.col}>
            <Text>Pay date: {longDate(doc.payDate)}</Text>
            <Text>
              Tax month {doc.period}, {doc.taxYear}
            </Text>
            <Text>Tax code: {s.taxCode}</Text>
            <Text>NI category: {s.niCategory}</Text>
            {doc.employee.niNumber ? <Text>NI number: {doc.employee.niNumber}</Text> : null}
            {doc.employee.payrollId ? <Text>Payroll ID: {doc.employee.payrollId}</Text> : null}
          </View>
        </View>

        <View style={[styles.row, { marginTop: 16, borderBottomColor: BRAND.navy }]}>
          <Text style={[styles.label, styles.bold]}> </Text>
          <Text style={[styles.num, styles.bold]}>This period</Text>
          <Text style={[styles.num, styles.bold]}>Year to date</Text>
        </View>
        <Text style={styles.h}>Pay</Text>
        <Row label="Salary" now={s.gross} ytd={y.gross} />
        <Text style={styles.h}>Deductions</Text>
        <Row label="Income tax" now={s.tax} ytd={y.tax} />
        <Row label="National Insurance" now={s.employeeNi} ytd={y.employeeNi} />
        {s.studentLoan || y.studentLoan ? <Row label="Student loan" now={s.studentLoan} ytd={y.studentLoan} /> : null}
        {s.postgradLoan || y.postgradLoan ? <Row label="Postgraduate loan" now={s.postgradLoan} ytd={y.postgradLoan} /> : null}
        <Row label="Total deductions" now={deductions} bold />
        <Text style={styles.h}>Employer costs (not deducted)</Text>
        <Row label="Employer's National Insurance" now={s.employerNi} ytd={y.employerNi} />

        <View style={styles.netBox}>
          <Text style={[styles.bold, { fontSize: 12 }]}>Net pay</Text>
          <Text style={[styles.bold, { fontSize: 12 }]}>{money(s.net)}</Text>
        </View>
        <Text style={[styles.muted, { marginTop: 10 }]}>
          Taxable pay to date {money(y.gross)}. {doc.employee.isDirector ? 'National Insurance is worked out on the annual earnings period for directors.' : ''}
        </Text>
        <Text style={styles.footer} fixed>
          {doc.companyName}. Keep this payslip for your records.
        </Text>
      </Page>
    </Document>
  )
}
