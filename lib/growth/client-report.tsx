import type { ReactNode } from 'react'
import { Document, Page, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from '@react-pdf/renderer'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND, COMPANY, TrailheadLockup } from '@/lib/pdf/brand'
import { getQueryPageRows } from '@/lib/db/search-performance'
import { normaliseDaily } from '@/lib/growth/search-insights'
import { buildClientReport, type ClientReport, type HeadlineStat } from '@/lib/growth/client-report-data'
import { normaliseBreakdown, normaliseDaily as normaliseGa4Daily, normaliseSummary } from '@/lib/growth/ga4-insights'
import { plainFixLines } from '@/lib/growth/client-report-wording'
import { buildVisitorReport, type VisitorBar, type VisitorReport, type VisitorTile } from '@/lib/growth/client-report-visitors'

import { buildGoals, currentGoalValues, normaliseGoals, type GoalProgress } from '@/lib/growth/goals'

export type FullClientReport = ClientReport & { visitors: VisitorReport | null; goals: GoalProgress[] }

/**
 * Client-facing website report: the last 28 days from Google Search Console
 * (how people find the site) and Google Analytics (what they did once there),
 * in plain English with a "how to read this" line under every chart. Same
 * maths as the Growth pages (search-insights.ts, ga4-insights.ts).
 */

export async function loadClientReport(supabase: SupabaseClient, siteId: string): Promise<FullClientReport> {
  const { data: site, error } = await supabase.from('seo_sites').select('id, name, domain').eq('id', siteId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!site) throw new Error('Site not found')

  const since = new Date(Date.now() - 70 * 86400_000).toISOString().slice(0, 10)
  const [dailyRes, rows, fixesRes, ga4Summary, ga4Breakdown, ga4Daily, goalsRes] = await Promise.all([
    supabase.from('seo_gsc_daily').select('date, clicks, impressions, position').eq('site_id', siteId).gte('date', since).order('date'),
    getQueryPageRows(supabase, siteId, 70).catch(() => []),
    supabase.from('seo_fixes').select('title, detail, status, updated_at, live_at').eq('site_id', siteId),
    // Google Analytics tables may be empty (site not linked); the report then leaves that page out.
    supabase.from('seo_ga4_summary').select('*').eq('site_id', siteId),
    supabase.from('seo_ga4_breakdown').select('*').eq('site_id', siteId).limit(2000),
    supabase.from('seo_ga4_daily').select('*').eq('site_id', siteId).gte('date', since).order('date'),
    // Empty until the goals SQL has run.
    supabase.from('seo_goals').select('*').eq('site_id', siteId),
  ])
  if (dailyRes.error) throw new Error(dailyRes.error.message)

  const visitors = buildVisitorReport({
    summary: normaliseSummary(ga4Summary.data ?? []),
    breakdown: normaliseBreakdown(ga4Breakdown.data ?? []),
    daily: normaliseGa4Daily(ga4Daily.data ?? []),
  })

  const search = buildClientReport({
    site: { name: site.name as string, domain: site.domain as string },
    daily: normaliseDaily(dailyRes.data ?? []),
    rows,
    fixes: (fixesRes.data ?? []) as Array<{ title: string; status: string; updated_at: string; live_at: string | null }>,
  })

  // Internal fix titles become one plain-English line each for the client.
  const detailFor = new Map(((fixesRes.data ?? []) as Array<{ title: string; detail: string | null }>).map((f) => [f.title, f.detail]))
  const withDetail = (titles: string[]) => titles.map((title) => ({ title, detail: detailFor.get(title) ?? null }))
  const plain = await plainFixLines(search.siteName, withDetail(search.done), withDetail(search.next))
  const daily = normaliseDaily(dailyRes.data ?? [])
  const goals = buildGoals(
    normaliseGoals(goalsRes.data ?? []),
    currentGoalValues({ gscDaily: daily, rows, contacts: visitors?.contacts ?? null })
  )
  return { ...search, done: plain.done, next: plain.next, visitors, goals }
}

const GREEN = '#047857'
const AMBER = '#B45309'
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
  explain: { flexDirection: 'row', marginTop: 5, padding: 6, backgroundColor: '#F8FAFC', borderRadius: 3 },
  explainTag: { fontSize: 7, fontFamily: 'Helvetica-Bold', color: BRAND.blueInk, width: 82, paddingRight: 6, textTransform: 'uppercase', letterSpacing: 0.3, paddingTop: 0.5 },
  explainText: { flex: 1, fontSize: 7.8, color: BRAND.ink, lineHeight: 1.35 },
  barRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  barLabelCol: { width: '40%', paddingRight: 8 },
  barLabel: { fontSize: 9, fontFamily: 'Helvetica-Bold', color: BRAND.ink },
  barHint: { fontSize: 7, color: BRAND.muted, marginTop: 1 },
  barTrack: { flex: 1, height: 11, backgroundColor: '#EEF2F7', borderRadius: 2 },
  barValue: { width: 62, textAlign: 'right', fontSize: 9, fontFamily: 'Helvetica-Bold', color: BRAND.navy },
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

