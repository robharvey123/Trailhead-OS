import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, unauthorised } from '@/lib/agents/http'
import { listRunRequestsFilters } from '@/lib/agents/schemas'
import { listRunRequests } from '@/lib/agents/service'

// GET /api/cowork/agent-run-requests ?agent= ?status= (default queued, unexpired only)
export async function GET(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    const p = request.nextUrl.searchParams
    const f = listRunRequestsFilters.parse({ agent: p.get('agent') ?? undefined, status: p.get('status') ?? undefined })
    return NextResponse.json({ requests: await listRunRequests(agentDb, { agent: f.agent, status: f.status }) })
  } catch (error) {
    return agentError(error, 'Failed to load run requests')
  }
}
