import { submitBodySchema } from '@/lib/rfi/schemas'
import { PUBLIC_HEADERS, publicJson, rfiErrorResponse } from '@/lib/rfi/http'
import { submit } from '@/lib/rfi/public'
import { gatePublic } from '@/lib/rfi/public-route'

type Params = { params: Promise<{ token: string }> }

/**
 * Submit. Required items are recomputed on the server. 409 with the missing
 * list when the client must confirm, 422 in strict mode.
 */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params
  const gate = await gatePublic(request, token, 'submit')
  if (gate.response) return gate.response
  try {
    const body = submitBodySchema.parse(await request.json().catch(() => ({})))
    const result = await submit(gate.live, body.confirm_missing === true)
    if (!result.ok) {
      return publicJson(
        {
          error: result.strict
            ? 'Some required items are still missing. Please fill them in before sending.'
            : 'Some required items are still missing. Send anyway?',
          code: result.strict ? 'missing_required_strict' : 'missing_required',
          missing: result.missing,
        },
        { status: result.strict ? 422 : 409 }
      )
    }
    return publicJson({ submitted: true, missing: result.missing })
  } catch (error) {
    return rfiErrorResponse(error, 'That did not send. Please try again.', PUBLIC_HEADERS)
  }
}
