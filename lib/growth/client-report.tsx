import { Document, Page, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from '@react-pdf/renderer'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND, COMPANY, TrailheadLockup } from '@/lib/pdf/brand'
import { getQueryPageRows } from '@/lib/db/search-performance'
import { normaliseDaily } from '@/lib/growth/search-insights'
import { buildClientReport, type ClientReport, type HeadlineStat } from '@/lib/growth/client-report-data'

/**
 * Client-facing search report: the last 28 days from Google Search Console in
 * plain English, ready to download or email to a client. Same maths as the
 * Growth pages (lib/growth/search-insights.ts via client-report-data.ts).
 */

export async function loadClientReport(supabase: SupabaseClient, siteId: string): Promise<ClientReport> {
  const { data: site, error } = await supabase.from('seo_sites').select('id, name, domain').eq('id', siteId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!site) throw new Error('Site not found')

  const since = new Date(Date.now() - 70 * 86400_000).toISOString().slice(0, 10)
  const [dailyRes, rows, fixesRes] = await Promise.all([
    supabase.from('seo_gsc_daily').select('date, clicks, impressions, position').eq('site_id', siteId).gte('date', since).order('date'),
    getQueryPageRows(supabase, siteId, 70).catch(() => []),
    supabase.from('seo_fixes').select('title, status, updated_at').eq('site_id', siteId),
  ])
  if (dailyRes.error) throw new Error(dailyRes.error.message)

  return buildClientReport({
    site: { name: site.name as string, domain: site.domain as string },
    daily: normaliseDaily(dailyRes.data ?? []),
    rows,
    fixes: (fixesRes.data ?? []) as Array<{ title: string; status: string; updated_at: string }>,
  })
}

const GREEN = '#047857'
const RED = '#B91C1C'

