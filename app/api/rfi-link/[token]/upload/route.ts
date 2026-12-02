import { uploadBodySchema } from '@/lib/rfi/schemas'
import { PUBLIC_HEADERS, publicJson, rfiErrorResponse } from '@/lib/rfi/http'
import { createUpload } from '@/lib/rfi/public'
import { gatePublic } from '@/lib/rfi/public-route'

type Params = { params: Promise<{ token: string }> }

/**
 * Step 1 of an upload: checks type, size and limits, then returns a signed
 * upload URL for one object in the private bucket. The browser PUTs the file
 * there, then calls /upload/confirm.
 */
export async function POST(request: Request, { params }: Params) {
  const { token } = await params
  const gate = await gatePublic(request, token, 'upload')
  if (gate.response) return gate.response
  try {
    const body = uploadBodySchema.parse(await request.json().catch(() => ({})))
    return publicJson(await createUpload(gate.live, body))
  } catch (error) {
    return rfiErrorResponse(error, 'The upload could not start. Please try again.', PUBLIC_HEADERS)
  }
}
