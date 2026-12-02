import { NextRequest } from 'next/server'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { recordCoworkWrite } from '@/lib/cowork-audit'
import { regenerateCoworkRfiLink, revokeCoworkRfiLink, rfiId } from '@/lib/cowork-rfi'
import { rfiErrorResponse } from '@/lib/rfi/http'

type Params = { params: Promise<{ id: string }> }

// POST /api/cowork/rfis/:id/link: a new client link (returned once). The old one stops working.
export async function POST(request: NextRequest, { params }: Params) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const { id } = await params
    const result = await regenerateCoworkRfiLink(rfiId.parse(id))
    void recordCoworkWrite({ action: 'update', entity: 'rfi', entityId: result.id, entityLabel: result.title, summary: `New client link for "${result.title}"` })
    return Response.json(result)
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to create the link')
  }
}

// DELETE /api/cowork/rfis/:id/link: revoke. The client sees "This link is no longer active".
export async function DELETE(request: NextRequest, { params }: Params) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const { id } = await params
    const result = await revokeCoworkRfiLink(rfiId.parse(id))
    if (result.revoked) {
      void recordCoworkWrite({ action: 'update', entity: 'rfi', entityId: result.id, entityLabel: result.title, summary: `Revoked the client link for "${result.title}"` })
    }
    return Response.json(result)
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to revoke the link')
  }
}
