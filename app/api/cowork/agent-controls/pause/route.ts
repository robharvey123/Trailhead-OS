import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readOptionalBody, unauthorised } from '@/lib/agents/http'
import { pauseAllInput } from '@/lib/agents/schemas'
import { pauseAll } from '@/lib/agents/service'
import { recordCoworkWrite } from '@/lib/cowork-audit'

// POST /api/cowork/agent-controls/pause {reason?} -> same shape as GET
// /api/cowork/agent-controls. Idempotent. The API may pause, never resume.
export async function POST(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    const input = await readOptionalBody(request, pauseAllInput)
    const controls = await pauseAll(agentDb, { reason: input.reason, via: 'api' })
    // The reason is not logged: it is free text.
    void recordCoworkWrite({ action: 'update', entity: 'agent', entityId: null, entityLabel: 'All agents', summary: 'Paused all agents' })
    return NextResponse.json(controls)
  } catch (error) {
    return agentError(error, 'Failed to pause agents')
  }
}
