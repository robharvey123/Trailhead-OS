import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readOptionalBody, unauthorised } from '@/lib/agents/http'
import { runRequestInput } from '@/lib/agents/schemas'
import { createRunRequest, listRunRequests } from '@/lib/agents/service'

type Ctx = { params: Promise<{ ref: string }> }

// GET /api/cowork/agents/{ref}/run-requests: this agent's queued, unexpired requests.
export async function GET(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    return NextResponse.json({ requests: await listRunRequests(agentDb, { agent: ref }) })
  } catch (error) {
    return agentError(error, 'Failed to load run requests')
  }
}

// POST /api/cowork/agents/{ref}/run-requests {note?} -> 201 request (plus
// warning when paused) | 409 request_already_queued with the existing request.
// Queues a request; the agent's scheduled task picks it up at its next check.
export async function POST(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    const input = await readOptionalBody(request, runRequestInput)
    const { request: row, warning } = await createRunRequest(agentDb, ref, { note: input.note, via: 'api' })
    return NextResponse.json(warning ? { ...row, warning } : row, { status: 201 })
  } catch (error) {
    return agentError(error, 'Failed to queue run')
  }
}
