import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { createAgentInput, listAgentsFilters } from '@/lib/agents/schemas'
import { createAgent, listAgents } from '@/lib/agents/service'
import { recordCoworkWrite } from '@/lib/cowork-audit'

// GET /api/cowork/agents ?status= ?department= ?product=
export async function GET(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    const params = request.nextUrl.searchParams
    const filters = listAgentsFilters.parse({
      status: params.get('status') ?? undefined,
      department: params.get('department') ?? undefined,
      product: params.get('product') ?? undefined,
    })
    return NextResponse.json({ agents: await listAgents(agentDb, filters) })
  } catch (error) {
    return agentError(error, 'Failed to load agents')
  }
}

// POST /api/cowork/agents. A repeated slug is a 409 with the existing row.
export async function POST(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    const input = await readBody(request, createAgentInput)
    const { existing, agent } = await createAgent(agentDb, input)
    if (existing) return NextResponse.json({ error: `An agent with slug "${agent.slug}" already exists`, agent }, { status: 409 })
    void recordCoworkWrite({ action: 'create', entity: 'agent', entityId: agent.id, entityLabel: agent.name, summary: `Registered agent ${agent.name} (${agent.permission_level})` })
    return NextResponse.json(agent, { status: 201 })
  } catch (error) {
    return agentError(error, 'Failed to create agent')
  }
}
