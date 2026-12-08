'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/auth/roles'
import { inviteSalesUser } from '@/lib/auth/sales-invite'
import { createInvite as createInviteRow } from '@/lib/db/invites'
import { isSeatRole, MODULES, presetModuleMap, type ModuleMap, type SeatRole } from '@/lib/auth/access'

export type TeamActionResult = { ok: true; link?: string; emailed?: boolean; userId?: string } | { ok: false; error: string }

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function adminOrError() {
  const supabase = await createClient()
  try {
    const admin = await requireAdmin(supabase)
    return { supabase, admin }
  } catch {
    return null
  }
}

/** Replace a seat's module switches and products. Service role: the rows are admin-only and the caller is checked above. */
async function writeAccess(userId: string, modules: ModuleMap, products: string[]): Promise<string | null> {
  const db = createAdminClient()
  const moduleRows = MODULES.filter((m) => modules[m.key] && modules[m.key] !== 'off').map((m) => ({
    user_id: userId,
    module: m.key,
    level: modules[m.key],
    updated_at: new Date().toISOString(),
  }))
  const { error: delM } = await db.from('user_modules').delete().eq('user_id', userId)
  if (delM) return delM.message
  if (moduleRows.length) {
    const { error } = await db.from('user_modules').insert(moduleRows)
    if (error) return error.message
  }
  const { data: known } = await db.from('team_products').select('slug')
  const valid = new Set((known ?? []).map((r) => String(r.slug)))
  const { error: delP } = await db.from('user_products').delete().eq('user_id', userId)
  if (delP) return delP.message
  const productRows = Array.from(new Set(products)).filter((s) => valid.has(s)).map((slug) => ({ user_id: userId, product_slug: slug }))
  if (productRows.length) {
    const { error } = await db.from('user_products').insert(productRows)
    if (error) return error.message
  }
  return null
}

/**
 * Make sure a seat has a people row (so tasks can be assigned to them) and
 * that profiles.person_id points at it. Reuses a people row with the same email.
 */
async function ensureSeatPerson(userId: string, name: string | null, email: string | null): Promise<string | null> {
  const db = createAdminClient()
  const { data: profile } = await db.from('profiles').select('person_id').eq('id', userId).maybeSingle()
  if (profile?.person_id) return null
  let personId: string | null = null
  const { data: byUser } = await db.from('people').select('id').eq('auth_user_id', userId).maybeSingle()
  if (byUser) personId = String(byUser.id)
  if (!personId && email) {
    const { data: byEmail } = await db.from('people').select('id, auth_user_id').ilike('email', email).maybeSingle()
    if (byEmail && !byEmail.auth_user_id) {
      const { error } = await db.from('people').update({ auth_user_id: userId, is_active: true }).eq('id', byEmail.id)
      if (error) return error.message
      personId = String(byEmail.id)
    }
  }
  if (!personId) {
    const { data, error } = await db
      .from('people')
      .insert({ full_name: name || email || 'Team member', email, auth_user_id: userId, is_active: true })
      .select('id')
      .single()
    if (error) return error.message
    personId = String(data.id)
  }
  const { error } = await db.from('profiles').update({ person_id: personId }).eq('id', userId)
  return error ? error.message : null
}

function cleanModules(input: Partial<ModuleMap>, role: SeatRole): ModuleMap {
  const out = presetModuleMap(role)
  for (const m of MODULES) {
    const v = input[m.key]
    if (v === 'off' || v === 'view') out[m.key] = v
    // Read-only areas have no Edit: clamp to View.
    if (v === 'edit') out[m.key] = m.levels.includes('edit') ? 'edit' : 'view'
  }
  return out
}

