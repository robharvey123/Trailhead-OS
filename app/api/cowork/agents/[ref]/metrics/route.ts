import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, readBody, unauthorised } from '@/lib/agents/http'
import { defineMetricInput } from '@/lib/agents/schemas'
import { defineMetric } from '@/lib/agents/service'

// POST /api/cowork/agents/{ref}/metrics: define or update a scorecard metric.
export async function POST(request: NextRequest, { params }: { params: Promise<{ ref: string }> }) {
  if (!guard(request)) return unauthorised()
  try {
    const { ref } = await params
    const input = await readBody(request, defineMetricInput)
    return NextResponse.json(await defineMetric(agentDb, ref, input), { status: 201 })
  } catch (error) {
    return agentError(error, 'Failed to save metric')
  }
}
