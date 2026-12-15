'use client'

import { useMemo, useState, type ReactNode } from 'react'
import { FullPageTable, type Cell } from '@/components/os/growth/FullPage'
import { lastDays, scatterFilter, type PositionBand } from '@/lib/growth/chart-filters'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts'

// Categorical slots in a fixed order, one per site. Every chart also carries a
// legend, a tooltip and a "Show as a table" view, so colour is never the only cue.
export const SITE_COLOURS = ['#257de0', '#f47230', '#00b894', '#8e5cd9', '#c99700', '#d6336c'] as const
const CURRENT = '#257de0'
const PRIOR = '#a0aec0'
const GRID = '#e2e8f0'
const AXIS = '#5B6B82'

const int = new Intl.NumberFormat('en-GB')
const compact = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : String(v))
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const axisProps = { tick: { fill: AXIS, fontSize: 12 }, axisLine: false, tickLine: false } as const
const tooltipBox = {
  contentStyle: { borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 },
  labelStyle: { color: '#0f172a', fontWeight: 600 },
} as const

/** A row of filter chips: one choice from a few, or (multi) toggle several. */
export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: Array<{ value: T; label: string; colour?: string }>
  value: T | T[]
  onChange: (v: T) => void
}) {
  const on = (v: T) => (Array.isArray(value) ? value.includes(v) : value === v)
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-0.5 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-3)]">{label}</span>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={on(o.value)}
          onClick={() => onChange(o.value)}
          className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-xs font-medium transition ${
            on(o.value)
              ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] text-[color:var(--accent-strong)]'
              : 'border-[color:var(--border)] text-[color:var(--text-3)] hover:text-[color:var(--text-2)]'
          }`}
        >
          {o.colour ? <span className="h-2 w-2 rounded-full" style={{ background: on(o.value) ? o.colour : '#cbd5e1' }} aria-hidden="true" /> : null}
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Card({
  title,
  subtitle,
  filters,
  children,
  table,
  height = 'h-64',
}: {
  title: string
  subtitle?: string
  filters?: ReactNode
  children: ReactNode
  table: { head: string[]; rows: Cell[][] }
  height?: string
}) {
  const [full, setFull] = useState(false)
  return (
    <div className="os-card p-5">
      <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
      {subtitle ? <p className="text-xs text-[color:var(--text-3)]">{subtitle}</p> : null}
      {filters ? <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">{filters}</div> : null}
      <div className={`mt-3 ${height} w-full`}>{children}</div>
      <button
        type="button"
        onClick={() => setFull(true)}
        className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[color:var(--text-3)] hover:text-[color:var(--accent-strong)]"
      >
        Show as a table, full page <span aria-hidden="true">↗</span>
      </button>
      {full ? (
        <FullPageTable title={title} subtitle={subtitle} head={table.head} rows={table.rows} onClose={() => setFull(false)} />
      ) : null}
    </div>
  )
}

type Range = '7' | '28' | '90'
const RANGE_OPTIONS: Array<{ value: Range; label: string }> = [
  { value: '7', label: '7 days' },
  { value: '28', label: '28 days' },
  { value: '90', label: '90 days' },
]
type ShortRange = '7' | '14' | '28'
const SHORT_RANGE_OPTIONS: Array<{ value: ShortRange; label: string }> = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '28', label: '28 days' },
]

/** Site picker shared by the portfolio charts: every site on by default, never all off. */
function useSiteToggle(sites: Array<{ id: string }>) {
  const [hidden, setHidden] = useState<string[]>([])
  const shown = sites.filter((s) => !hidden.includes(s.id))
  const toggle = (id: string) =>
    setHidden((h) => (h.includes(id) ? h.filter((x) => x !== id) : shown.length > 1 ? [...h, id] : h))
  return { shown, visible: sites.map((s) => s.id).filter((id) => !hidden.includes(id)), toggle }
}

// ── Portfolio ────────────────────────────────────────────────────────────────

export interface PortfolioSeries {
  sites: Array<{ id: string; name: string }>
  /** One row per date; each site's value keyed by site id. */
  rows: Array<Record<string, number | string>>
}

function PortfolioFilters({
  data,
  range,
  setRange,
  sites,
}: {
  data: PortfolioSeries
  range: Range
  setRange: (r: Range) => void
  sites: ReturnType<typeof useSiteToggle>
}) {
  return (
    <>
      <Chips label="Period" options={RANGE_OPTIONS} value={range} onChange={setRange} />
      <Chips
        label="Sites"
        options={data.sites.map((s, i) => ({ value: s.id, label: s.name, colour: SITE_COLOURS[i % SITE_COLOURS.length] }))}
        value={sites.visible}
        onChange={sites.toggle}
      />
    </>
  )
}

function usePortfolio(data: PortfolioSeries, initial: Range) {
  const [range, setRange] = useState<Range>(initial)
  const sites = useSiteToggle(data.sites)
  const rows = useMemo(() => lastDays(data.rows, Number(range)), [data.rows, range])
  const table = {
    head: ['Date', ...sites.shown.map((s) => data.sites.find((x) => x.id === s.id)?.name ?? s.id)],
    rows: rows.map((r) => [dayLabel(String(r.date)), ...sites.shown.map((s) => Number(r[s.id] ?? 0))] as Cell[]),
  }
  return { range, setRange, sites, rows, table }
}

export function PortfolioClicksChart({ data }: { data: PortfolioSeries }) {
  const p = usePortfolio(data, '90')
  return (
    <Card
      title="Clicks from Google, every site"
      subtitle={`Daily clicks, stacked by site, last ${p.range} days with data.`}
      filters={<PortfolioFilters data={data} range={p.range} setRange={p.setRange} sites={p.sites} />}
      table={p.table}
    >
      <ResponsiveContainer>
        <AreaChart data={p.rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={32} {...axisProps} />
          <YAxis allowDecimals={false} width={36} {...axisProps} />
          <Tooltip {...tooltipBox} labelFormatter={(l) => dayLabel(String(l))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {data.sites.map((s, i) => p.sites.visible.includes(s.id) ? (
            <Area
              key={s.id}
              type="monotone"
              dataKey={s.id}
              name={s.name}
              stackId="clicks"
              stroke={SITE_COLOURS[i % SITE_COLOURS.length]}
              fill={SITE_COLOURS[i % SITE_COLOURS.length]}
              fillOpacity={0.35}
            />
          ) : null)}
        </AreaChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function PortfolioImpressionsChart({ data }: { data: PortfolioSeries }) {
  const p = usePortfolio(data, '90')
  return (
    <Card
      title="Impressions, every site"
      subtitle={`How often each site appeared in Google results, last ${p.range} days. 7-day rolling average.`}
      filters={<PortfolioFilters data={data} range={p.range} setRange={p.setRange} sites={p.sites} />}
      table={p.table}
    >
      <ResponsiveContainer>
        <LineChart data={p.rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={32} {...axisProps} />
          <YAxis tickFormatter={compact} width={40} {...axisProps} />
          <Tooltip {...tooltipBox} labelFormatter={(l) => dayLabel(String(l))} formatter={(v: unknown) => int.format(Math.round(Number(v)))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {data.sites.map((s, i) => p.sites.visible.includes(s.id) ? (
            <Line
              key={s.id}
              type="monotone"
              dataKey={s.id}
              name={s.name}
              stroke={SITE_COLOURS[i % SITE_COLOURS.length]}
              strokeWidth={2}
              dot={false}
            />
          ) : null)}
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}

type ShareMetric = 'both' | 'impressions' | 'clicks'

export function PortfolioShareChart({ rows }: { rows: Array<{ name: string; clicks: number; impressions: number }> }) {
  const [metric, setMetric] = useState<ShareMetric>('both')
  return (
    <Card
      title="Where search visibility sits"
      subtitle="Last 28 days. Impressions show reach, clicks show what it turned into."
      filters={
        <Chips
          label="Show"
          options={[
            { value: 'both', label: 'Both' },
            { value: 'impressions', label: 'Impressions' },
            { value: 'clicks', label: 'Clicks' },
          ]}
          value={metric}
          onChange={setMetric}
        />
      }
      table={{ head: ['Site', 'Clicks', 'Impressions'], rows: rows.map((r) => [r.name, r.clicks, r.impressions]) }}
    >
      <ResponsiveContainer>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" tickFormatter={compact} {...axisProps} />
          <YAxis type="category" dataKey="name" width={130} {...axisProps} tick={{ fill: AXIS, fontSize: 11 }} />
          <Tooltip {...tooltipBox} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {metric !== 'clicks' ? <Bar dataKey="impressions" name="Impressions" fill={SITE_COLOURS[0]} radius={[0, 4, 4, 0]} maxBarSize={14} /> : null}
          {metric !== 'impressions' ? <Bar dataKey="clicks" name="Clicks" fill={SITE_COLOURS[1]} radius={[0, 4, 4, 0]} maxBarSize={14} /> : null}
        </BarChart>
      </ResponsiveContainer>
    </Card>
  )
}

// ── Single site ──────────────────────────────────────────────────────────────

export interface OverlayRow {
  date: string
  priorDate: string
  clicks: number
  impressions: number
  position: number | null
  priorClicks: number
  priorImpressions: number
  priorPosition: number | null
}

type OverlayShow = 'both' | 'clicks' | 'impressions'

export function TrafficOverlayChart({ rows: all }: { rows: OverlayRow[] }) {
  const [range, setRange] = useState<ShortRange>('28')
  const [show, setShow] = useState<OverlayShow>('both')
  const [compare, setCompare] = useState<'on' | 'off'>('on')
  const rows = useMemo(() => lastDays(all, Number(range)), [all, range])
  const prior = compare === 'on'
  return (
    <Card
      title="Clicks and impressions, against the period before"
      subtitle={`Last ${range} days. Bars are clicks, lines are impressions. Grey is the same days a period earlier.`}
      filters={
        <>
          <Chips label="Period" options={SHORT_RANGE_OPTIONS} value={range} onChange={setRange} />
          <Chips
            label="Show"
            options={[
              { value: 'both', label: 'Both' },
              { value: 'clicks', label: 'Clicks' },
              { value: 'impressions', label: 'Impressions' },
            ]}
            value={show}
            onChange={setShow}
          />
          <Chips label="Compare" options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} value={compare} onChange={setCompare} />
        </>
      }
      table={{
        head: ['Date', 'Clicks', 'Clicks before', 'Impressions', 'Impressions before'],
        rows: rows.map((r) => [dayLabel(r.date), r.clicks, r.priorClicks, r.impressions, r.priorImpressions]),
      }}
    >
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barGap={1}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={28} {...axisProps} />
          <YAxis yAxisId="c" allowDecimals={false} width={32} {...axisProps} />
          <YAxis yAxisId="i" orientation="right" tickFormatter={compact} width={40} {...axisProps} />
          <Tooltip {...tooltipBox} labelFormatter={(l) => dayLabel(String(l))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {show !== 'impressions' && prior ? <Bar yAxisId="c" dataKey="priorClicks" name="Clicks, period before" fill={PRIOR} radius={[3, 3, 0, 0]} maxBarSize={8} /> : null}
          {show !== 'impressions' ? <Bar yAxisId="c" dataKey="clicks" name="Clicks" fill={CURRENT} radius={[3, 3, 0, 0]} maxBarSize={8} /> : null}
          {show !== 'clicks' && prior ? <Line yAxisId="i" type="monotone" dataKey="priorImpressions" name="Impressions, period before" stroke={PRIOR} strokeDasharray="4 3" strokeWidth={2} dot={false} /> : null}
          {show !== 'clicks' ? <Line yAxisId="i" type="monotone" dataKey="impressions" name="Impressions" stroke={SITE_COLOURS[1]} strokeWidth={2} dot={false} /> : null}
        </ComposedChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function PositionTrendChart({ rows: all }: { rows: OverlayRow[] }) {
  const [range, setRange] = useState<ShortRange>('28')
  const [compare, setCompare] = useState<'on' | 'off'>('on')
  const rows = useMemo(() => lastDays(all, Number(range)), [all, range])
  return (
    <Card
      title="Average position, day by day"
      subtitle={`Last ${range} days. Lower is better, so position 1 is at the top. Grey is the same days a period earlier.`}
      filters={
        <>
          <Chips label="Period" options={SHORT_RANGE_OPTIONS} value={range} onChange={setRange} />
          <Chips label="Compare" options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} value={compare} onChange={setCompare} />
        </>
      }
      table={{
        head: ['Date', 'Position', 'Position before'],
        rows: rows.map((r) => [dayLabel(r.date), r.position, r.priorPosition]),
      }}
    >
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={28} {...axisProps} />
          <YAxis reversed domain={[1, 'auto']} allowDecimals={false} width={32} {...axisProps} />
          <ReferenceArea y1={1} y2={10} fill="#00b894" fillOpacity={0.06} />
          <Tooltip {...tooltipBox} labelFormatter={(l) => dayLabel(String(l))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {compare === 'on' ? <Line type="monotone" dataKey="priorPosition" name="Period before" stroke={PRIOR} strokeDasharray="4 3" strokeWidth={2} dot={false} connectNulls /> : null}
          <Line type="monotone" dataKey="position" name="Position" stroke={CURRENT} strokeWidth={2} dot={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function PositionBandsChart({ rows }: { rows: Array<{ band: string; current: number; prior: number }> }) {
  return (
    <Card
      title="How many searches you rank for, by position"
      subtitle="Count of queries in each position band. Moving queries left is the goal."
      table={{ head: ['Position', 'Queries now', 'Queries before'], rows: rows.map((r) => [r.band, r.current, r.prior]) }}
    >
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="band" {...axisProps} />
          <YAxis allowDecimals={false} width={36} {...axisProps} />
          <Tooltip {...tooltipBox} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="prior" name="28 days before" fill={PRIOR} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="current" name="Last 28 days" fill={CURRENT} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </Card>
  )
}

type Band = PositionBand
type MinShown = '0' | '10' | '50' | '100'

export function OpportunityScatter({
  points: all,
}: {
  points: Array<{ query: string; position: number; ctrPct: number; impressions: number; clicks: number }>
}) {
  const [band, setBand] = useState<Band>('all')
  const [min, setMin] = useState<MinShown>('0')
  const points = useMemo(() => scatterFilter(all, band, Number(min)), [all, band, min])
  return (
    <Card
      title="Opportunity map"
      subtitle={`Each dot is a search query (${points.length} shown). Bigger dots get more impressions. Big dots in the shaded band (positions 4 to 20) are the cheapest wins.`}
      height="h-72"
      filters={
        <>
          <Chips
            label="Position"
            options={[
              { value: 'all', label: 'All' },
              { value: 'top', label: 'Top 3' },
              { value: 'quick', label: '4 to 20' },
              { value: 'far', label: '21+' },
            ]}
            value={band}
            onChange={setBand}
          />
          <Chips
            label="Shown at least"
            options={[
              { value: '0', label: 'Any' },
              { value: '10', label: '10' },
              { value: '50', label: '50' },
              { value: '100', label: '100' },
            ]}
            value={min}
            onChange={setMin}
          />
        </>
      }
      table={{
        head: ['Query', 'Position', 'CTR %', 'Impressions', 'Clicks'],
        rows: points.map((p) => [p.query, p.position, p.ctrPct, p.impressions, p.clicks]),
      }}
    >
      <ResponsiveContainer>
        <ScatterChart margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
          <CartesianGrid stroke={GRID} />
          <ReferenceArea x1={4} x2={20} fill="#c99700" fillOpacity={0.08} />
          <XAxis type="number" dataKey="position" name="Position" domain={[1, 'dataMax']} allowDecimals={false} {...axisProps} label={{ value: 'Position', position: 'insideBottom', offset: -4, fill: AXIS, fontSize: 11 }} />
          <YAxis type="number" dataKey="ctrPct" name="CTR" unit="%" width={44} {...axisProps} />
          <ZAxis type="number" dataKey="impressions" range={[20, 600]} name="Impressions" />
          <Tooltip
            {...tooltipBox}
            cursor={{ strokeDasharray: '3 3' }}
            content={({ active, payload }) => {
              const p = active && payload && payload[0] ? (payload[0].payload as (typeof points)[number]) : null
              if (!p) return null
              return (
                <div className="rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-xs shadow">
                  <p className="font-semibold text-[#0f172a]">{p.query}</p>
                  <p>Position {p.position} · CTR {p.ctrPct}%</p>
                  <p>
                    {int.format(p.impressions)} impressions · {int.format(p.clicks)} clicks
                  </p>
                </div>
              )
            }}
          />
          <Scatter data={points} fill={CURRENT} fillOpacity={0.55} />
        </ScatterChart>
      </ResponsiveContainer>
    </Card>
  )
}
