import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { finishRunInput } from '@/lib/agents/schemas'
import { finishRun, getRun } from '@/lib/agents/service'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { id } = await params
    return NextResponse.json(await getRun(agentDb, id))
  } catch (error) {
    return agentError(error, 'Failed to load run')
  }
}

// PATCH: finish a run. Terminal runs are final (409).
export async function PATCH(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { id } = await params
    const input = await readBody(request, finishRunInput)
    return NextResponse.json(await finishRun(agentDb, id, input))
  } catch (error) {
    return agentError(error, 'Failed to finish run')
  }
}
