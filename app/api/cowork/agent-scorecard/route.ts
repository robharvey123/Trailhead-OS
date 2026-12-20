import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, unauthorised } from '@/lib/agents/http'
import { getScorecard } from '@/lib/agents/service'

// GET /api/cowork/agent-scorecard ?week=YYYY-MM-DD (defaults to the current week)
export async function GET(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    return NextResponse.json(await getScorecard(agentDb, request.nextUrl.searchParams.get('week')))
  } catch (error) {
    return agentError(error, 'Failed to load scorecard')
  }
}
