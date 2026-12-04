'use client'

import type { ReactNode } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

// Categorical slots in fixed order (validated: CVD and normal-vision separation
// pass for all pairs of the first three on white). Orange and aqua sit under
// 3:1 contrast on white, so every chart carries a legend, a tooltip and a table.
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

function Card({ title, subtitle, children, table }: { title: string; subtitle?: string; children: ReactNode; table: { head: string[]; rows: Array<Array<string | number>> } }) {
  return (
    <div className="os-card p-5">
      <h2 className="text-base font-semibold text-[color:var(--text)]">{title}</h2>
      {subtitle ? <p className="mb-3 text-xs text-[color:var(--text-3)]">{subtitle}</p> : <div className="mb-3" />}
      <div className="h-64 w-full">{children}</div>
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
                      {typeof c === 'number' ? gbp2.format(c) : c}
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

export function MonthlyProfitChart({ rows }: { rows: Array<{ month: string; income: number; costs: number; profit: number }> }) {
  const data = rows.map((r) => ({ ...r, label: monthLabel(r.month) }))
  return (
    <Card
      title="Income, costs and profit by month"
      subtitle="From the ledger. Costs are before corporation tax."
      table={{ head: ['Month', 'Income', 'Costs', 'Profit'], rows: data.map((r) => [r.label, r.income, r.costs, r.profit]) }}
    >
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" {...axisProps} />
          <YAxis tickFormatter={compact} width={56} {...axisProps} />
          <Tooltip {...tooltipProps} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <ReferenceLine y={0} stroke={AXIS} />
          <Bar dataKey="income" name="Income" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Bar dataKey="costs" name="Costs" fill={SERIES[1]} radius={[4, 4, 0, 0]} maxBarSize={22} />
          <Line dataKey="profit" name="Profit" stroke={SERIES[2]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#ffffff', fill: SERIES[2] }} />
        </ComposedChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function CashChart({ rows }: { rows: Array<{ month: string; cash: number }> }) {
  const data = rows.map((r) => ({ ...r, label: monthLabel(r.month) }))
  return (
    <Card title="Cash in the bank, month end" subtitle="All bank accounts, in pounds, from the ledger." table={{ head: ['Month', 'Cash'], rows: data.map((r) => [r.label, r.cash]) }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" {...axisProps} />
          <YAxis tickFormatter={compact} width={56} {...axisProps} />
          <Tooltip {...tooltipProps} />
          <ReferenceLine y={0} stroke={AXIS} />
          <Line dataKey="cash" name="Cash" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#ffffff', fill: SERIES[0] }} />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function SpendChart({ rows }: { rows: Array<{ code: string; name: string; amount: number }> }) {
  const top = rows.slice(0, 8)
  const rest = rows.slice(8).reduce((s, r) => s + r.amount, 0)
  const data = rest > 0 ? [...top, { code: '', name: 'Everything else', amount: Math.round(rest * 100) / 100 }] : top
  return (
    <Card title="Where the money went this year" subtitle="Costs by account, before corporation tax." table={{ head: ['Account', 'Spend'], rows: data.map((r) => [`${r.code} ${r.name}`.trim(), r.amount]) }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid horizontal={false} stroke={GRID} />
          <XAxis type="number" tickFormatter={compact} {...axisProps} />
          <YAxis type="category" dataKey="name" width={150} {...axisProps} tick={{ fill: AXIS, fontSize: 11 }} />
          <Tooltip {...tooltipProps} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Bar dataKey="amount" name="Spend" fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function AgedChart({ rows }: { rows: Array<{ bucket: string; debtors: number; creditors: number }> }) {
  return (
    <Card
      title="Owed to us and owed by us, by age"
      subtitle="Unpaid invoices and unpaid bills, by days past due."
      table={{ head: ['Age', 'Owed to us', 'Owed by us'], rows: rows.map((r) => [r.bucket, r.debtors, r.creditors]) }}
    >
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="bucket" {...axisProps} />
          <YAxis tickFormatter={compact} width={56} {...axisProps} />
          <Tooltip {...tooltipProps} cursor={{ fill: 'rgba(148,163,184,0.12)' }} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="debtors" name="Owed to us" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="creditors" name="Owed by us" fill={SERIES[1]} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </Card>
  )
}

export function LoansChart({ loans }: { loans: Array<{ code: string; name: string; points: Array<{ month: string; owedToDirector: number }> }> }) {
  // Three lines at most: more would fail colour separation. Fold the rest.
  const shown = loans.slice(0, 3)
  const months = shown[0]?.points.map((p) => p.month) ?? []
  const data = months.map((m, i) => {
    const row: Record<string, string | number> = { label: monthLabel(m) }
    for (const l of shown) row[l.code] = l.points[i]?.owedToDirector ?? 0
    return row
  })
  return (
    <Card
      title="Director’s loan accounts, month end"
      subtitle="Above nil the company owes the director. Below nil the director owes the company (overdrawn)."
      table={{ head: ['Month', ...shown.map((l) => l.name)], rows: data.map((r) => [r.label as string, ...shown.map((l) => Number(r[l.code]))]) }}
    >
      {shown.length === 0 ? (
        <p className="pt-20 text-center text-sm text-[color:var(--text-3)]">No loan account movements yet.</p>
      ) : (
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" {...axisProps} />
            <YAxis tickFormatter={compact} width={56} {...axisProps} />
            <Tooltip {...tooltipProps} />
            {shown.length > 1 ? <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} /> : null}
            <ReferenceLine y={0} stroke={AXIS} />
            {shown.map((l, i) => (
              <Line key={l.code} dataKey={l.code} name={l.name} stroke={SERIES[i]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#ffffff', fill: SERIES[i] }} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </Card>
  )
}

export function ForecastChart({ weeks }: { weeks: Array<{ start: string; closing: number; receipts: number; billsDue: number; regular: number }> }) {
  const data = weeks.map((w) => ({ ...w, label: dayLabel(w.start) }))
  return (
    <Card
      title="Cash forecast, next 13 weeks"
      subtitle="Closing balance each week: invoices in on due dates, bills and running costs out."
      table={{ head: ['Week of', 'In', 'Bills', 'Running costs', 'Closing'], rows: data.map((w) => [w.label, w.receipts, w.billsDue, w.regular, w.closing]) }}
    >
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" {...axisProps} />
          <YAxis tickFormatter={compact} width={56} {...axisProps} />
          <Tooltip {...tooltipProps} />
          <ReferenceLine y={0} stroke="#B91C1C" strokeDasharray="4 4" />
          <Line dataKey="closing" name="Closing cash" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#ffffff', fill: SERIES[0] }} />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  )
}
