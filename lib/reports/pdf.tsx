import type { ReactNode } from 'react'
import { Document, Page, Text, View, StyleSheet, renderToBuffer } from '@react-pdf/renderer'
import type { ReportData } from './data'
import type { Narrative } from './narrative'
import { visibleSpine, type EngagementPeriodSpine, type SpineTimeEntry } from './period-spine'
import { BRAND, COMPANY, TrailheadLockup } from '@/lib/pdf/brand'

/**
 * The client report PDF. One page-flow document (no cover page): masthead, four
 * headline figures, the summary, then what happened in the period (work, meetings,
 * calls and emails), every hour logged, and the position to date.
 *
 * Renders from the stored spine with hidden items removed. Hours only: no rates,
 * values, people or internal notes ever reach this file (see client-safe.ts and
 * scripts/reports-leakage-guard.ts).
 */

const s = StyleSheet.create({
  // lineHeight must NOT live on `page`: in @react-pdf/renderer 4.3.2 it silently
  // suppresses the fixed, absolutely positioned footer. It lives on text styles.
  page: { paddingTop: 36, paddingBottom: 60, paddingHorizontal: 44, fontFamily: 'Helvetica', fontSize: 9.5, color: BRAND.ink },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kindChip: { fontSize: 7.5, letterSpacing: 1.2, color: BRAND.blueInk, fontFamily: 'Helvetica-Bold', borderColor: BRAND.blue, borderWidth: 0.75, borderRadius: 2, paddingVertical: 3, paddingHorizontal: 7, textTransform: 'uppercase' },
  title: { marginTop: 18, fontSize: 20, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: BRAND.navy },
  sub: { marginTop: 4, fontSize: 10, lineHeight: 1.3, color: BRAND.muted },
  rule: { marginTop: 12, height: 2, backgroundColor: BRAND.blue },
  tiles: { flexDirection: 'row', marginTop: 14 },
  tile: { flex: 1, borderWidth: 0.75, borderColor: BRAND.line, borderRadius: 4, padding: 9, marginRight: 6 },
  tileLast: { flex: 1, borderWidth: 0.75, borderColor: BRAND.line, borderRadius: 4, padding: 9 },
  tileLabel: { fontSize: 7, color: BRAND.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  tileValue: { fontSize: 18, lineHeight: 1.2, fontFamily: 'Helvetica-Bold', color: BRAND.navy, marginTop: 3 },
  tileSub: { fontSize: 7.5, marginTop: 3, lineHeight: 1.3, color: BRAND.muted },
  summaryBox: { marginTop: 14, padding: 10, backgroundColor: BRAND.coolLight, borderLeftWidth: 3, borderLeftColor: BRAND.blue },
  summaryLabel: { fontSize: 7, fontFamily: 'Helvetica-Bold', color: BRAND.blueInk, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  para: { fontSize: 9.5, lineHeight: 1.45 },
  section: { marginTop: 18 },
  h2: { fontSize: 12, fontFamily: 'Helvetica-Bold', color: BRAND.navy, marginBottom: 2 },
  intro: { fontSize: 8.5, color: BRAND.muted, marginBottom: 6, lineHeight: 1.35 },
  h3: { fontSize: 8, fontFamily: 'Helvetica-Bold', color: BRAND.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 8, marginBottom: 3 },
  item: { flexDirection: 'row', paddingVertical: 3, borderBottomWidth: 0.5, borderBottomColor: BRAND.line },
  itemMark: { width: 12, color: BRAND.blueInk, fontFamily: 'Helvetica-Bold' },
  itemText: { flex: 1, fontSize: 9.5, lineHeight: 1.35, paddingRight: 8 },
  itemMeta: { width: 92, textAlign: 'right', fontSize: 8, color: BRAND.muted, lineHeight: 1.35 },
  trHead: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BRAND.navy, paddingVertical: 3 },
  tr: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: BRAND.line, paddingVertical: 3.5 },
  trTotal: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: BRAND.navy, paddingVertical: 4 },
  th: { fontFamily: 'Helvetica-Bold', color: BRAND.navy, fontSize: 8 },
  td: { fontSize: 8.8, lineHeight: 1.35 },
  tdMuted: { fontSize: 8.5, lineHeight: 1.35, color: BRAND.muted },
  bold: { fontFamily: 'Helvetica-Bold' },
  right: { textAlign: 'right' },
  empty: { color: BRAND.muted, fontStyle: 'italic', fontSize: 9 },
  footer: { position: 'absolute', bottom: 26, left: 44, right: 44, flexDirection: 'row', justifyContent: 'space-between', fontSize: 7.5, color: BRAND.muted, borderTopWidth: 0.5, borderTopColor: BRAND.line, paddingTop: 6 },
})

