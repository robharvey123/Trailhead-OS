import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { builderItemSchema } from '@/lib/rfi/schemas'
import { replaceItems } from '@/lib/rfi/server'

const bodySchema = z.object({ items: z.array(builderItemSchema).max(400) })

/**
 * PUT: the builder's full item list (autosave). Answered items missing from the
 * list are switched off, never deleted.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const body = bodySchema.parse(await request.json())
    return NextResponse.json(await replaceItems(id, body.items))
  } catch (error) {
    return rfiErrorResponse(error, 'Could not save the checklist.')
  }
}
