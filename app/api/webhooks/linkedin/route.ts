import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  accountForToken,
  BridgeError,
  bridgeConfig,
  handleMessages,
  handleSync,
  markAlive,
  readMe,
} from '@/lib/messaging/linkedin/bridge'
import type { LiConversation, LiMessage } from '@/lib/messaging/linkedin/normalise'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import { matchContactsToConnections, saveExtensionConnections } from '@/lib/crm/linkedin-connections'
import { parseConnectionsPage } from '@/lib/crm/linkedin-match'

export const runtime = 'nodejs'
export const maxDuration = 60

type Body = {
  type?: string
  me?: unknown
  conversations?: LiConversation[]
  conversation?: LiConversation
  messages?: LiMessage[]
  handles?: Record<string, string | null>
  full?: boolean
  state?: string
  detail?: string
  version?: string
  /** type connections: one raw page of LinkedIn's My Network list. */
  page?: unknown
  start?: number
  /** The last page of the whole list. */
  done?: boolean
  /** A daily look at the newest page, after the whole list was read. */
  refresh?: boolean
}

const MAX_BODY = 4 * 1024 * 1024

/**
 * The LinkedIn bridge (Chrome extension in Rob's Chrome) posts here. Auth is
 * the bridge token from Settings > Integrations > LinkedIn, sent as a bearer
 * token; only its sha256 is stored. See lib/messaging/linkedin/bridge.ts.
 */
export async function POST(request: NextRequest) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? null
  const service = createServiceClient() as unknown as SupabaseClient
  const account = await accountForToken(service, token)
  if (!account) return NextResponse.json({ error: 'Unknown bridge token. Make a new one in Settings > Integrations > LinkedIn.' }, { status: 401 })
  if (account.status === 'disconnected') return NextResponse.json({ error: 'This LinkedIn connection was disconnected in Settings.' }, { status: 410 })

  const raw = await request.text()
  if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  let body: Body
  try {
    body = JSON.parse(raw) as Body
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }

  try {
    if (body.type === 'status') {
      const loggedOut = body.state === 'logged_out'
      await service
        .from('messaging_accounts')
        .update({
          status: loggedOut ? 'reconnect' : 'error',
          status_detail: (loggedOut ? 'Signed out of LinkedIn in Chrome. Sign back in and the bridge carries on.' : String(body.detail ?? 'The extension hit an error.')).slice(0, 300),
        })
        .eq('id', account.id)
      return NextResponse.json({ ok: true })
    }

    const me = readMe(body.me)
    const extra: Record<string, unknown> = { extension_version: body.version ?? null }

    if (body.type === 'hello' || body.type === 'sync') {
      if (body.type === 'sync') {
        extra.last_sync_at = new Date().toISOString()
        // A full listing answers the Sync button in Settings.
        if (body.full) extra.resync_requested_at = null
      }
      const live = await markAlive(service, account, me, extra)
      const result = body.type === 'sync'
        ? await handleSync(service, live, me, Array.isArray(body.conversations) ? body.conversations : [], body.handles ?? {})
        : await handleSync(service, live, me, [], {})
      return NextResponse.json({ ok: true, config: bridgeConfig(live), fetch: result.fetch, conversations: result.conversations, matched: result.matched })
    }

    if (body.type === 'messages') {
      if (!body.conversation || !Array.isArray(body.messages)) return NextResponse.json({ error: 'conversation and messages are required' }, { status: 400 })
      const live = await markAlive(service, account, me)
      const result = await handleMessages(service, live, me, body.conversation, body.messages, body.handles ?? {})
      return NextResponse.json({ ok: true, ...result })
    }

    if (body.type === 'connections') {
      const people = parseConnectionsPage(body.page, me.memberId)
      const now = new Date().toISOString()
      const extra: Record<string, unknown> = { extension_version: body.version ?? null, connections_seen_at: now }
      // The first page of a fresh read answers the "Read connections again" button.
      if (body.start === 0 && !body.refresh) extra.connections_requested_at = null
      if (body.done) extra.connections_synced_at = now
      const live = await markAlive(service, account, me, extra)
      const saved = await saveExtensionConnections(service, people)
      // Match once the whole list is in (or on the daily refresh), so a name
      // is only called unique when every connection has been seen.
      const matched = body.done || body.refresh ? await matchContactsToConnections(service) : null
      return NextResponse.json({ ok: true, saved, matched, config: bridgeConfig(live) })
    }

    return NextResponse.json({ error: `Unknown type ${String(body.type)}` }, { status: 400 })
  } catch (err) {
    const status = err instanceof BridgeError ? err.status : 500
    const message = err instanceof Error ? err.message : 'LinkedIn ingest failed'
    if (status >= 500) console.error('LinkedIn bridge ingest failed:', message)
    return NextResponse.json({ error: message }, { status })
  }
}