/** Save a seat's role, switches and products. */
export async function saveTeamAccess(input: {
  userId: string
  role: SeatRole
  modules: Partial<ModuleMap>
  products: string[]
}): Promise<TeamActionResult> {
  const ctx = await adminOrError()
  if (!ctx) return { ok: false, error: 'Only an owner or admin can change access.' }
  if (!isSeatRole(input.role)) return { ok: false, error: 'Pick Sales Lead or Team member.' }
  if (input.userId === ctx.admin.id) return { ok: false, error: "You can't change your own access." }

  const db = createAdminClient()
  const { data: profile } = await db.from('profiles').select('role').eq('id', input.userId).maybeSingle()
  if (!profile) return { ok: false, error: 'That person no longer exists.' }
  if (!isSeatRole(String(profile.role)) && String(profile.role) !== 'contractor') {
    return { ok: false, error: `This login is ${profile.role}. Only seat logins are managed here.` }
  }
  if (profile.role !== input.role) {
    const { error } = await db.from('profiles').update({ role: input.role }).eq('id', input.userId)
    if (error) return { ok: false, error: error.message }
  }
  const err = await writeAccess(input.userId, cleanModules(input.modules, input.role), input.products)
  if (err) return { ok: false, error: err }
  const { data: authUser } = await db.auth.admin.getUserById(input.userId)
  const { data: named } = await db.from('profiles').select('display_name').eq('id', input.userId).maybeSingle()
  const personErr = await ensureSeatPerson(input.userId, (named?.display_name as string | null) ?? null, authUser?.user?.email ?? null)
  if (personErr) return { ok: false, error: `Access saved, but their task profile did not: ${personErr}` }
  revalidatePath('/settings/team', 'layout')
  return { ok: true }
}

/** Create the login with its access, then email a one-time sign-in link. */
export async function inviteTeamMember(input: {
  name: string
  email: string
  role: SeatRole
  modules?: Partial<ModuleMap>
  products: string[]
}): Promise<TeamActionResult> {
  const ctx = await adminOrError()
  if (!ctx) return { ok: false, error: 'Only an owner or admin can invite people.' }
  const email = input.email.trim().toLowerCase()
  const name = input.name.trim()
  if (!name) return { ok: false, error: 'Enter their name.' }
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Enter a valid email address.' }
  if (!isSeatRole(input.role)) return { ok: false, error: 'Pick Sales Lead or Team member.' }
  if (input.products.length === 0) return { ok: false, error: 'Tick at least one product.' }

  const res = await inviteSalesUser({ email, displayName: name, role: input.role })
  if (!res.ok) return res
  const err = await writeAccess(res.userId, cleanModules(input.modules ?? {}, input.role), input.products)
  if (err) return { ok: false, error: `Login created, but access did not save: ${err}` }
  const personErr = await ensureSeatPerson(res.userId, name, email)
  if (personErr) return { ok: false, error: `Login created, but their task profile did not save: ${personErr}` }
  try {
    await createInviteRow({ email, role: input.role, person_id: null, invited_by: ctx.admin.id }, ctx.supabase)
  } catch {
    // The login and link already exist; the invites row is only the audit trail.
  }
  revalidatePath('/settings/team', 'layout')
  return { ok: true, link: res.link, emailed: res.emailed, userId: res.userId }
}

/** Email a fresh one-time sign-in link. Changes nothing else. */
export async function resendSignInLink(userId: string): Promise<TeamActionResult> {
  const ctx = await adminOrError()
  if (!ctx) return { ok: false, error: 'Only an owner or admin can send links.' }
  const db = createAdminClient()
  const [{ data: profile }, { data: user }] = await Promise.all([
    db.from('profiles').select('role, display_name').eq('id', userId).maybeSingle(),
    db.auth.admin.getUserById(userId),
  ])
  const email = user?.user?.email
  if (!profile || !email || !isSeatRole(String(profile.role))) return { ok: false, error: 'No seat login found for that person.' }
  const res = await inviteSalesUser({ email, displayName: (profile.display_name as string | null) ?? null, role: profile.role as SeatRole })
  if (!res.ok) return res
  return { ok: true, link: res.link, emailed: res.emailed }
}

/** Turn a seat off: role back to contractor (no access) and every switch and product cleared. */
export async function removeTeamAccess(userId: string): Promise<TeamActionResult> {
  const ctx = await adminOrError()
  if (!ctx) return { ok: false, error: 'Only an owner or admin can remove access.' }
  if (userId === ctx.admin.id) return { ok: false, error: "You can't remove your own access." }
  const db = createAdminClient()
  const { data: profile } = await db.from('profiles').select('role').eq('id', userId).maybeSingle()
  if (!profile || !isSeatRole(String(profile.role))) return { ok: false, error: 'Only seat logins can be removed here.' }
  const { error } = await db.from('profiles').update({ role: 'contractor' }).eq('id', userId)
  if (error) return { ok: false, error: error.message }
  await db.from('user_modules').delete().eq('user_id', userId)
  await db.from('user_products').delete().eq('user_id', userId)
  revalidatePath('/settings/team', 'layout')
  return { ok: true }
}
