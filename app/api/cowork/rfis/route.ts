import { NextRequest } from 'next/server'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { recordCoworkWrite } from '@/lib/cowork-audit'
import { coworkCreateRfiSchema, createCoworkRfi, listCoworkRfis } from '@/lib/cowork-rfi'
import { rfiErrorResponse } from '@/lib/rfi/http'

// GET /api/cowork/rfis?status=&account=&account_id=&include_archived=1&limit=
export async function GET(request: NextRequest) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const p = request.nextUrl.searchParams
    const limit = Number(p.get('limit'))
    return Response.json(
      await listCoworkRfis({
        status: p.get('status'),
        account_id: p.get('account_id'),
        account_name: p.get('account') ?? p.get('account_name'),
        include_archived: p.get('include_archived') === '1',
        limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 200) : 50,
      })
    )
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to load information requests')
  }
}

// POST /api/cowork/rfis: create, and by default mint the client link (returned once).
export async function POST(request: NextRequest) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const body = coworkCreateRfiSchema.parse(await request.json().catch(() => ({})))
    const result = await createCoworkRfi(body)
    void recordCoworkWrite({
      action: 'create',
      entity: 'rfi',
      entityId: result.id,
      entityLabel: result.title,
      summary: `Created information request "${result.title}"${result.link_url ? ' and its client link' : ''}`,
      payload: { ...body },
    })
    return Response.json(result, { status: 201 })
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to create the information request')
  }
}
