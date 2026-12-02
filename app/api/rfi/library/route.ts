import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { itemOptionsSchema, showIfSchema } from '@/lib/rfi/schemas'
import { builderItemsFromPreset, loadLibrary } from '@/lib/rfi/server'
import { supabaseService } from '@/lib/supabase/service'
import { RFI_ITEM_TYPES } from '@/lib/rfi/types'

/**
 * GET: the library. ?preset=<key> also returns that preset as builder items
 * (every active item, switched by the preset). ?all=1 includes inactive items.
 */
export async function GET(request: Request) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const url = new URL(request.url)
    const library = await loadLibrary({ includeInactive: url.searchParams.get('all') === '1' })
    const presetKey = url.searchParams.get('preset')
    const items = presetKey !== null ? builderItemsFromPreset(await loadLibrary(), presetKey || null) : undefined
    return NextResponse.json({ ...library, builder_items: items })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not load the RFI library.')
  }
}

const newItemSchema = z.object({
  section_id: z.string().uuid(),
  key: z.string().regex(/^[a-z][a-z0-9_]*$/).max(80),
  label: z.string().trim().min(1).max(300),
  type: z.enum(RFI_ITEM_TYPES),
  help_text: z.string().max(1000).nullable().optional(),
  example_text: z.string().max(500).nullable().optional(),
  options: itemOptionsSchema.nullable().optional(),
  show_if: showIfSchema.nullable().optional(),
})

/** POST: add a library item (Settings, RFI library). Off in every preset until switched on. */
export async function POST(request: Request) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const body = newItemSchema.parse(await request.json())
    const { data: last } = await supabaseService
      .from('rfi_library_items')
      .select('sort_order')
      .eq('section_id', body.section_id)
      .order('sort_order', { ascending: false })
      .limit(1)
      .maybeSingle()
    const { data, error } = await supabaseService
      .from('rfi_library_items')
      .insert({
        ...body,
        help_text: body.help_text ?? null,
        example_text: body.example_text ?? null,
        options: body.options ?? null,
        show_if: body.show_if ?? null,
        is_sensitive: body.type === 'access',
        sort_order: Number(last?.sort_order ?? 0) + 10,
        active: true,
      })
      .select('*')
      .single()
    if (error) {
      return NextResponse.json(
        { error: error.code === '23505' ? 'An item with that key already exists. Pick another key.' : 'Could not add the item.' },
        { status: error.code === '23505' ? 409 : 500 }
      )
    }
    return NextResponse.json({ item: data }, { status: 201 })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not add the item.')
  }
}
