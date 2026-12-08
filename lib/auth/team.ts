import { createAdminClient } from '@/lib/supabase/admin'
import type { UserRole } from '@/lib/types'
import { isSeatRole, toModuleMap, type ModuleMap, type TeamProduct } from '@/lib/auth/access'

export type TeamMemberRow = {
  id: string
  name: string
  email: string | null
  role: UserRole
  isSeat: boolean
  modules: ModuleMap
  productSlugs: string[]
  /** Signed in at least once since the invite. */
  hasSignedIn: boolean
  lastSignInAt: string | null
  invitedAt: string | null
  googleConnected: boolean
}

/**
 * Everyone who can sign in, for Settings > Team. Service role: auth emails
 * are only readable through the Admin API. Call only after requireAdmin().
 * Contractor logins with no access are left out (they are the turned-off
 * seats and old test logins), unless they still have products.
 */
export async function listTeam(products: TeamProduct[]): Promise<TeamMemberRow[]> {
  const db = createAdminClient()
  const [{ data: profiles }, users, { data: modules }, { data: userProducts }, { data: tokens }] = await Promise.all([
    db.from('profiles').select('id, role, display_name, created_at'),
    db.auth.admin.listUsers({ page: 1, perPage: 200 }),
    db.from('user_modules').select('user_id, module, level'),
    db.from('user_products').select('user_id, product_slug'),
    db.from('google_tokens').select('email'),
  ])
  const byId = new Map((users.data?.users ?? []).map((u) => [u.id, u]))
  const googleEmails = new Set((tokens ?? []).map((t) => String(t.email ?? '').toLowerCase()).filter(Boolean))
  const known = new Set(products.map((p) => p.slug))

  const rows: TeamMemberRow[] = []
  for (const p of profiles ?? []) {
    const id = String(p.id)
    const role = p.role as UserRole
    const u = byId.get(id)
    const email = u?.email ?? null
    const productSlugs = (userProducts ?? []).filter((r) => r.user_id === id).map((r) => String(r.product_slug)).filter((s) => known.has(s))
    if (role === 'contractor' && productSlugs.length === 0) continue
    rows.push({
      id,
      name: (p.display_name as string | null) || email || 'Unnamed',
      email,
      role,
      isSeat: isSeatRole(role),
      modules: toModuleMap((modules ?? []).filter((r) => r.user_id === id) as { module: string; level: string }[]),
      productSlugs,
      hasSignedIn: Boolean(u?.last_sign_in_at),
      lastSignInAt: u?.last_sign_in_at ?? null,
      invitedAt: u?.invited_at ?? u?.created_at ?? null,
      googleConnected: email ? googleEmails.has(email.toLowerCase()) : false,
    })
  }
  const order: Record<string, number> = { owner: 0, admin: 1, sales: 2, team: 3, employee: 4, contractor: 5 }
  return rows.sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || a.name.localeCompare(b.name))
}

export async function getTeamMember(id: string, products: TeamProduct[]): Promise<TeamMemberRow | null> {
  const all = await listTeam(products)
  return all.find((r) => r.id === id) ?? null
}

/** Contacts per product (by tag prefix), for the Products card. */
export async function productContactCounts(products: TeamProduct[]): Promise<Record<string, number>> {
  const db = createAdminClient()
  const { data } = await db.from('contacts').select('tags').is('merged_into', null)
  const counts: Record<string, number> = Object.fromEntries(products.map((p) => [p.slug, 0]))
  for (const row of data ?? []) {
    const tags = ((row.tags as string[] | null) ?? []).map((t) => t.trim().toLowerCase())
    for (const p of products) {
      const prefix = p.tag_prefix.toLowerCase()
      if (tags.some((t) => t.startsWith(prefix))) counts[p.slug] += 1
    }
  }
  return counts
}
