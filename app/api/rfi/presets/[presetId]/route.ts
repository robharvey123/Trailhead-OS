import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireRfiAdmin, rfiErrorResponse } from '@/lib/rfi/http'
import { supabaseService } from '@/lib/supabase/service'

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).nullable().optional(),
  is_default: z.literal(true).optional(),
  items: z
    .array(z.object({ library_item_id: z.string().uuid(), enabled: z.boolean(), required: z.boolean() }))
    .max(500)
    .optional(),
})

type Params = { params: Promise<{ presetId: string }> }

/** PATCH a preset: rename, make default, or set item switches (upsert per item). */
export async function PATCH(request: Request, { params }: Params) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  try {
    const { presetId } = await params
    const body = patchSchema.parse(await request.json())
    const { data: preset } = await supabaseService.from('rfi_presets').select('id').eq('id', presetId).maybeSingle()
    if (!preset) return NextResponse.json({ error: 'Template not found.' }, { status: 404 })

    if (body.is_default) {
      await supabaseService.from('rfi_presets').update({ is_default: false }).eq('is_default', true).neq('id', presetId)
    }
    const patch: Record<string, unknown> = {}
    if (body.name !== undefined) patch.name = body.name
    if (body.description !== undefined) patch.description = body.description
    if (body.is_default) patch.is_default = true
    if (Object.keys(patch).length > 0) {
      const { error } = await supabaseService.from('rfi_presets').update(patch).eq('id', presetId)
      if (error) return NextResponse.json({ error: 'Could not save the template.' }, { status: 500 })
    }
    if (body.items && body.items.length > 0) {
      const { error } = await supabaseService
        .from('rfi_preset_items')
        .upsert(body.items.map((i) => ({ preset_id: presetId, ...i, required: i.enabled && i.required })), {
          onConflict: 'preset_id,library_item_id',
        })
      if (error) return NextResponse.json({ error: 'Could not save the switches.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (error) {
    return rfiErrorResponse(error, 'Could not save the template.')
  }
}

/** DELETE a preset. The default one cannot be deleted; make another the default first. */
export async function DELETE(_request: Request, { params }: Params) {
  const denied = await requireRfiAdmin()
  if (denied) return denied
  const { presetId } = await params
  const { data } = await supabaseService.from('rfi_presets').select('is_default').eq('id', presetId).maybeSingle()
  if (!data) return NextResponse.json({ error: 'Template not found.' }, { status: 404 })
  if (data.is_default) return NextResponse.json({ error: 'This is the default template. Make another one the default first.' }, { status: 409 })
  const { error } = await supabaseService.from('rfi_presets').delete().eq('id', presetId)
  if (error) return NextResponse.json({ error: 'Could not delete the template.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
