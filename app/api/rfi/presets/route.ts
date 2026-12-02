import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { builderItemSchema } from '@/lib/rfi/schemas'
import { saveAsPreset } from '@/lib/rfi/server'

const bodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).nullable().optional(),
  items: z.array(builderItemSchema).min(1).max(400),
})

/** POST: "Save as template". Custom items join the library so the preset can point at them. */
export async function POST(request: Request) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const body = bodySchema.parse(await request.json())
    const preset = await saveAsPreset(body.name, body.items, body.description)
    return NextResponse.json({ preset }, { status: 201 })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not save the template.')
  }
}