const s = StyleSheet.create({
  page: { paddingTop: 36, paddingBottom: 56, paddingHorizontal: 44, fontFamily: 'Helvetica', fontSize: 9.5, color: BRAND.ink, lineHeight: 1.35 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { marginTop: 16, fontSize: 20, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: BRAND.navy },
  sub: { marginTop: 4, lineHeight: 1.2, fontSize: 10, color: BRAND.muted },
  rule: { marginTop: 12, height: 2, backgroundColor: BRAND.blue },
  section: { marginTop: 18 },
  h2: { fontSize: 12, fontFamily: 'Helvetica-Bold', color: BRAND.navy, marginBottom: 3 },
  intro: { color: BRAND.muted, marginBottom: 7 },
  summaryBox: { marginTop: 14, padding: 10, backgroundColor: BRAND.coolLight, borderLeftWidth: 3, borderLeftColor: BRAND.blue },
  bullet: { flexDirection: 'row', marginBottom: 3 },
  dot: { width: 10, color: BRAND.blueInk },
  tiles: { flexDirection: 'row', marginTop: 14 },
  tile: { flex: 1, borderWidth: 0.75, borderColor: BRAND.line, borderRadius: 4, padding: 8, marginRight: 6 },
  tileLast: { flex: 1, borderWidth: 0.75, borderColor: BRAND.line, borderRadius: 4, padding: 8 },
  tileLabel: { fontSize: 7.5, color: BRAND.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  tileValue: { fontSize: 18, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: BRAND.navy, marginTop: 3 },
  tileChange: { fontSize: 7.5, marginTop: 4, lineHeight: 1.3 },
  trHead: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BRAND.navy, paddingVertical: 3 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: BRAND.line, paddingVertical: 3.5 },
  th: { fontFamily: 'Helvetica-Bold', color: BRAND.navy, fontSize: 8.5 },
  colMain: { width: '46%', paddingRight: 6 },
  col: { width: '18%', textAlign: 'right', paddingLeft: 4 },
  empty: { color: BRAND.muted, fontStyle: 'italic' },
  glossary: { marginTop: 18, paddingTop: 8, borderTopWidth: 0.5, borderTopColor: BRAND.line, fontSize: 8, color: BRAND.muted },
  footerLeft: { position: 'absolute', bottom: 24, left: 44, fontSize: 7.5, color: BRAND.muted },
})

function Tile({ stat, last }: { stat: HeadlineStat; last?: boolean }) {
  const colour = stat.good === null ? BRAND.muted : stat.good ? GREEN : RED
  return (
    <View style={last ? s.tileLast : s.tile}>
      <Text style={s.tileLabel}>{stat.label}</Text>
      <Text style={s.tileValue}>{stat.value}</Text>
      <Text style={[s.tileChange, { color: colour }]}>{stat.change}</Text>
    </View>
  )
}

function VisitsChart({ data }: { data: Array<{ date: string; clicks: number }> }) {
  if (data.length < 2) return <Text style={s.empty}>Not enough days of data for a chart yet.</Text>
  const width = 507
  const height = 70
  const max = Math.max(...data.map((d) => d.clicks), 1)
  const bar = width / data.length
  return (
    <View>
      <Svg width={width} height={height}>
        {data.map((d, i) => {
          const h = Math.max((d.clicks / max) * (height - 4), d.clicks > 0 ? 2 : 0.6)
          return <Rect key={d.date} x={i * bar + 0.5} y={height - h} width={Math.max(bar - 1.5, 0.8)} height={h} fill={BRAND.blue} />
        })}
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
        <Text style={{ fontSize: 7, color: BRAND.muted }}>{shortDate(data[0].date)}</Text>
        <Text style={{ fontSize: 7, color: BRAND.muted }}>Busiest day: {max} visits</Text>
        <Text style={{ fontSize: 7, color: BRAND.muted }}>{shortDate(data[data.length - 1].date)}</Text>
      </View>
    </View>
  )
}

function shortDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

function Bullets({ items, empty }: { items: string[]; empty: string }) {
  if (items.length === 0) return <Text style={s.empty}>{empty}</Text>
  return (
    <View>
      {items.map((item, i) => (
        <View key={i} style={s.bullet} wrap={false}>
          <Text style={s.dot}>•</Text>
          <Text style={{ flex: 1 }}>{item}</Text>
        </View>
      ))}
    </View>
  )
}

function Table({ head, rows, empty }: { head: [string, string, string, string]; rows: Array<[string, string, string, string]>; empty: string }) {
  if (rows.length === 0) return <Text style={s.empty}>{empty}</Text>
  return (
    <View>
      <View style={s.trHead}>
        <Text style={[s.colMain, s.th]}>{head[0]}</Text>
        <Text style={[s.col, s.th]}>{head[1]}</Text>
        <Text style={[s.col, s.th]}>{head[2]}</Text>
        <Text style={[s.col, s.th]}>{head[3]}</Text>
      </View>
      {rows.map((r, i) => (
        <View key={i} style={s.tr} wrap={false}>
          <Text style={s.colMain}>{r[0]}</Text>
          <Text style={s.col}>{r[1]}</Text>
          <Text style={s.col}>{r[2]}</Text>
          <Text style={s.col}>{r[3]}</Text>
        </View>
      ))}
    </View>
  )
}

const n = (v: number) => v.toLocaleString('en-GB')
const signed = (v: number) => (v > 0 ? `+${n(v)}` : v === 0 ? '0' : n(v))

export function ClientReportDocument({ report }: { report: ClientReport }) {
  const generated = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })
  return (
    <Document title={`Google search report: ${report.siteName}`} author={COMPANY.name}>
      <Page size="A4" style={s.page}>
        <View style={s.headerRow}>
          <TrailheadLockup />
          <Text style={{ fontSize: 9, color: BRAND.muted }}>{generated}</Text>
        </View>
        <Text style={s.title}>How {report.siteName} is doing in Google</Text>
        <Text style={s.sub}>
          {report.domain} · last {report.days} days ({report.periodLabel})
        </Text>
        <View style={s.rule} />

        <View style={s.summaryBox}>
          <Text style={[s.h2, { marginBottom: 5 }]}>The short version</Text>
          <Bullets items={report.summary} empty="No Google data yet." />
        </View>

        <View style={s.tiles}>
          {report.headline.map((stat, i) => (
            <Tile key={stat.label} stat={stat} last={i === report.headline.length - 1} />
          ))}
        </View>
        <Text style={{ fontSize: 7.5, color: BRAND.muted, marginTop: 4 }}>
          Compared with the previous {report.days} days ({report.priorLabel}).
        </Text>

        <View style={s.section}>
          <Text style={s.h2}>Visits from Google, day by day</Text>
          <VisitsChart data={report.daily} />
        </View>

        <View style={s.section} wrap={false}>
          <Text style={s.h2}>Quick wins: searches close to page one</Text>
          <Text style={s.intro}>
            The site already shows up for these, just below the top results. Moving them into the top three is usually the fastest way to more visits.
          </Text>
          <Table
            head={['Search', 'Position', 'Shown', 'Extra visits a month']}
            rows={report.quickWins.map((q) => [q.search, String(q.position), n(q.shown), `about ${n(q.extraVisits)}`])}
            empty="No searches sit just off page one right now."
          />
        </View>
        <Text style={s.footerLeft} fixed>
          {COMPANY.name} · {COMPANY.email}
        </Text>
      </Page>

      <Page size="A4" style={s.page}>
        <View style={s.section}>
          <Text style={s.h2}>What people search to find the site</Text>
          <Text style={s.intro}>The searches that brought the most visits in the last {report.days} days.</Text>
          <Table
            head={['Search', 'Visits', 'Shown', 'Position']}
            rows={report.topSearches.map((q) => [q.search, n(q.visits), n(q.shown), q.position === null ? '-' : String(q.position)])}
            empty="No searches recorded yet."
          />
        </View>

        <View style={s.section}>
          <Text style={s.h2}>Pages that get the most visits</Text>
          <Table
            head={['Page', 'Visits', 'Shown', 'Change in visits']}
            rows={report.topPages.map((p) => [p.page, n(p.visits), n(p.shown), signed(p.change)])}
            empty="No page data recorded yet."
          />
        </View>

        {report.climbing.length > 0 ? (
          <View style={s.section} wrap={false}>
            <Text style={s.h2}>Searches climbing the results</Text>
            <Table
              head={['Search', 'Was', 'Now', 'Places gained']}
              rows={report.climbing.map((c) => [c.search, String(c.from), String(c.to), String(Math.round((c.from - c.to) * 10) / 10)])}
              empty=""
            />
          </View>
        ) : null}

        <View style={s.section} wrap={false}>
          <Text style={s.h2}>Improvements made recently</Text>
          <Bullets items={report.done} empty="No site changes logged in the last 90 days." />
        </View>

        <View style={s.section} wrap={false}>
          <Text style={s.h2}>What we are working on next</Text>
          <Bullets items={report.next} empty="Nothing queued right now. We review the data daily and add work as it is needed." />
        </View>

        <View style={s.glossary} wrap={false}>
          <Text style={{ fontFamily: 'Helvetica-Bold', color: BRAND.navy, marginBottom: 2 }}>What the numbers mean</Text>
          <Text>Visits: people who clicked through to the site from a Google search.</Text>
          <Text>Shown: how many times the site appeared in someone&apos;s search results.</Text>
          <Text>Click rate: the share of people who clicked after seeing the site.</Text>
          <Text>Position: the average place in Google&apos;s results. Lower is better, and 1 to 3 is the top of page one.</Text>
          <Text>Extra visits a month: an estimate of what moving that search into the top three could add. A guide, not a promise.</Text>
          <Text style={{ marginTop: 3 }}>Source: Google Search Console.</Text>
        </View>
        <Text style={s.footerLeft} fixed>
          {COMPANY.name} · {COMPANY.email}
        </Text>
      </Page>
    </Document>
  )
}

export async function renderClientReportPdf(report: ClientReport): Promise<Buffer> {
  return renderToBuffer(<ClientReportDocument report={report} />)
}
