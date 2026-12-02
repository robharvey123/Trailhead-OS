import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { createRequestSchema } from '@/lib/rfi/schemas'
import { createRequest, listRequests } from '@/lib/rfi/server'
import { RFI_REQUEST_STATUSES } from '@/lib/rfi/types'

const listQuery = z.object({
  status: z.enum(RFI_REQUEST_STATUSES).optional(),
  account_id: z.string().uuid().optional(),
  engagement_id: z.string().uuid().optional(),
  project_id: z.string().uuid().optional(),
  include_archived: z.enum(['1', 'true']).optional(),
})

/** GET: the request list with progress. Filters: status, account_id, engagement_id, project_id, include_archived. */
export async function GET(request: Request) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const q = listQuery.parse(Object.fromEntries(new URL(request.url).searchParams))
    const rows = await listRequests({ ...q, include_archived: Boolean(q.include_archived) })
    return NextResponse.json({ requests: rows })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not load information requests.')
  }
}

/** POST: create a draft request from a preset or a full builder state. */
export async function POST(request: Request) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const body = createRequestSchema.parse(await request.json())
    const result = await createRequest(body)
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not create the request.')
  }
}
