'use client'

import type { ReactNode } from 'react'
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

type Cell = string | number | null

function fmt(c: Cell): string {
  if (c === null) return '—'
  return typeof c === 'number' ? int.format(c) : c
}

function Card({
  title,
  subtitle,
  children,
  table,
  height = 'h-64',
}: {
  title: string
  subtitle?: string
  children: ReactNode
  table: { head: string[]; rows: Cell[][] }
  height?: string
}) {
  return (
    <div className="os-card p-5">
      <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
      {subtitle ? <p className="mb-3 text-xs text-[color:var(--text-3)]">{subtitle}</p> : <div className="mb-3" />}
      <div className={`${height} w-full`}>{children}</div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs text-[color:var(--text-3)]">Show as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table className="data-table">
            <thead>
              <tr>
                {table.head.map((h, i) => (
                  <th key={h} className={i > 0 ? 'text-right' : undefined}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={j > 0 ? 'text-right tabular-nums' : undefined}>
                      {fmt(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

// ── Portfolio ────────────────────────────────────────────────────────────────

export interface PortfolioSeries {
  sites: Array<{ id: string; name: string }>
  /** One row per date; each site's value keyed by site id. */
  rows: Array<Record<string, number | string>>
}

export function PortfolioClicksChart({ data }: { data: PortfolioSeries }) {
  return (
    <Card
      title="Clicks from Google, every site"
      subtitle="Daily clicks, stacked by site, last 90 days with data."
      table={{
        head: ['Date', ...data.sites.map((s) => s.name)],
        rows: data.rows.map((r) => [dayLabel(String(r.date)), ...data.sites.map((s) => Number(r[s.id] ?? 0))]),
      }}
    >
      <ResponsiveContainer>
        <AreaChart data={data.rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={32} {...axisProps} />
          <YAxis allowDecimals={false} width={36} {...axisProps} />
          <Tooltip {...tooltipBox} labelFormatter={(l) => dayLabel(String(l))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {data.sites.map((s, i) => (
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
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function PortfolioImpressionsChart({ data }: { data: PortfolioSeries }) {
  return (
    <Card
      title="Impressions, every site"
      subtitle="How often each site appeared in Google results. 7-day rolling average."
      table={{
        head: ['Date', ...data.sites.map((s) => s.name)],
        rows: data.rows.map((r) => [dayLabel(String(r.date)), ...data.sites.map((s) => Number(r[s.id] ?? 0))]),
      }}
    >
      <ResponsiveContainer>
        <LineChart data={data.rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={32} {...axisProps} />
          <YAxis tickFormatter={compact} width={40} {...axisProps} />
          <Tooltip {...tooltipBox} labelFormatter={(l) => dayLabel(String(l))} formatter={(v: unknown) => int.format(Math.round(Number(v)))} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          {data.sites.map((s, i) => (
            <Line
              key={s.id}
              type="monotone"
              dataKey={s.id}
              name={s.name}
              stroke={SITE_COLOURS[i % SITE_COLOURS.length]}
              strokeWidth={2}
              dot={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function PortfolioShareChart({ rows }: { rows: Array<{ name: string; clicks: number; impressions: number }> }) {
  return (
    <Card
      title="Where search visibility sits"
      subtitle="Last 28 days. Impressions show reach, clicks show what it turned into."
      table={{ head: ['Site', 'Clicks', 'Impressions'], rows: rows.map((r) => [r.name, r.clicks, r.impressions]) }}
    >
      <ResponsiveContainer>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" tickFormatter={compact} {...axisProps} />
          <YAxis type="category" dataKey="name" width={130} {...axisProps} tick={{ fill: AXIS, fontSize: 11 }} />
          <Tooltip {...tooltipBox} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="impressions" name="Impressions" fill={SITE_COLOURS[0]} radius={[0, 4, 4, 0]} maxBarSize={14} />
          <Bar dataKey="clicks" name="Clicks" fill={SITE_COLOURS[1]} radius={[0, 4, 4, 0]} maxBarSize={14} />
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

export function TrafficOverlayChart({ rows }: { rows: OverlayRow[] }) {
  return (
    <Card
      title="Clicks and impressions, this 28 days against the last"
      subtitle="Bars are clicks, lines are impressions. Grey is the 28 days before."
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
          <Bar yAxisId="c" dataKey="priorClicks" name="Clicks, 28 days before" fill={PRIOR} radius={[3, 3, 0, 0]} maxBarSize={8} />
          <Bar yAxisId="c" dataKey="clicks" name="Clicks" fill={CURRENT} radius={[3, 3, 0, 0]} maxBarSize={8} />
          <Line yAxisId="i" type="monotone" dataKey="priorImpressions" name="Impressions, 28 days before" stroke={PRIOR} strokeDasharray="4 3" strokeWidth={2} dot={false} />
          <Line yAxisId="i" type="monotone" dataKey="impressions" name="Impressions" stroke={SITE_COLOURS[1]} strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function PositionTrendChart({ rows }: { rows: OverlayRow[] }) {
  return (
    <Card
      title="Average position, day by day"
      subtitle="Lower is better, so the axis runs with position 1 at the top. Grey is the 28 days before."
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
          <Line type="monotone" dataKey="priorPosition" name="28 days before" stroke={PRIOR} strokeDasharray="4 3" strokeWidth={2} dot={false} connectNulls />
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

export function OpportunityScatter({
  points,
}: {
  points: Array<{ query: string; position: number; ctrPct: number; impressions: number; clicks: number }>
}) {
  return (
    <Card
      title="Opportunity map"
      subtitle="Each dot is a search query. Bigger dots get more impressions. Big dots in the shaded band (positions 4 to 20) are the cheapest wins."
      height="h-72"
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
