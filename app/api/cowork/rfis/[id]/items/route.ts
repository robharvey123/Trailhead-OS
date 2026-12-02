import { NextRequest } from 'next/server'
import { validateCoworkToken } from '@/lib/cowork-auth'
import { recordCoworkWrite } from '@/lib/cowork-audit'
import { coworkUpdateItemsSchema, rfiId, updateCoworkRfiItems } from '@/lib/cowork-rfi'
import { rfiErrorResponse } from '@/lib/rfi/http'

type Params = { params: Promise<{ id: string }> }

// PATCH /api/cowork/rfis/:id/items: { overrides?: [{key, enabled?, required?, label?, help_text?}], custom_items?: [...] }
export async function PATCH(request: NextRequest, { params }: Params) {
  if (!validateCoworkToken(request)) return Response.json({ error: 'Unauthorised' }, { status: 401 })
  try {
    const { id } = await params
    const body = coworkUpdateItemsSchema.parse(await request.json().catch(() => ({})))
    const result = await updateCoworkRfiItems(rfiId.parse(id), body)
    void recordCoworkWrite({
      action: 'update',
      entity: 'rfi',
      entityId: result.id,
      entityLabel: result.title,
      summary: `Changed the checklist on "${result.title}": ${result.items_on} items on, ${result.required} required`,
      payload: { ...body },
    })
    return Response.json(result)
  } catch (error) {
    return rfiErrorResponse(error, 'Failed to update the checklist')
  }
}
