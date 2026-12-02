import { NextResponse } from 'next/server'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { updateRequestSchema } from '@/lib/rfi/schemas'
import { getRequestDetail, updateRequest } from '@/lib/rfi/server'

type Params = { params: Promise<{ id: string }> }

/** GET: the full request (items, responses, files metadata, events, progress). */
export async function GET(_request: Request, { params }: Params) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    return NextResponse.json(await getRequestDetail(id))
  } catch (error) {
    return rfiErrorResponse(error, 'Could not load the request.')
  }
}

/** PATCH: request details (who it is for, message, due date, reminders, strict mode). */
export async function PATCH(request: Request, { params }: Params) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const body = updateRequestSchema.parse(await request.json())
    return NextResponse.json({ request: await updateRequest(id, body) })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not save the request.')
  }
}
