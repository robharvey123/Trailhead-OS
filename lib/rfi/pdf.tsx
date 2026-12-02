import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { BRAND, COMPANY, TrailheadLockup } from '@/lib/pdf/brand'
import { exportSections, formatDate, type ExportInput } from '@/lib/rfi/export'

/** The RFI answers as a clean, branded PDF: the same content as the markdown export. */

const styles = StyleSheet.create({
  page: { paddingTop: 44, paddingBottom: 56, paddingHorizontal: 48, fontSize: 10, color: BRAND.ink, fontFamily: 'Helvetica' },
  rule: { marginTop: 10, height: 2, backgroundColor: BRAND.blue, borderRadius: 1 },
  title: { fontSize: 20, fontFamily: 'Helvetica-Bold', marginTop: 18, marginBottom: 6, color: BRAND.navy },
  meta: { fontSize: 10, color: BRAND.muted, marginBottom: 2, lineHeight: 1.5 },
  section: { fontSize: 13, fontFamily: 'Helvetica-Bold', marginTop: 18, marginBottom: 6, color: BRAND.navy },
  row: { borderBottomWidth: 1, borderColor: BRAND.line, paddingVertical: 6 },
  label: { fontFamily: 'Helvetica-Bold', fontSize: 9.5, marginBottom: 2 },
  answer: { lineHeight: 1.45 },
  muted: { color: BRAND.muted, fontSize: 9 },
  file: { fontSize: 9, color: BRAND.muted, marginTop: 2 },
  footer: { position: 'absolute', bottom: 28, left: 48, right: 48, flexDirection: 'row', justifyContent: 'space-between', fontSize: 8, color: BRAND.muted, borderTopWidth: 1, borderColor: BRAND.line, paddingTop: 6 },
})

function RfiDocument({ input }: { input: ExportInput }) {
  const sections = exportSections(input)
  return (
    <Document title={input.title} author={COMPANY.name}>
      <Page size="A4" style={styles.page}>
        <View>
          <TrailheadLockup size={26} />
          <View style={styles.rule} />
        </View>
        <Text style={styles.title}>{input.title}</Text>
        <Text style={styles.meta}>Client: {input.accountName}</Text>
        {input.recipientName ? <Text style={styles.meta}>Completed by: {input.recipientName}</Text> : null}
        {input.submittedAt ? <Text style={styles.meta}>Submitted: {formatDate(input.submittedAt.slice(0, 10))}</Text> : null}
        {sections.length === 0 ? <Text style={[styles.meta, { marginTop: 16 }]}>No answers yet.</Text> : null}
        {sections.map((section) => (
          <View key={section.title}>
            <Text style={styles.section}>{section.title}</Text>
            {section.rows.map((row, i) => (
              <View key={`${section.title}-${i}`} style={styles.row} wrap={false}>
                <Text style={styles.label}>
                  {row.label}
                  {row.disabled ? ' (item switched off)' : ''}
                </Text>
                {row.answer ? <Text style={styles.answer}>{row.answer}</Text> : null}
                {!row.answer && row.state === "Don't have" ? <Text style={styles.muted}>Client does not have this</Text> : null}
                {!row.answer && row.state === 'Needs help' ? (
                  <Text style={styles.muted}>Client needs help{row.help_note ? `: ${row.help_note}` : ''}</Text>
                ) : null}
                {row.files.map((f) => (
                  <Text key={f} style={styles.file}>File: {f}</Text>
                ))}
              </View>
            ))}
          </View>
        ))}
        <View style={styles.footer} fixed>
          <Text>{COMPANY.name}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}

export async function renderRfiPdf(input: ExportInput): Promise<Buffer> {
  return renderToBuffer(<RfiDocument input={input} />)
}