function VisitsChart({ data, colour = BRAND.blue }: { data: Array<{ date: string; clicks: number }>; colour?: string }) {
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
          return <Rect key={d.date} x={i * bar + 0.5} y={height - h} width={Math.max(bar - 1.5, 0.8)} height={h} fill={colour} />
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

/** The plain-English line under every chart and table: what it shows and how to read it. */
function Explain({ children }: { children: ReactNode }) {
  return (
    <View style={s.explain} wrap={false}>
      <Text style={s.explainTag}>How to read it</Text>
      <Text style={s.explainText}>{children}</Text>
    </View>
  )
}

function VisitorTileView({ tile, last }: { tile: VisitorTile; last?: boolean }) {
  const colour = tile.good === null ? BRAND.muted : tile.good ? GREEN : RED
  return (
    <View style={last ? s.tileLast : s.tile}>
      <Text style={s.tileLabel}>{tile.label}</Text>
      <Text style={s.tileValue}>{tile.value}</Text>
      <Text style={[s.tileChange, { color: colour }]}>{tile.note}</Text>
    </View>
  )
}

/** Horizontal bars: label (and a short hint) on the left, bar sized by share, number on the right. */
function Bars({ items, colour, unit, empty }: { items: VisitorBar[]; colour: string; unit: (v: number) => string; empty: string }) {
  if (items.length === 0) return <Text style={s.empty}>{empty}</Text>
  return (
    <View>
      {items.map((b, i) => (
        <View key={`${b.label}-${i}`} style={s.barRow} wrap={false}>
          <View style={s.barLabelCol}>
            <Text style={s.barLabel}>{b.label}</Text>
            {b.hint ? <Text style={s.barHint}>{b.hint}</Text> : null}
          </View>
          <View style={s.barTrack}>
            <View style={{ width: `${Math.max(b.share, 2)}%`, height: 11, backgroundColor: colour, borderRadius: 2 }} />
          </View>
          <Text style={s.barValue}>{unit(b.value)}</Text>
        </View>
      ))}
    </View>
  )
}

/** One bar split into new and returning people. */
function SplitBar({ newPeople, returning }: { newPeople: number; returning: number }) {
  const total = newPeople + returning
  if (total === 0) return null
  const newPct = Math.round((newPeople / total) * 100)
  return (
    <View>
      <View style={{ flexDirection: 'row', height: 14, borderRadius: 2 }}>
        {newPeople > 0 ? <View style={{ width: `${newPct}%`, backgroundColor: BRAND.blue }} /> : null}
        {returning > 0 ? <View style={{ width: `${100 - newPct}%`, backgroundColor: BRAND.navy }} /> : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 3 }}>
        <Text style={{ fontSize: 8, color: BRAND.blueInk }}>
          New to the site: {n(newPeople)} ({newPct}%)
        </Text>
        <Text style={{ fontSize: 8, color: BRAND.navy }}>
          Came back again: {n(returning)} ({100 - newPct}%)
        </Text>
      </View>
    </View>
  )
}

