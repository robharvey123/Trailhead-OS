'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth/roles'
import { cleanSignaturePath } from '@/lib/contracts/signature'
import { defaultTemplate } from '@/lib/contracts/templates'
import { createClient } from '@/lib/supabase/server'

export type ActionResult = { error?: string; slug?: string }

async function adminClient() {
  const supabase = await createClient()
  await requireAdmin(supabase)
  return supabase
}

export async function saveContractSignature(input: { signatory_name: string; signatory_title: string; signature_svg: string | null }): Promise<ActionResult> {
  try {
    const supabase = await adminClient()
    const name = input.signatory_name.trim()
    const title = input.signatory_title.trim()
    if (name.length < 2) return { error: 'Enter the name that signs.' }
    const svg = input.signature_svg ? cleanSignaturePath(input.signature_svg) : null
    if (input.signature_svg && !svg) return { error: 'That signature is too short. Draw it again.' }
    const { error } = await supabase.from('contract_settings').upsert(
      { key: 'default', signatory_name: name, signatory_title: title || 'Director', signature_svg: svg, signature_updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    )
    if (error) return { error: error.message }
    revalidatePath('/settings/contracts')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not save' }
  }
}

export async function saveSolicitorReview(formData: FormData): Promise<ActionResult> {
  try {
    const supabase = await adminClient()
    const date = String(formData.get('solicitor_reviewed_at') ?? '').trim()
    const name = String(formData.get('solicitor_name') ?? '').trim()
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Enter a valid date.' }
    const { error } = await supabase
      .from('contract_settings')
      .upsert({ key: 'default', solicitor_reviewed_at: date || null, solicitor_name: name || null }, { onConflict: 'key' })
    if (error) return { error: error.message }
    revalidatePath('/settings/contracts')
    revalidatePath('/contracts')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not save' }
  }
}

const Clause = z.object({ id: z.string().min(1).max(80), heading: z.string().max(200), body: z.string().max(20000) })
const TemplateBody = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).nullable(),
  active: z.boolean(),
  content: z.object({
    title: z.string().trim().min(2).max(200),
    intro: z.string().max(4000),
    clauses: z.array(Clause).max(60),
    schedules: z.array(Clause).max(20),
    defaults: z.object({
      start_date: z.null(),
      initial_term_months: z.number().int().min(0).max(120),
      notice_days: z.number().int().min(0).max(365),
      uptime_percent: z.number().min(0).max(100),
      response_hours: z.number().min(0).max(720),
      payment_days: z.number().int().min(0).max(365),
      liability_months: z.number().int().min(1).max(120),
    }),
  }),
})

export async function saveTemplate(input: z.input<typeof TemplateBody>): Promise<ActionResult> {
  try {
    const supabase = await adminClient()
    const parsed = TemplateBody.safeParse(input)
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return { error: `${issue?.path.join('.') ?? ''} ${issue?.message ?? 'Invalid template'}`.trim() }
    }
    const { id, ...rest } = parsed.data
    const { error } = await supabase.from('contract_templates').update(rest).eq('id', id)
    if (error) return { error: error.message }
    revalidatePath('/settings/contracts', 'layout')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not save' }
  }
}

/** Put a seeded template back to the wording it shipped with. Name and on/off stay. */
export async function resetTemplate(id: string, slug: string): Promise<ActionResult> {
  try {
    const supabase = await adminClient()
    const base = defaultTemplate(slug)
    if (!base) return { error: 'This template has no default wording to reset to.' }
    const { error } = await supabase
      .from('contract_templates')
      .update({ content: { title: base.title, intro: base.intro, clauses: base.clauses, schedules: base.schedules, defaults: base.defaults } })
      .eq('id', id)
    if (error) return { error: error.message }
    revalidatePath('/settings/contracts', 'layout')
    return {}
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not reset' }
  }
}

/** Copy a template into a new custom one, for a different kind of deal. */
export async function duplicateTemplate(id: string): Promise<ActionResult> {
  try {
    const supabase = await adminClient()
    const { data, error } = await supabase.from('contract_templates').select('name, description, content, sort_order').eq('id', id).maybeSingle()
    if (error || !data) return { error: error?.message ?? 'Template not found' }
    const slug = `custom-${Date.now().toString(36)}`
    const { error: insertError } = await supabase.from('contract_templates').insert({
      slug,
      name: `${data.name} (copy)`,
      kind: 'custom',
      description: data.description,
      content: data.content,
      sort_order: (Number(data.sort_order) || 0) + 100,
    })
    if (insertError) return { error: insertError.message }
    revalidatePath('/settings/contracts', 'layout')
    return { slug }
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not copy' }
  }
}
