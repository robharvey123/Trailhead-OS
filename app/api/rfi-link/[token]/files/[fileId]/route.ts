import { z } from 'zod'
import { PUBLIC_HEADERS, publicJson, rfiErrorResponse } from '@/lib/rfi/http'
import { deleteFile } from '@/lib/rfi/public'
import { gatePublic } from '@/lib/rfi/public-route'

type Params = { params: Promise<{ token: string; fileId: string }> }

/** Remove one of the client's own uploads. */
export async function DELETE(request: Request, { params }: Params) {
  const { token, fileId } = await params
  const gate = await gatePublic(request, token, 'save')
  if (gate.response) return gate.response
  try {
    const id = z.string().uuid().parse(fileId)
    return publicJson(await deleteFile(gate.live, id, gate.ipHash))
  } catch (error) {
    return rfiErrorResponse(error, 'That file could not be removed. Please try again.', PUBLIC_HEADERS)
  }
}
