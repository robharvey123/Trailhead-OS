import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import AgentsTabs from '@/components/agents/AgentsTabs'
import NotReady from '@/components/agents/NotReady'
import ScorecardCard from '@/components/agents/ScorecardCard'
import { weekLabel } from '@/lib/agents/format'
import { agentsPageContext } from '@/lib/agents/page'
import { getScorecard } from '@/lib/agents/service'
import { addWeeks, currentWeekStart, isIsoDate, mondayOf } from '@/lib/agents/week'

export const metadata = { title: 'Agent scorecard' }
export const dynamic = 'force-dynamic'

/** Weekly agent scorecard, Monday to Sunday, Europe/London. */
export default async function AgentScorecardPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const { db } = await agentsPageContext()
  const sp = await searchParams
  const thisWeek = currentWeekStart()
  const week = sp.week && isIsoDate(sp.week) ? mondayOf(sp.week) : thisWeek
  const scorecard = await getScorecard(db, week).catch(() => null)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Agents"
        title="Scorecard"
        description="Each agent's numbers for the week against target. Values are reported by the agents."
        tabs={<AgentsTabs active="/agents/scorecard" />}
      />

      <nav className="flex flex-wrap items-center gap-2" aria-label="Week">
        <Link href={`/agents/scorecard?week=${addWeeks(week, -1)}`} className="btn btn-secondary btn-sm">‹ Previous</Link>
        <span className="px-2 text-sm font-semibold text-[var(--text)]">{weekLabel(week)}{week === thisWeek ? ' (this week)' : ''}</span>
        {week < thisWeek ? (
          <>
            <Link href={`/agents/scorecard?week=${addWeeks(week, 1)}`} className="btn btn-secondary btn-sm">Next ›</Link>
            <Link href="/agents/scorecard" className="btn btn-text btn-sm">This week</Link>
          </>
        ) : null}
      </nav>

      {!scorecard ? (
        <NotReady />
      ) : scorecard.agents.length === 0 ? (
        <div className="rounded-card border border-dashed border-[var(--border)] px-4 py-10 text-center text-sm text-[var(--text-3)]">No agents yet.</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {scorecard.agents.map((a) => (
            <ScorecardCard key={a.agent_id} agent={a} />
          ))}
        </div>
      )}
      <p className="text-xs text-[var(--text-3)]">Green is on target, amber is within 20% (25% where lower is better), red is further off, grey is no target or no data.</p>
    </div>
  )
}
