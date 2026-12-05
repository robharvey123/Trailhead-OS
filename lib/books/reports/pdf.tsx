import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { BRAND, TrailheadLockup } from '@/lib/pdf/brand'
import { formatCell } from './format'
import type { ColumnFormat, ReportTable } from './types'

/** Any Books report as a branded PDF. Wide reports turn the page to landscape. */

const styles = StyleSheet.create({
  // lineHeight stays off `page`: in @react-pdf 4.3 it hides the fixed footer.
  page: { paddingTop: 36, paddingBottom: 52, paddingHorizontal: 36, fontSize: 8.5, color: BRAND.ink, fontFamily: 'Helvetica' },
  rule: { marginTop: 8, height: 2, backgroundColor: BRAND.blue, borderRadius: 1 },
  title: { fontSize: 16, fontFamily: 'Helvetica-Bold', marginTop: 14, color: BRAND.navy },
  subtitle: { fontSize: 10, color: BRAND.muted, marginTop: 2, marginBottom: 10 },
  headRow: { flexDirection: 'row', borderBottomWidth: 1, borderColor: BRAND.navy, paddingBottom: 3 },
  row: { flexDirection: 'row', paddingVertical: 2.5, borderBottomWidth: 0.5, borderColor: BRAND.line },
  heading: { flexDirection: 'row', paddingTop: 8, paddingBottom: 2 },
  total: { flexDirection: 'row', paddingVertical: 3, borderTopWidth: 1, borderColor: BRAND.ink },
  th: { fontFamily: 'Helvetica-Bold', fontSize: 7.5, color: BRAND.muted },
  thSub: { fontSize: 6.5, color: BRAND.muted },
  bold: { fontFamily: 'Helvetica-Bold' },
  navy: { fontFamily: 'Helvetica-Bold', color: BRAND.navy },
  right: { textAlign: 'right' },
  notes: { marginTop: 14, fontSize: 7.5, color: BRAND.muted, lineHeight: 1.4 },
  warn: { marginTop: 10, fontSize: 8, color: '#B45309', lineHeight: 1.4 },
  footer: { position: 'absolute', bottom: 22, left: 36, right: 36, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7, color: BRAND.muted },
})

function ReportDocument({ table, companyName, generatedAt }: { table: ReportTable; companyName: string; generatedAt: string }) {
  const wide = table.columns.length > 5
  const labelWidth = wide ? 150 : 220
  const textCol = (f: ColumnFormat) => f === 'text'
  return (
    <Document title={`${table.title}, ${table.subtitle}`} author={companyName}>
      <Page size="A4" orientation={wide ? 'landscape' : 'portrait'} style={styles.page}>
        <TrailheadLockup size={22} />
        <View style={styles.rule} />
        <Text style={styles.title}>{table.title}</Text>
        <Text style={styles.subtitle}>{table.subtitle}</Text>

        <View style={styles.headRow} fixed>
          <Text style={[styles.th, { width: labelWidth }]}>{table.rows.some((r) => r.code) ? 'Account' : ''}</Text>
          {table.columns.map((c, i) => (
            <View key={i} style={{ flex: textCol(c.format) ? 1.6 : 1 }}>
              <Text style={[styles.th, textCol(c.format) ? {} : styles.right]}>{c.label}</Text>
              {c.sub && !wide ? <Text style={[styles.thSub, textCol(c.format) ? {} : styles.right]}>{c.sub}</Text> : null}
            </View>
          ))}
        </View>

        {table.rows.map((r, i) => {
          if (r.kind === 'spacer') return <View key={i} style={{ height: 6 }} />
          const rowStyle = r.kind === 'heading' ? styles.heading : r.kind === 'total' ? styles.total : styles.row
          const textStyle = r.kind === 'heading' ? styles.navy : r.kind === 'subtotal' || r.kind === 'total' ? styles.bold : {}
          return (
            <View key={i} style={rowStyle} wrap={false}>
              <Text style={[textStyle, { width: labelWidth, paddingLeft: r.kind === 'line' && r.code ? 6 : 0 }]}>
                {r.code && r.kind === 'line' ? `${r.code}  ` : ''}
                {r.label}
              </Text>
              {table.columns.map((c, j) => (
                <Text key={j} style={[textStyle, { flex: textCol(c.format) ? 1.6 : 1 }, textCol(c.format) ? {} : styles.right]}>
                  {formatCell(r.cells[j] ?? null, c.format, r)}
                </Text>
              ))}
            </View>
          )
        })}

        {table.warnings.map((w, i) => (
          <Text key={i} style={styles.warn}>
            {w}
          </Text>
        ))}
        <View style={styles.notes}>
          {table.notes.map((n, i) => (
            <Text key={i}>{n}</Text>
          ))}
          <Text>Amounts in pounds. Negative figures in brackets.</Text>
        </View>

        <View style={styles.footer} fixed>
          <Text>
            {companyName}. {table.title}, generated {generatedAt}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  )
}

export async function renderReportPdf(table: ReportTable, companyName: string, generatedAt: string): Promise<Buffer> {
  return renderToBuffer(<ReportDocument table={table} companyName={companyName} generatedAt={generatedAt} />)
}
