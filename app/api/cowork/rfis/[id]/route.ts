import { NextRequest } from 'next/server'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { getCoworkRfi, rfiId } from '@/lib/cowork-rfi'
import { rfiErrorResponse } from '@/lib/rfi/http'

type Params = { params: Promise<{ id: string }> }

// GET /api/cowork/rfis/:id: status, progress, item switches and answers by section. Never the link.
export async function GET(request: NextRequest, { params }: Params) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const { id } = await params
    return Response.json(await getCoworkRfi(rfiId.parse(id)))
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to load the information request')
  }
}
