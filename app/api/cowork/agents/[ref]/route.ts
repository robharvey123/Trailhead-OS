import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { updateAgentInput } from '@/lib/agents/schemas'
import { getAgent, updateAgent } from '@/lib/agents/service'
import { recordCoworkWrite } from '@/lib/cowork-audit'

type Ctx = { params: Promise<{ ref: string }> }

export async function GET(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    return NextResponse.json(await getAgent(agentDb, ref))
  } catch (error) {
    return agentError(error, 'Failed to load agent')
  }
}

// PATCH: name, description, schedule, status (to paused or retired only),
// permission_level (lower only). Raising or resuming is a 403: a person does it.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    const input = await readBody(request, updateAgentInput)
    const agent = await updateAgent(agentDb, ref, input, 'api')
    void recordCoworkWrite({ action: 'update', entity: 'agent', entityId: agent.id, entityLabel: agent.name, summary: `Updated agent ${agent.name}: ${Object.keys(input).join(', ')}` })
    return NextResponse.json(agent)
  } catch (error) {
    return agentError(error, 'Failed to update agent')
  }
}
