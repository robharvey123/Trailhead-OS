import { AsyncLocalStorage } from 'node:async_hooks'
import type { GoogleTokens } from '@/lib/types'

/**
 * Which Google connection (mailbox + calendar) a piece of work uses.
 *
 * Every person connects their own Google account (google_tokens.user_id). Code
 * that does not say otherwise (crons, MCP tools, invoice and outreach sends)
 * uses the owner's connection, never "the newest row", so a seat connecting
 * their account can't redirect Rob's mail or calendar.
 *
 * Routes acting for the signed-in person wrap their work in runWithMailbox():
 * getAuthenticatedClient() then picks that token without every Gmail helper
 * needing a token argument.
 */
const store = new AsyncLocalStorage<{ tokenId: string }>()

export function runWithMailbox<T>(tokenId: string, fn: () => Promise<T>): Promise<T> {
  return store.run({ tokenId }, fn)
}

export function currentMailboxTokenId(): string | null {
  return store.getStore()?.tokenId ?? null
}

async function service() {
  const { createClient } = await import('@/lib/supabase/service')
  return createClient()
}

/** A person's Google connection (their earliest, if they connected more than one). */
export async function getTokenForUser(userId: string): Promise<GoogleTokens | null> {
  const db = await service()
  const { data } = await db
    .from('google_tokens')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as GoogleTokens | null) ?? null
}

/** The owner's connection: the default for anything not acting for a signed-in person. */
export async function getOwnerToken(): Promise<GoogleTokens | null> {
  const db = await service()
  const { data: owners } = await db.from('profiles').select('id').eq('role', 'owner').order('created_at', { ascending: true })
  const ids = (owners ?? []).map((o) => String(o.id))
  if (ids.length) {
    const { data } = await db
      .from('google_tokens')
      .select('*')
      .in('user_id', ids)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (data) return data as GoogleTokens
  }
  // Rows from before user_id existed.
  const { data: legacy } = await db
    .from('google_tokens')
    .select('*')
    .is('user_id', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (legacy as GoogleTokens | null) ?? null
}

/**
 * The connection a signed-in person's request should use. Seats only ever get
 * their own (null when they haven't connected). Owner/admin get their own,
 * falling back to the owner's shared one.
 */
export async function getMailboxTokenFor(userId: string, isSeat: boolean): Promise<GoogleTokens | null> {
  const own = await getTokenForUser(userId)
  if (own || isSeat) return own
  return getOwnerToken()
}
