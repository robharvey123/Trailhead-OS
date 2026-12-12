'use client'

import type { ReactNode } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

// Same palette and card as the Books charts: a legend, a tooltip and a
// table behind every chart, because two of the series colours sit under 3:1
// on white.
const SERIES = ['#257de0', '#f47230', '#00b894'] as const
const GRID = '#e2e8f0'
const AXIS = '#5B6B82'

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 })
const gbp2 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const compact = (v: number) => (Math.abs(v) >= 1000 ? `£${(v / 1000).toFixed(Math.abs(v) >= 10000 ? 0 : 1)}k` : gbp.format(v))
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

const axisProps = { tick: { fill: AXIS, fontSize: 12 }, axisLine: false, tickLine: false } as const
const tooltipProps = {
  formatter: (value: unknown) => gbp2.format(Number(value)),
  contentStyle: { borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12 },
  labelStyle: { color: '#0f172a', fontWeight: 600 },
} as const

function Card({ title, subtitle, children, table, height = 'h-64' }: { title: string; subtitle?: string; children: ReactNode; table: { head: string[]; rows: Array<Array<string | number>> }; height?: string }) {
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
              <tr>{table.head.map((h, i) => <th key={h} className={i > 0 ? 'text-right' : undefined}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => <td key={j} className={j > 0 ? 'text-right tabular-nums' : undefined}>{typeof c === 'number' ? gbp2.format(c) : c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

export function NetWorthChart({ rows }: { rows: { day: string; netWorth: number; assets: number; liabilities: number }[] }) {
  const data = rows.map((r) => ({ ...r, label: dayLabel(r.day) }))
  return (
    <Card
      title="Net worth over time"
      subtitle={rows.length < 2 ? 'Builds up one point a day from your first sync.' : 'One point a day, from the sync.'}
      table={{ head: ['Day', 'Assets', 'Debts', 'Net worth'], rows: [...rows].reverse().map((r) => [dayLabel(r.day), r.assets, r.liabilities, r.netWorth]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" {...axisProps} minTickGap={24} />
          <YAxis {...axisProps} tickFormatter={compact} width={56} domain={['auto', 'auto']} />
          <Tooltip {...tooltipProps} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line type="monotone" dataKey="netWorth" name="Net worth" stroke={SERIES[0]} strokeWidth={2} dot={rows.length < 3} />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function CashFlowChart({ rows }: { rows: { month: string; moneyIn: number; moneyOut: number; net: number }[] }) {
  const data = rows.map((r) => ({ ...r, label: monthLabel(r.month) }))
  return (
    <Card
      title="Cash flow by month"
      subtitle="Money in and out of your bank accounts. Moves between your own accounts are left out."
      table={{ head: ['Month', 'In', 'Out', 'Net'], rows: [...rows].reverse().map((r) => [monthLabel(r.month), r.moneyIn, r.moneyOut, r.net]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" {...axisProps} />
          <YAxis {...axisProps} tickFormatter={compact} width={56} />
          <Tooltip {...tooltipProps} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="moneyIn" name="In" fill={SERIES[2]} radius={[3, 3, 0, 0]} />
          <Bar dataKey="moneyOut" name="Out" fill={SERIES[1]} radius={[3, 3, 0, 0]} />
          <Line type="monotone" dataKey="net" name="Net" stroke={SERIES[0]} strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function SpendingChart({ rows, monthName }: { rows: { category: string; thisMonth: number; average: number }[]; monthName: string }) {
  const top = rows.slice(0, 10)
  return (
    <Card
      title={`Spending in ${monthName}`}
      subtitle="By category, against your average for the three months before."
      height={top.length > 6 ? 'h-80' : 'h-64'}
      table={{ head: ['Category', monthName, '3-month average'], rows: rows.map((r) => [r.category, r.thisMonth, r.average]) }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={top} layout="vertical" margin={{ top: 4, right: 8, bottom: 0, left: 8 }}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" {...axisProps} tickFormatter={compact} />
          <YAxis type="category" dataKey="category" {...axisProps} width={96} />
          <Tooltip {...tooltipProps} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="thisMonth" name={monthName} fill={SERIES[0]} radius={[0, 3, 3, 0]} barSize={12} />
          <Bar dataKey="average" name="3-month average" fill={SERIES[1]} radius={[0, 3, 3, 0]} barSize={12} />
        </ComposedChart>
      </ResponsiveContainer>
    </Card>
  )
}
