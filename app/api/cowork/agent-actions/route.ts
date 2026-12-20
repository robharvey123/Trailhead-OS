import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { agentDb, agentError, guard, unauthorised } from '@/lib/agents/http'
import { listActions } from '@/lib/agents/service'
import { APPROVAL_STATUSES } from '@/lib/agents/types'

const filters = z.object({
  status: z.enum(APPROVAL_STATUSES).optional(),
  agent: z.string().trim().min(1).max(64).optional(),
  unexecuted: z.enum(['true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
})

// GET /api/cowork/agent-actions ?status= ?agent= ?unexecuted=true ?limit=
export async function GET(request: NextRequest) {
  if (!guard(request)) return unauthorised()
  try {
    const p = request.nextUrl.searchParams
    const f = filters.parse({
      status: p.get('status') ?? undefined,
      agent: p.get('agent') ?? undefined,
      unexecuted: p.get('unexecuted') ?? undefined,
      limit: p.get('limit') ?? undefined,
    })
    const actions = await listActions(agentDb, {
      status: f.status,
      agent: f.agent,
      unexecuted: f.unexecuted === 'true',
      limit: f.limit,
      oldestFirst: f.status === 'pending' || f.unexecuted === 'true',
    })
    return NextResponse.json({ actions })
  } catch (error) {
    return agentError(error, 'Failed to load actions')
  }
}
