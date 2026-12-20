import Link from 'next/link'
import Sparkline from '@/components/agents/Sparkline'
import { PRODUCT_LABEL, RAG_DOT, gbp, metricValue, signedDelta } from '@/lib/agents/format'
import type { ScorecardAgent } from '@/lib/agents/types'

const RAG_LABEL = { green: 'On target', amber: 'Close to target', red: 'Off target', grey: 'No target or no data' } as const

/** One agent's week: each metric against target with an 8-week trend, plus run totals. */
export default function ScorecardCard({ agent, showName = true }: { agent: ScorecardAgent; showName?: boolean }) {
  return (
    <section className="os-card overflow-hidden p-0">
      {showName ? (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
          <Link href={`/agents/${agent.slug}`} className="font-semibold text-[var(--text)] no-underline hover:text-[var(--accent-strong)]">
            {agent.name}
          </Link>
          <div className="flex items-center gap-2">
            {agent.product ? <span className="status-badge no-dot status-accent">{PRODUCT_LABEL[agent.product] ?? agent.product}</span> : null}
            {agent.status !== 'active' ? <span className="status-badge status-amber">{agent.status}</span> : null}
          </div>
        </header>
      ) : null}
      {agent.metrics.length === 0 ? (
        <p className="px-4 py-4 text-sm text-[var(--text-3)]">No metrics defined.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th className="text-right!">Value</th>
                <th className="text-right!">Target</th>
                <th className="text-right!">vs last week</th>
                <th>8 weeks</th>
              </tr>
            </thead>
            <tbody>
              {agent.metrics.map((m) => (
                <tr key={m.key}>
                  <td className="text-sm">
                    <span className="flex items-center gap-2">
                      <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${RAG_DOT[m.rag]}`} role="img" aria-label={RAG_LABEL[m.rag]} title={RAG_LABEL[m.rag]} />
                      {m.label}
                    </span>
                  </td>
                  <td className={`text-right text-sm tabular-nums ${m.value === null ? 'text-[var(--text-3)]' : 'font-semibold'}`}>{metricValue(m.value, m.unit)}</td>
                  <td className="td-num text-right">
                    {m.target === null ? '-' : `${m.higher_is_better ? '≥' : '≤'} ${metricValue(m.target, m.unit)}`}
                  </td>
                  <td className="td-num text-right">{signedDelta(m.delta, m.unit)}</td>
                  <td>
                    <Sparkline values={m.history.map((h) => h.value)} label={`${m.label}, last 8 weeks`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <footer className="flex flex-wrap gap-x-5 gap-y-1 border-t border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-xs text-[var(--text-2)]">
        <span>Runs <strong className="tabular-nums">{agent.runs}</strong></span>
        <span className={agent.failed ? 'text-[var(--red-strong)]' : undefined}>Failed <strong className="tabular-nums">{agent.failed}</strong></span>
        <span>Items <strong className="tabular-nums">{agent.items_processed}</strong></span>
        <span>Reported cost <strong className="tabular-nums">{gbp(agent.cost_gbp)}</strong></span>
      </footer>
    </section>
  )
}
