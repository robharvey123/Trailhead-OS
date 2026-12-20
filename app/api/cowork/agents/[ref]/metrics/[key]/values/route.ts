import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { recordMetricInput } from '@/lib/agents/schemas'
import { recordMetricValue } from '@/lib/agents/service'

// PUT /api/cowork/agents/{ref}/metrics/{key}/values {week_start, value, note?}.
// week_start snaps to the Monday of its week (Europe/London). Upserts.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ ref: string; key: string }> }) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref, key } = await params
    const input = await readBody(request, recordMetricInput)
    return NextResponse.json(await recordMetricValue(agentDb, ref, key, input))
  } catch (error) {
    return agentError(error, 'Failed to record metric value')
  }
}
