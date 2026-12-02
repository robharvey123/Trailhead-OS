import { answerBodySchema } from '@/lib/rfi/schemas'
import { PUBLIC_HEADERS, publicJson, rfiErrorResponse } from '@/lib/rfi/http'
import { saveAnswer } from '@/lib/rfi/public'
import { gatePublic } from '@/lib/rfi/public-route'

type Params = { params: Promise<{ token: string }> }

/** Save one answer. Body { item_id, state, value?, help_note? }. Last write wins per item. */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params
  const gate = await gatePublic(request, token, 'save')
  if (gate.response) return gate.response
  try {
    const body = answerBodySchema.parse(await request.json().catch(() => ({})))
    const result = await saveAnswer(gate.live, body, gate.ipHash)
    return publicJson(result)
  } catch (error) {
    return rfiErrorResponse(error, 'That answer did not save. Please try again.', PUBLIC_HEADERS)
  }
}
