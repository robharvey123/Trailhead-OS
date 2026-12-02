import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { itemOptionsSchema, showIfSchema } from '@/lib/rfi/schemas'
import { supabaseService } from '@/lib/supabase/service'

const patchSchema = z.object({
  label: z.string().trim().min(1).max(300).optional(),
  help_text: z.string().max(1000).nullable().optional(),
  example_text: z.string().max(500).nullable().optional(),
  options: itemOptionsSchema.nullable().optional(),
  show_if: showIfSchema.nullable().optional(),
  sort_order: z.number().int().optional(),
  active: z.boolean().optional(),
})

/**
 * PATCH a library item. Live requests hold their own snapshot, so nothing a
 * client is answering changes. Keys and types are fixed once created; switch
 * an item off (active false) rather than deleting it.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ itemId: string }> }) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { itemId } = await params
    const body = patchSchema.parse(await request.json())
    const { data, error } = await supabaseService.from('rfi_library_items').update(body).eq('id', itemId).select('*').maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not save the item.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    return NextResponse.json({ item: data })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not save the item.')
  }
}
