import type { createClient } from '@/lib/supabase/server'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

/**
 * "Last touched" for the CRM list pages: the newest interaction of any kind
 * with a contact or account. Same sources as the record page's activity feed
 * (lib/crm/activity.ts buildFeed), so the list matches the "Last contact" line
 * on the record header:
 *   - touchpoints (logged calls, emails, messages, meetings, notes)
 *   - meetings (Trailhead Notes, Granola, Google Meet, in-OS calls)
 *   - Gemini meeting notes
 *   - email (synced Gmail, either direction)
 *   - WhatsApp and LinkedIn conversations
 * An account's value is the newest touch on the account itself or on any of
 * its contacts. Record edits and anything dated in the future (a booked
 * meeting, a touchpoint logged ahead) do not count.
 */

export type LastTouchedMap = Record<string, string>

// PostgREST caps a response at 1000 rows; page through, newest first, and
// stop at a sane ceiling. Older rows past the ceiling only matter for records
// whose newest touch is very old, which then still sort near the bottom.
const PAGE = 1000
const MAX_PAGES = 20

type Row = Record<string, unknown>

async function pageAll(
  build: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message?: string } | null }>,
): Promise<Row[]> {
  const out: Row[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message || 'Failed to load activity')
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE) break
  }
  return out
}

/** Swallows a failed source so one missing table or column never blanks the list. */
async function safe(p: Promise<Row[]>): Promise<Row[]> {
  try {
    return await p
  } catch {
    return []
  }
}

// Allows for clock skew between the database and this server.
const FUTURE_SLACK_MS = 5 * 60 * 1000

function bump(map: LastTouchedMap, id: unknown, at: unknown) {
  if (typeof id !== 'string' || !id || typeof at !== 'string' || !at) return
  const t = new Date(at).getTime()
  // A booked meeting or a touchpoint dated ahead hasn't happened yet: not a touch.
  if (Number.isNaN(t) || t > Date.now() + FUTURE_SLACK_MS) return
  const iso = new Date(t).toISOString()
  const cur = map[id]
  if (!cur || iso > cur) map[id] = iso
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v ? v : null
}

export async function getLastTouched(
  supabase: SupabaseClient,
  opts: { rollUpContacts?: boolean } = {},
): Promise<{ contacts: LastTouchedMap; accounts: LastTouchedMap }> {
  const contacts: LastTouchedMap = {}
  const accounts: LastTouchedMap = {}

  const emailRows = async (): Promise<Row[]> => {
    try {
      return await pageAll((a, b) =>
        supabase.from('email_logs').select('contact_id, account_id, message_at, created_at')
          .or('contact_id.not.is.null,account_id.not.is.null')
          .order('message_at', { ascending: false, nullsFirst: false }).range(a, b),
      )
    } catch {
      // message_at arrives with 20261207150000_gmail_sync_state.sql.
      return safe(pageAll((a, b) =>
        supabase.from('email_logs').select('contact_id, account_id, created_at')
          .or('contact_id.not.is.null,account_id.not.is.null')
          .order('created_at', { ascending: false }).range(a, b),
      ))
    }
  }

  const [touchpoints, emails, meetings, meetingContacts, meetingAccounts, notes, noteContacts, convos, participants, contactRows] =
    await Promise.all([
      safe(pageAll((a, b) =>
        supabase.from('touchpoints').select('contact_id, account_id, occurred_at')
          .order('occurred_at', { ascending: false }).range(a, b),
      )),
      emailRows(),
      safe(pageAll((a, b) =>
        supabase.from('meetings').select('id, meeting_date, created_at')
          .order('created_at', { ascending: false }).range(a, b),
      )),
      safe(pageAll((a, b) => supabase.from('meeting_contacts').select('meeting_id, contact_id').order('meeting_id').order('contact_id').range(a, b))),
      safe(pageAll((a, b) => supabase.from('meeting_accounts').select('meeting_id, account_id').order('meeting_id').order('account_id').range(a, b))),
      safe(pageAll((a, b) =>
        supabase.from('meeting_notes').select('id, account_id, occurred_at')
          .order('occurred_at', { ascending: false }).range(a, b),
      )),
      safe(pageAll((a, b) => supabase.from('meeting_notes_contacts').select('meeting_note_id, contact_id').order('meeting_note_id').order('contact_id').range(a, b))),
      safe(pageAll((a, b) =>
        supabase.from('whatsapp_conversations').select('id, account_id, last_message_at, updated_at')
          .order('last_message_at', { ascending: false, nullsFirst: false }).range(a, b),
      )),
      safe(pageAll((a, b) =>
        supabase.from('whatsapp_participants').select('conversation_id, contact_id')
          .not('contact_id', 'is', null).order('conversation_id').order('contact_id').range(a, b),
      )),
      opts.rollUpContacts
        ? safe(pageAll((a, b) =>
            supabase.from('contacts').select('id, account_id').not('account_id', 'is', null)
              .order('id').range(a, b),
          ))
        : Promise.resolve([] as Row[]),
    ])

  for (const t of touchpoints) {
    bump(contacts, t.contact_id, t.occurred_at)
    bump(accounts, t.account_id, t.occurred_at)
  }
  for (const e of emails) {
    const at = str(e.message_at) ?? str(e.created_at)
    bump(contacts, e.contact_id, at)
    bump(accounts, e.account_id, at)
  }

  const meetingAt = new Map<string, string>()
  for (const m of meetings) {
    const at = str(m.meeting_date) ?? str(m.created_at)
    if (typeof m.id === 'string' && at) meetingAt.set(m.id, at)
  }
  for (const l of meetingContacts) bump(contacts, l.contact_id, meetingAt.get(String(l.meeting_id)))
  for (const l of meetingAccounts) bump(accounts, l.account_id, meetingAt.get(String(l.meeting_id)))

  const noteAt = new Map<string, string>()
  for (const n of notes) {
    const at = str(n.occurred_at)
    if (typeof n.id === 'string' && at) noteAt.set(n.id, at)
    bump(accounts, n.account_id, at)
  }
  for (const l of noteContacts) bump(contacts, l.contact_id, noteAt.get(String(l.meeting_note_id)))

  const convoAt = new Map<string, string>()
  for (const c of convos) {
    const at = str(c.last_message_at)
    if (!at) continue // a conversation with no messages is not a touch
    if (typeof c.id === 'string') convoAt.set(c.id, at)
    bump(accounts, c.account_id, at)
  }
  for (const p of participants) bump(contacts, p.contact_id, convoAt.get(String(p.conversation_id)))

  // Roll each contact's latest touch up to its account.
  for (const c of contactRows) {
    const at = typeof c.id === 'string' ? contacts[c.id] : undefined
    if (at) bump(accounts, c.account_id, at)
  }

  return { contacts, accounts }
}

/** Newest first; records never touched go last, newest-created first among them. */
export function compareLastTouched(
  a: { id: string; created_at?: string | null },
  b: { id: string; created_at?: string | null },
  touched: LastTouchedMap,
): number {
  const ta = touched[a.id]
  const tb = touched[b.id]
  if (ta && tb) return ta < tb ? 1 : ta > tb ? -1 : 0
  if (ta) return -1
  if (tb) return 1
  const ca = a.created_at ?? ''
  const cb = b.created_at ?? ''
  return ca < cb ? 1 : ca > cb ? -1 : 0
}
