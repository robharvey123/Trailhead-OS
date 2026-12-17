// How an iCal feed's latest events line up with the rows already stored for
// it. Rows are kept (same id) when the event is still there, updated only when
// something about it changed, and deleted only when it left the feed. Before
// this, every sync deleted and re-inserted the whole feed, so each meeting got
// a new id every 15 minutes and the day planner pushed "Calendar changed" for
// meetings that had not moved.

export interface FeedEventFields {
  title: string
  description: string | null
  start_at: string
  end_at: string
  all_day: boolean
  location: string | null
}

export interface ParsedFeedEvent extends FeedEventFields {
  uid: string
}

export interface StoredFeedRow extends FeedEventFields {
  id: string
  external_uid: string | null
  colour: string | null
  user_id: string | null
}

export interface FeedSyncPlan {
  inserts: ParsedFeedEvent[]
  updates: { id: string; event: ParsedFeedEvent }[]
  deletes: string[]
  unchanged: number
}

const ms = (iso: string) => new Date(iso).getTime()

function sameFields(row: StoredFeedRow, e: ParsedFeedEvent, colour: string, userId: string | undefined): boolean {
  return (
    row.title === e.title &&
    (row.description ?? null) === (e.description ?? null) &&
    (row.location ?? null) === (e.location ?? null) &&
    Boolean(row.all_day) === Boolean(e.all_day) &&
    ms(row.start_at) === ms(e.start_at) &&
    ms(row.end_at) === ms(e.end_at) &&
    (row.colour ?? null) === colour &&
    (!userId || row.user_id === userId)
  )
}

export function planFeedSync(
  stored: StoredFeedRow[],
  parsed: ParsedFeedEvent[],
  colour: string,
  userId?: string
): FeedSyncPlan {
  const plan: FeedSyncPlan = { inserts: [], updates: [], deletes: [], unchanged: 0 }
  const free = new Map<string, StoredFeedRow[]>() // by uid, rows not yet matched
  for (const row of stored) {
    const uid = row.external_uid ?? ''
    if (!uid) {
      plan.deletes.push(row.id)
      continue
    }
    const list = free.get(uid) ?? []
    list.push(row)
    free.set(uid, list)
  }

  const take = (uid: string, pick: (r: StoredFeedRow) => boolean): StoredFeedRow | null => {
    const list = free.get(uid)
    if (!list?.length) return null
    const i = list.findIndex(pick)
    if (i < 0) return null
    return list.splice(i, 1)[0]
  }

  // Exact time first, so a recurring series' occurrences (one uid) each keep their own row.
  const rest: ParsedFeedEvent[] = []
  for (const e of parsed) {
    const row = take(e.uid, (r) => ms(r.start_at) === ms(e.start_at))
    if (!row) {
      rest.push(e)
      continue
    }
    if (sameFields(row, e, colour, userId)) plan.unchanged++
    else plan.updates.push({ id: row.id, event: e })
  }
  // Then any row left with the same uid: the meeting moved.
  for (const e of rest) {
    const row = take(e.uid, () => true)
    if (row) plan.updates.push({ id: row.id, event: e })
    else plan.inserts.push(e)
  }
  for (const list of free.values()) for (const row of list) plan.deletes.push(row.id)
  return plan
}
