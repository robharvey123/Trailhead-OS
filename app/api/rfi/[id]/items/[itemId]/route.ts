import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { reviewItem } from '@/lib/rfi/server'
import { RFI_REVIEW_STATUSES } from '@/lib/rfi/types'

const bodySchema = z.object({
  review_status: z.enum(RFI_REVIEW_STATUSES).optional(),
  review_note: z.string().max(2000).nullable().optional(),
  private_note: z.string().max(5000).nullable().optional(),
})

/** PATCH: Accept, Needs rework (note the client sees), or a private note. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; itemId: string }> }) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id, itemId } = await params
    const body = bodySchema.parse(await request.json())
    return NextResponse.json({ item: await reviewItem(id, itemId, body) })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not save the review.')
  }
}
