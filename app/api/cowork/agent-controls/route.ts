import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, unauthorised } from '@/lib/agents/http'
import { getControls } from '@/lib/agents/service'

// GET /api/cowork/agent-controls -> { all_paused, paused_at, paused_via, reason }.
// Pause with POST /api/cowork/agent-controls/pause. There is no resume route:
// only a person can resume, in Trailhead OS under Agents.
export async function GET(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    return NextResponse.json(await getControls(agentDb))
  } catch (error) {
    return agentError(error, 'Failed to load agent controls')
  }
}
