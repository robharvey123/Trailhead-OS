import type { InboundMessage } from '../types'
import { groupSubject, phoneForLid } from './client'
import { fromWaha, lidsToResolve } from './normalise'

/** Resolves @lid privacy ids to phone numbers (cached per run), then normalises. */
export async function wahaToInbound(
  event: string,
  payload: unknown,
  opts: { session: string; selfId: string | null; lidCache: Map<string, string>; chatName?: string | null; chatId?: string | null; lookupGroupName?: boolean }
): Promise<InboundMessage | null> {
  const lids = lidsToResolve(event, payload)
  if (opts.chatId?.endsWith('@lid')) lids.push(opts.chatId)
  for (const lid of lids) {
    if (opts.lidCache.has(lid)) continue
    const pn = await phoneForLid(lid)
    if (pn) opts.lidCache.set(lid, pn)
  }
  const msg = fromWaha(event, payload, opts.session, { selfId: opts.selfId, lidPhones: opts.lidCache, chatName: opts.chatName, chatId: opts.chatId ?? null })
  if (msg && msg.isGroup && !msg.chatName && opts.lookupGroupName) msg.chatName = await groupSubject(msg.chatId)
  return msg
}
