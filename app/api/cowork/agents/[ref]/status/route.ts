import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, unauthorised } from '@/lib/agents/http'
import { getAgentStatus } from '@/lib/agents/service'

// GET /api/cowork/agents/{slug|uuid}/status -> { runnable, reasons, all_paused,
// agent_status, permission_level, queued_request }. Agents call this at the
// start of a run and between batches, and stop when runnable is false.
export async function GET(request: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    return NextResponse.json(await getAgentStatus(agentDb, ref))
  } catch (error) {
    return agentError(error, 'Failed to load agent status')
  }
}