function GoalBlock({ g }: { g: GoalProgress }) {
  const colour = g.status === 'behind' ? AMBER : g.status === 'no_data' || g.status === 'not_started' ? BRAND.muted : GREEN
  const expectedPct =
    g.target === g.baseline ? 100 : Math.min(Math.max(((g.expectedNow - g.baseline) / (g.target - g.baseline)) * 100, 0), 100)
  return (
    <View style={{ marginBottom: 9 }} wrap={false}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <Text style={s.barLabel}>{g.label}</Text>
        <Text style={{ fontSize: 9, color: BRAND.navy }}>
          <Text style={{ fontFamily: 'Helvetica-Bold', fontSize: 12 }}>{g.current === null ? '-' : n(g.current)}</Text> now · goal {n(g.target)} by{' '}
          {g.targetLabel}
        </Text>
      </View>
      <View style={{ marginTop: 3, height: 10, backgroundColor: '#EEF2F7', borderRadius: 2 }}>
        <View style={{ width: `${Math.max(g.pctToTarget, 1.5)}%`, height: 10, backgroundColor: colour, borderRadius: 2 }} />
        {g.status !== 'not_started' && g.status !== 'no_data' ? (
          <View style={{ position: 'absolute', left: `${expectedPct}%`, top: -2, width: 1.5, height: 14, backgroundColor: BRAND.navy }} />
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
        <Text style={{ fontSize: 7.5, color: colour }}>{g.statusText}</Text>
        <Text style={{ fontSize: 7.5, color: BRAND.muted }}>
          Started at {n(g.baseline)} on {g.startLabel}
        </Text>
      </View>
      <Text style={{ fontSize: 7.5, color: BRAND.muted, marginTop: 1 }}>{g.explain}</Text>
    </View>
  )
}

function Goals({ goals }: { goals: GoalProgress[] }) {
  if (goals.length === 0) return null
  return (
    <View style={s.section} wrap={false}>
      <Text style={s.h2}>Your 6-month goals</Text>
      {goals.map((g) => (
        <GoalBlock key={g.metric} g={g} />
      ))}
      <Explain>
        Each bar fills up as the number moves from where we started towards the goal. The thin dark line is where it should be by now if progress
        were steady. Green means on track or ahead, amber means behind. Search work takes time, so the first two months are usually the slowest.
      </Explain>
    </View>
  )
}

function VisitorPage({ v, siteName }: { v: VisitorReport; siteName: string }) {
  const visits = (x: number) => `${n(x)} ${x === 1 ? 'visit' : 'visits'}`
  const times = (x: number) => `${n(x)}x`
  return (
    <Page size="A4" style={s.page}>
      <Text style={[s.title, { marginTop: 0 }]}>What people did on {siteName}</Text>
      <Text style={s.sub}>Everyone who visited, from any source · {v.periodLabel}</Text>
      <View style={s.rule} />

      <View style={s.summaryBox}>
        <Text style={[s.h2, { marginBottom: 5 }]}>The short version</Text>
        <Bullets items={v.summary} empty="No visits recorded yet." />
      </View>

      <View style={s.tiles}>
        {v.tiles.map((t, i) => (
          <VisitorTileView key={t.label} tile={t} last={i === v.tiles.length - 1} />
        ))}
      </View>
      <Explain>
        Four numbers that sum up the month. Green means better than the previous 28 days, red means lower. &quot;Stayed and looked&quot; counts visits
        where someone spent at least 10 seconds, opened a second page or got in touch, rather than leaving straight away.
      </Explain>

      <View style={s.section} wrap={false}>
        <Text style={s.h2}>Visits to the site, day by day</Text>
        <VisitsChart data={v.daily.map((d) => ({ date: d.date, clicks: d.visits }))} colour={BRAND.navy} />
        <Explain>
          Each bar is one day. Taller bars mean more visits that day. Look for the overall shape rather than single days: spikes usually line up with a
          post, an advert or someone sharing a link.
        </Explain>
      </View>

      <View style={s.section} wrap={false}>
        <Text style={s.h2}>New and returning visitors</Text>
        <SplitBar newPeople={v.split.newPeople} returning={v.split.returning} />
        <Explain>
          The light part is people seeing the site for the first time. The dark part is people who had been before. New people show the site is
          reaching fresh customers; people coming back are usually comparing options and closer to getting in touch.
        </Explain>
      </View>

      <View style={s.section} wrap={false}>
        <Text style={s.h2}>Where visitors came from</Text>
        <Bars items={v.sources} colour={BRAND.blue} unit={visits} empty="No visit sources recorded yet." />
        <Explain>
          The longest bar is where most visits started. &quot;Found you on Google&quot; is the part the search work on the earlier pages grows.
          &quot;Came straight to the site&quot; is usually people who already know the business, from a van, card, message or word of mouth.
        </Explain>
      </View>

      <View style={s.section} wrap={false}>
        <Text style={s.h2}>What visitors did</Text>
        <Bars
          items={v.actions}
          colour={GREEN}
          unit={times}
          empty="No actions recorded yet. Once calls, forms and button clicks are tracked they will show here."
        />
        <Explain>
          How many times visitors did each thing on the site. Lines marked &quot;Getting in touch&quot; matter most: someone calling, emailing or
          sending a form. Lines marked &quot;Showing interest&quot; are people browsing, such as opening the gallery.
        </Explain>
      </View>

      <View style={s.section} wrap={false}>
        <Text style={s.h2}>The first page people saw</Text>
        <Bars items={v.landingPages} colour={AMBER} unit={visits} empty="No landing pages recorded yet." />
        <Explain>
          The page each visit started on, which is the site&apos;s front door for that visitor. Pages near the top are doing the most work, so they
          are the best places for clear contact details and a strong reason to get in touch.
        </Explain>
      </View>

      <Text style={s.footerLeft} fixed>
        {COMPANY.name} · {COMPANY.email} · Source: Google Analytics
      </Text>
    </Page>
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

export function ClientReportDocument({ report }: { report: FullClientReport }) {
  const generated = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })
  return (
    <Document title={`Website report: ${report.siteName}`} author={COMPANY.name}>
      <Page size="A4" style={s.page}>
        <View style={s.headerRow}>
          <TrailheadLockup />
          <Text style={{ fontSize: 9, color: BRAND.muted }}>{generated}</Text>
        </View>
        <Text style={s.title}>How {report.siteName} is doing online</Text>
        <Text style={s.sub}>
          {report.domain} · last {report.days} days ({report.periodLabel})
        </Text>
        <Text style={{ marginTop: 6, fontSize: 8.5, color: BRAND.muted }}>
          {report.visitors
            ? 'This page and the last one cover how people find the site in Google. The "What people did" pages in between cover what everyone did once they arrived.'
            : 'How people find the site in Google search.'}
        </Text>
        <View style={s.rule} />

        <View style={s.summaryBox}>
          <Text style={[s.h2, { marginBottom: 5 }]}>The short version</Text>
          <Bullets items={report.summary} empty="No Google data yet." />
        </View>

        <Goals goals={report.goals} />

        <View style={s.tiles}>
          {report.headline.map((stat, i) => (
            <Tile key={stat.label} stat={stat} last={i === report.headline.length - 1} />
          ))}
        </View>
        <Explain>
          {`How the site did in Google search, compared with the previous ${report.days} days (${report.priorLabel}). Green is better, red is lower. For position, a lower number is better: 1 is the very top of Google.`}
        </Explain>

        <View style={s.section}>
          <Text style={s.h2}>Visits from Google search, day by day</Text>
          <VisitsChart data={report.daily} />
          <Explain>
            Each bar is one day. Taller bars mean more people clicked through to the site from Google that day. A rising shape over the month means
            the site is being found more often.
          </Explain>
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
          <Explain>
            Each line is something people typed into Google. Position is where the site sits today (11 or more is page two). The last column is a rough
            guide to the extra visits a month if that search reached the top three.
          </Explain>
        </View>
        <Text style={s.footerLeft} fixed>
          {COMPANY.name} · {COMPANY.email}
        </Text>
      </Page>

      {report.visitors ? <VisitorPage v={report.visitors} siteName={report.siteName} /> : null}

      <Page size="A4" style={s.page}>
        <View style={s.section}>
          <Text style={s.h2}>What people search to find the site</Text>
          <Text style={s.intro}>The searches that brought the most visits in the last {report.days} days.</Text>
          <Table
            head={['Search', 'Visits', 'Shown', 'Position']}
            rows={report.topSearches.map((q) => [q.search, n(q.visits), n(q.shown), q.position === null ? '-' : String(q.position)])}
            empty="No searches recorded yet."
          />
          <Explain>
            Visits is how many people clicked through. Shown is how many times the site appeared for that search. A search shown a lot with few visits
            is worth improving.
          </Explain>
        </View>

        <View style={s.section}>
          <Text style={s.h2}>Pages that get the most visits</Text>
          <Table
            head={['Page', 'Visits', 'Shown', 'Change in visits']}
            rows={report.topPages.map((p) => [p.page, n(p.visits), n(p.shown), signed(p.change)])}
            empty="No page data recorded yet."
          />
          <Explain>
            The pages Google sends people to most. The last column shows how many more (+) or fewer (-) visits each page got than in the previous
            {` ${report.days} `}days.
          </Explain>
        </View>

        {report.climbing.length > 0 ? (
          <View style={s.section} wrap={false}>
            <Text style={s.h2}>Searches climbing the results</Text>
            <Table
              head={['Search', 'Was', 'Now', 'Places gained']}
              rows={report.climbing.map((c) => [c.search, String(c.from), String(c.to), String(Math.round((c.from - c.to) * 10) / 10)])}
              empty=""
            />
            <Explain>Searches where the site moved up the results. Was and Now are positions in Google; a smaller number is higher up.</Explain>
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
          {report.visitors ? (
            <>
              <Text>People: individual visitors. One person visiting three times is one person and three visits.</Text>
              <Text>Enquiries: calls, emails and forms sent from the site, as tracked by Google Analytics.</Text>
            </>
          ) : null}
          <Text style={{ marginTop: 3 }}>
            Sources: Google Search Console (searches){report.visitors ? ' and Google Analytics (visitors)' : ''}.
          </Text>
        </View>
        <Text style={s.footerLeft} fixed>
          {COMPANY.name} · {COMPANY.email}
        </Text>
      </Page>
    </Document>
  )
}

export async function renderClientReportPdf(report: FullClientReport): Promise<Buffer> {
  return renderToBuffer(<ClientReportDocument report={report} />)
}
