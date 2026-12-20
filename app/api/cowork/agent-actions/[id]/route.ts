import { NextResponse, type NextRequest } from 'next/server'
import { agentDb, agentError, guard, unauthorised } from '@/lib/agents/http'
import { DECISION_FIELDS } from '@/lib/agents/rules'
import { markExecutedInput } from '@/lib/agents/schemas'
import { getAction, markExecuted } from '@/lib/agents/service'
import { CoworkApiError } from '@/lib/cowork-api'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { id } = await params
    return NextResponse.json(await getAction(agentDb, id))
  } catch (error) {
    return agentError(error, 'Failed to load action')
  }
}

// PATCH: {executed_at?, execution_result?} ONLY. Any decision field is a 400:
// agents never approve or reject, a person does in the Trailhead OS UI.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  if (!guard(request)) return unauthorised()
  try {
    const { id } = await params
    const raw = await request.json().catch(() => {
      throw new CoworkApiError('Body must be JSON', 400)
    })
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new CoworkApiError('Body must be a JSON object', 400)
    if (DECISION_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(raw, field))) {
      return NextResponse.json(
        { error: 'decisions_are_human_only', message: 'Approve or reject in the Trailhead OS UI.' },
        { status: 400 }
      )
    }
    const input = markExecutedInput.parse(raw)
    return NextResponse.json(await markExecuted(agentDb, id, input))
  } catch (error) {
    return agentError(error, 'Failed to update action')
  }
}
