import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Tell the team about a new or repeat enquiry, or a lead handed to someone.
 *
 * Who hears about it: owners and admins, anyone with a seat on that product
 * (Fran on Engineer OS, say), and whoever the lead is assigned to. Each gets
 * a bell notice (if they are a workspace member) and a push, gated by their
 * "New enquiries" push setting. Best effort: never throws.
 */

export type LeadNotice = {
  product: string | null
  title: string
  body: string
  /** Path inside the OS for owners/admins, e.g. /crm/leads?product=mvp-golf */
  osPath: string
  /** Same thing on the seat app, e.g. /sales/leads?product=mvp-golf */
  seatPath: string
  tag: string
  /** Only notify these users (e.g. a hand-off goes to the new owner alone). */
  onlyUserIds?: string[]
  /** Never notify this user (the person who did the hand-off). */
  excludeUserId?: string | null
  extraUserIds?: Array<string | null | undefined>
}

type Recipient = { id: string; seat: boolean }

export async function leadRecipients(db: SupabaseClient, product: string | null, extra: Array<string | null | undefined> = []): Promise<Recipient[]> {
  const [{ data: admins }, seatsRes] = await Promise.all([
    db.from('profiles').select('id, role').in('role', ['owner', 'admin']),
    product ? db.from('user_products').select('user_id').eq('product_slug', product) : Promise.resolve({ data: [] as Array<{ user_id: string }> }),
  ])
  const out = new Map<string, Recipient>()
  for (const a of admins ?? []) out.set(a.id as string, { id: a.id as string, seat: false })
  const seatIds = [...(seatsRes.data ?? []).map((r) => r.user_id as string), ...extra.filter((x): x is string => !!x)].filter((id) => !out.has(id))
  if (seatIds.length) {
    const { data: seats } = await db.from('profiles').select('id, role').in('id', [...new Set(seatIds)])
    for (const s of seats ?? []) {
      const role = s.role as string
      out.set(s.id as string, { id: s.id as string, seat: role === 'sales' || role === 'team' })
    }
  }
  return [...out.values()]
}

export async function notifyLeadEvent(db: SupabaseClient, n: LeadNotice): Promise<void> {
  try {
    let people = await leadRecipients(db, n.product, n.extraUserIds ?? [])
    if (n.onlyUserIds) {
      const only = new Set(n.onlyUserIds)
      const missing = n.onlyUserIds.filter((id) => !people.some((p) => p.id === id))
      if (missing.length) people = people.concat(await leadRecipients(db, null, missing))
      people = people.filter((p) => only.has(p.id))
    }
    if (n.excludeUserId) people = people.filter((p) => p.id !== n.excludeUserId)
    if (people.length === 0) return

    const { data: members } = await db.from('workspace_members').select('workspace_id, user_id').in('user_id', people.map((p) => p.id))
    const wsByUser = new Map<string, string>()
    for (const m of members ?? []) if (!wsByUser.has(m.user_id as string)) wsByUser.set(m.user_id as string, m.workspace_id as string)

    const bellRows = people
      .filter((p) => wsByUser.has(p.id))
      .map((p) => ({ workspace_id: wsByUser.get(p.id), user_id: p.id, type: 'system', title: n.title, body: n.body, link: p.seat ? n.seatPath : n.osPath }))
    const bell = bellRows.length ? db.from('notifications').insert(bellRows).then(({ error }) => error && console.error('[leads] bell failed', error.message)) : null

    // Loaded here so importing this module in tests does not build the service client.
    const { pushToUser } = await import('@/lib/push/server')
    const pushes = people.map((p) =>
      pushToUser(p.id, { title: n.title, body: n.body.slice(0, 180), url: p.seat ? n.seatPath : n.osPath, tag: n.tag, category: 'push_leads' })
    )
    const results = await Promise.allSettled([bell, ...pushes])
    for (const r of results) if (r.status === 'rejected') console.error('[leads] notify failed', r.reason)
  } catch (err) {
    console.error('[leads] notify failed', err)
  }
}
