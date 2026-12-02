import { confirmUploadBodySchema } from '@/lib/rfi/schemas'
import { PUBLIC_HEADERS, publicJson, rfiErrorResponse } from '@/lib/rfi/http'
import { confirmUpload } from '@/lib/rfi/public'
import { gatePublic } from '@/lib/rfi/public-route'

type Params = { params: Promise<{ token: string }> }

/** Step 2: check the object landed and record it. Idempotent. */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params
  const gate = await gatePublic(request, token, 'save')
  if (gate.response) return gate.response
  try {
    const body = confirmUploadBodySchema.parse(await request.json().catch(() => ({})))
    return publicJson(await confirmUpload(gate.live, body, gate.ipHash))
  } catch (error) {
    return rfiErrorResponse(error, 'The file did not save. Please try again.', PUBLIC_HEADERS)
  }
}
