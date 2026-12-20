import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { proposeActionInput } from '@/lib/agents/schemas'
import { proposeAction } from '@/lib/agents/service'

// POST /api/cowork/agent-runs/{id}/actions: propose an action. The response
// carries risk and approval_status: proceed only when auto_approved, otherwise
// wait for a person to approve it in Trailhead OS.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!guard(request)) return unauthorised()
  try {
    const { id } = await params
    const input = await readBody(request, proposeActionInput)
    const { existing, action } = await proposeAction(agentDb, id, input)
    if (existing) return NextResponse.json({ error: 'An action with this dedupe_key already exists', action }, { status: 409 })
    return NextResponse.json(action, { status: 201 })
  } catch (error) {
    return agentError(error, 'Failed to propose action')
  }
}
