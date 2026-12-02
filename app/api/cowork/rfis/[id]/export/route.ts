import { NextRequest } from 'next/server'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { getCoworkRfiExport, rfiId } from '@/lib/cowork-rfi'
import { rfiErrorResponse } from '@/lib/rfi/http'

type Params = { params: Promise<{ id: string }> }

// GET /api/cowork/rfis/:id/export: the answers as build-brief markdown.
export async function GET(request: NextRequest, { params }: Params) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const { id } = await params
    return Response.json(await getCoworkRfiExport(rfiId.parse(id)))
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to export the information request')
  }
}