// ── Formatting ────────────────────────────────────────────────────────────────

function d(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`)
}
function fmtLong(iso: string): string {
  return d(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}
function fmtDay(iso: string): string {
  return d(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}
function fmtShort(iso: string): string {
  return d(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
/** "15 to 21 December 2026", or across months "28 November to 4 December 2026". */
export function fmtRange(start: string, end: string): string {
  const a = d(start)
  const b = d(end)
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear()
  const sameMonth = sameYear && a.getUTCMonth() === b.getUTCMonth()
  if (sameMonth) return `${a.getUTCDate()} to ${fmtLong(end)}`
  if (sameYear) return `${a.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })} to ${fmtLong(end)}`
  return `${fmtLong(start)} to ${fmtLong(end)}`
}
function hrs(n: number): string {
  const r = Math.round(n * 10) / 10
  return `${r.toFixed(r % 1 === 0 ? 0 : 1)}h`
}
function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
function taskLabel(t: { title: string; description: string | null }): string {
  return t.description || t.title
}
/** What a time entry with no client wording yet is called in the report. */
export function timeEntryLabel(e: Pick<SpineTimeEntry, 'description' | 'project'>, engagementName: string): string {
  if (e.description) return e.description
  return e.project ? `${e.project}: delivery work` : `${engagementName}: delivery work`
}

export function reportKindLabel(kind: string): string {
  if (kind === 'monthly_client') return 'Monthly report'
  if (kind === 'weekly_client') return 'Weekly report'
  return 'Report'
}

const TOUCH_TYPE: Record<string, string> = { call: 'Call', email: 'Email', message: 'Message', meeting: 'Meeting' }

// ── Building blocks ───────────────────────────────────────────────────────────

function Tile({ label, value, sub, last }: { label: string; value: string; sub?: string; last?: boolean }) {
  return (
    <View style={last ? s.tileLast : s.tile}>
      <Text style={s.tileLabel}>{label}</Text>
      <Text style={s.tileValue}>{value}</Text>
      {sub ? <Text style={s.tileSub}>{sub}</Text> : null}
    </View>
  )
}

function Section({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  // Sections wrap across pages (a long list is taller than a page); the heading is
  // kept with its first lines via minPresenceAhead.
  return (
    <View style={s.section}>
      <Text style={s.h2} minPresenceAhead={90}>{title}</Text>
      {intro ? <Text style={s.intro}>{intro}</Text> : null}
      {children}
    </View>
  )
}

function Items({ heading, items, mark = '•' }: { heading?: string; items: Array<{ text: string; meta?: string }>; mark?: string }) {
  if (!items.length) return null
  return (
    <View>
      {heading ? <Text style={s.h3} minPresenceAhead={30}>{heading}</Text> : null}
      {items.map((it, i) => (
        <View style={s.item} key={i} wrap={false}>
          <Text style={s.itemMark}>{mark}</Text>
          <Text style={s.itemText}>{it.text}</Text>
          <Text style={s.itemMeta}>{it.meta ?? ''}</Text>
        </View>
      ))}
    </View>
  )
}

type Col = { head: string; width: number | string; right?: boolean; muted?: boolean }
function Table({ cols, rows, total }: { cols: Col[]; rows: string[][]; total?: string[] }) {
  return (
    <View>
      <View style={s.trHead} minPresenceAhead={36}>
        {cols.map((c, i) => (
          <Text key={i} style={[s.th, { width: c.width }, c.right ? s.right : {}]}>{c.head}</Text>
        ))}
      </View>
      {rows.map((r, ri) => (
        <View style={s.tr} key={ri} wrap={false}>
          {r.map((cell, ci) => (
            <Text key={ci} style={[cols[ci].muted ? s.tdMuted : s.td, { width: cols[ci].width, paddingRight: cols[ci].right ? 0 : 6 }, cols[ci].right ? s.right : {}]}>{cell}</Text>
          ))}
        </View>
      ))}
      {total ? (
        <View style={s.trTotal} wrap={false}>
          {total.map((cell, ci) => (
            <Text key={ci} style={[s.td, s.bold, { width: cols[ci].width, paddingRight: cols[ci].right ? 0 : 6 }, cols[ci].right ? s.right : {}]}>{cell}</Text>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function Footer({ engagement, period }: { engagement: string; period: string }) {
  return (
    <View style={s.footer} fixed>
      <Text>{COMPANY.name} · {engagement} · {period}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

// ── Document ──────────────────────────────────────────────────────────────────

function ReportDocument({ data, narrative, spine: full, kind }: { data: ReportData; narrative: Narrative; spine: EngagementPeriodSpine; kind: string }) {
  const spine = visibleSpine(full)
  const e = data.engagement
  const client = e.end_client ?? null
  const period = fmtRange(spine.engagement.period_start, spine.engagement.period_end)
  const touch = spine.touchpoints ?? []
  const added = spine.added ?? []
  const timeLog = spine.time_log ?? []
  const allTime = spine.all_time ?? null

  const calls = touch.filter((t) => t.type === 'call').length
  const emailThreads = touch.filter((t) => t.type === 'email').length
  const contactsTotal = spine.meetings.length + touch.length
  const contactSub = [
    spine.meetings.length ? plural(spine.meetings.length, 'meeting') : null,
    calls ? plural(calls, 'call') : null,
    emailThreads ? plural(emailThreads, 'email thread') : null,
    touch.length - calls - emailThreads > 0 ? plural(touch.length - calls - emailThreads, 'message') : null,
  ].filter(Boolean).join(' · ')

  // Allowance: only meaningful when the period sits in one billing month.
  const singleMonth = spine.hours.months.length === 1 ? spine.hours.months[0] : null
  const hoursSub = singleMonth?.included != null
    ? `${hrs(singleMonth.used)} of ${hrs(singleMonth.included)} used in ${singleMonth.month}`
    : `${plural(timeLog.length, 'time entry', 'time entries')}`

  const multiProject = new Set(timeLog.map((t) => t.project ?? '')).size > 1
  const showAllowance = spine.hours.months.some((m) => m.included != null)

  const nothingHappened =
    !spine.completed.length && !spine.in_progress.length && !added.length && !spine.slipped.length &&
    !spine.meetings.length && !touch.length && !timeLog.length

  return (
    <Document title={`${e.name} ${reportKindLabel(kind).toLowerCase()} ${spine.engagement.period_start}`} author={COMPANY.name}>
      <Page size="A4" style={s.page}>
        <View style={s.headerRow}>
          <TrailheadLockup size={24} />
          <Text style={s.kindChip}>{reportKindLabel(kind)}</Text>
        </View>
        <Text style={s.title}>{e.name}</Text>
        <Text style={s.sub}>
          {client ? `Prepared for ${client} · ` : ''}{period}
        </Text>
        {spine.engagement.includes_pre_start_from ? (
          <Text style={s.sub}>Includes set-up work from {fmtLong(spine.engagement.includes_pre_start_from)}, before the engagement start date.</Text>
        ) : null}
        <View style={s.rule} />

        <View style={s.tiles}>
          <Tile label="Hours this period" value={hrs(spine.hours.used_in_period)} sub={hoursSub} />
          <Tile
            label="Hours to date"
            value={allTime ? hrs(allTime.hours) : hrs(spine.hours.used_in_period)}
            sub={allTime?.first_entry ? `since ${fmtLong(allTime.first_entry)}` : undefined}
          />
          <Tile
            label="Tasks completed"
            value={String(spine.completed.length)}
            sub={[spine.in_progress.length ? `${spine.in_progress.length} in progress` : null, added.length ? `${added.length} added` : null].filter(Boolean).join(' · ') || undefined}
          />
          <Tile label="Meetings and contact" value={String(contactsTotal)} sub={contactSub || undefined} last />
        </View>

        {narrative.executive_summary ? (
          <View style={s.summaryBox}>
            <Text style={s.summaryLabel}>Summary</Text>
            <Text style={s.para}>{narrative.executive_summary}</Text>
          </View>
        ) : null}

        {/* Work */}
        {spine.completed.length || spine.in_progress.length || added.length || spine.slipped.length || spine.scheduled_next.length || narrative.outlook ? (
          <Section title="Work this period">
            <Items
              heading="Completed"
              items={spine.completed.map((t) => ({ text: taskLabel(t), meta: `${fmtShort(t.completed_at)}${t.reopened ? ', reopened' : ''}` }))}
            />
            <Items
              heading="In progress"
              items={spine.in_progress.map((t) => ({ text: taskLabel(t), meta: t.due_date ? `due ${fmtShort(t.due_date)}` : t.started_at ? `started ${fmtShort(t.started_at)}` : undefined }))}
            />
            <Items heading="Added to the plan" items={added.map((t) => ({ text: taskLabel(t), meta: t.due_date ? `due ${fmtShort(t.due_date)}` : `added ${fmtShort(t.created_at)}` }))} />
            <Items heading="Carried over" items={spine.slipped.map((t) => ({ text: taskLabel(t), meta: t.due_date ? `was due ${fmtShort(t.due_date)}` : undefined }))} />
            <Items heading="Coming up next" items={spine.scheduled_next.map((t) => ({ text: taskLabel(t), meta: t.due_date ? `due ${fmtShort(t.due_date)}` : undefined }))} />
            {narrative.outlook ? <Text style={[s.para, { marginTop: 8 }]}>{narrative.outlook}</Text> : null}
          </Section>
        ) : null}

        {/* Meetings */}
        {spine.meetings.length ? (
          <Section title="Meetings">
            <Table
              cols={[{ head: 'Date', width: '17%' }, { head: 'Meeting', width: '45%' }, { head: 'With', width: '28%', muted: true }, { head: 'Length', width: '10%', right: true }]}
              rows={spine.meetings.map((m) => [fmtDay(m.date), m.title, m.attendees_summary || '-', m.minutes ? `${m.minutes} min` : '-'])}
            />
          </Section>
        ) : null}

        {/* Calls, emails, messages */}
        {touch.length ? (
          <Section title="Calls and emails" intro="Every call, email conversation and message with your team in the period.">
            <Table
              cols={[{ head: 'Date', width: '17%' }, { head: 'Type', width: '12%' }, { head: 'Subject', width: '45%' }, { head: 'With', width: '26%', muted: true }]}
              rows={touch.map((t) => [
                fmtDay(t.date),
                t.type === 'email' && t.count && t.count > 1 ? `Email (${t.count})` : TOUCH_TYPE[t.type] ?? t.type,
                t.subject,
                t.with ?? '-',
              ])}
            />
          </Section>
        ) : null}

        {/* Time */}
        <Section title="Time log" intro={timeLog.length ? 'Every hour logged on this engagement in the period.' : undefined}>
          {timeLog.length ? (
            <Table
              cols={multiProject
                ? [{ head: 'Date', width: '17%' }, { head: 'Work', width: '53%' }, { head: 'Project', width: '18%', muted: true }, { head: 'Hours', width: '12%', right: true }]
                : [{ head: 'Date', width: '17%' }, { head: 'Work', width: '71%' }, { head: 'Hours', width: '12%', right: true }]}
              rows={timeLog.map((t) => multiProject
                ? [fmtDay(t.date), timeEntryLabel(t, e.name), t.project ?? '-', hrs(t.hours)]
                : [fmtDay(t.date), timeEntryLabel(t, e.name), hrs(t.hours)])}
              total={multiProject ? ['Total', '', '', hrs(spine.hours.used_in_period)] : ['Total', '', hrs(spine.hours.used_in_period)]}
            />
          ) : (
            <Text style={s.empty}>No time was logged in this period.</Text>
          )}
          {narrative.hours_commentary ? <Text style={[s.para, { marginTop: 8 }]}>{narrative.hours_commentary}</Text> : null}
        </Section>

        {showAllowance ? (
          <Section title="Hours against allowance">
            <Table
              cols={[{ head: 'Billing month', width: '46%' }, { head: 'Used', width: '18%', right: true }, { head: 'Allowance', width: '18%', right: true }, { head: 'Over', width: '18%', right: true }]}
              rows={spine.hours.months.map((m) => [m.month, hrs(m.used), m.included != null ? hrs(m.included) : '-', m.over ? hrs(m.over) : '-'])}
            />
          </Section>
        ) : null}

        {allTime && allTime.hours > 0 ? (
          <Section title="Time to date" intro={`Everything logged on this engagement${allTime.first_entry ? ` since ${fmtLong(allTime.first_entry)}` : ''}, up to ${fmtLong(spine.engagement.period_end)}.`}>
            {allTime.by_project.length > 1 ? (
              <Table
                cols={[{ head: 'Project', width: '82%' }, { head: 'Hours', width: '18%', right: true }]}
                rows={allTime.by_project.map((p) => [p.project, hrs(p.hours)])}
                total={['Total', hrs(allTime.hours)]}
              />
            ) : (
              <Text style={s.para}><Text style={s.bold}>{hrs(allTime.hours)}</Text> in total.</Text>
            )}
          </Section>
        ) : null}

        {spine.tier1_movements.length || spine.tier1_position.length ? (
          <Section title="Tier 1 progress">
            <Items items={spine.tier1_movements.map((m) => ({ text: `${m.account_name}: ${m.gate}`, meta: fmtShort(m.date) }))} />
            {spine.tier1_position.length ? (
              <Text style={[s.tdMuted, { marginTop: 6 }]}>
                Standing: {spine.tier1_position.map((p) => `${p.account_name} ${p.gates_set}/3${p.is_complete ? ' (complete)' : ''}`).join(' · ')}
              </Text>
            ) : null}
          </Section>
        ) : null}

        {spine.pipeline.length ? (
          <Section title="Pipeline">
            <Items items={spine.pipeline.map((p) => ({ text: `${p.stage}: ${p.accounts.join(', ')}` }))} />
          </Section>
        ) : null}

        {spine.risks.length ? (
          <Section title="Risks and issues">
            <Items items={spine.risks.map((r) => ({ text: r.title, meta: r.status }))} />
            {narrative.risks_commentary ? <Text style={[s.para, { marginTop: 6 }]}>{narrative.risks_commentary}</Text> : null}
          </Section>
        ) : null}

        {nothingHappened && !narrative.executive_summary ? (
          <Text style={[s.empty, { marginTop: 16 }]}>No activity was recorded for this period.</Text>
        ) : null}

        <View style={{ marginTop: 22 }} wrap={false}>
          <Text style={s.tdMuted}>Questions on anything in this report: {COMPANY.email}</Text>
          <Text style={[s.tdMuted, { marginTop: 2 }]}>{COMPANY.name} · {COMPANY.registered} · Company no. {COMPANY.number}</Text>
        </View>

        <Footer engagement={e.name} period={period} />
      </Page>
    </Document>
  )
}

/** Render the client report PDF to a Buffer. */
export async function renderReportPdf(data: ReportData, narrative: Narrative, spine: EngagementPeriodSpine, kind: string): Promise<Buffer> {
  return renderToBuffer(<ReportDocument data={data} narrative={narrative} spine={spine} kind={kind} />)
}
