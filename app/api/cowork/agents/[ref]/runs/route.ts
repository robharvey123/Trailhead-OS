import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { startRunInput } from '@/lib/agents/schemas'
import { startRun } from '@/lib/agents/service'

// POST /api/cowork/agents/{ref}/runs. 409 agents_paused_globally, agent_paused
// or agent_retired when the agent may not run; a repeated idempotency_key is a
// 409 with the existing run. Optional request_id claims a queued run request
// (409 request_not_available if it was claimed, cancelled or expired).
export async function POST(request: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    const input = await readBody(request, startRunInput)
    const { existing, run } = await startRun(agentDb, ref, input)
    if (existing) return NextResponse.json({ error: 'A run with this idempotency_key already exists', run }, { status: 409 })
    return NextResponse.json(run, { status: 201 })
  } catch (error) {
    return agentError(error, 'Failed to start run')
  }
}
