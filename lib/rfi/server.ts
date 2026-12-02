import { decryptToken, encryptToken, tokenEncryptionReady } from '@/lib/crypto/tokens'
import { supabaseService } from '@/lib/supabase/service'
import { appOrigin } from '@/lib/site'
import { computeProgress, keyFromLabel, type LogicAnswer } from '@/lib/rfi/logic'
import {
  defaultExpiry,
  generateRfiToken,
  hashRfiToken,
} from '@/lib/rfi/token'
import type { CreateRequestInput, UpdateRequestInput } from '@/lib/rfi/schemas'
import type {
  BuilderItem,
  RfiEvent,
  RfiEventType,
  RfiFile,
  RfiLibraryItem,
  RfiLinkState,
  RfiPreset,
  RfiPresetItem,
  RfiProgress,
  RfiRequest,
  RfiRequestItem,
  RfiRequestRow,
  RfiRequestStatus,
  RfiResponse,
  RfiReviewStatus,
  RfiSection,
} from '@/lib/rfi/types'

/**
 * RFI data layer for the OS and the Cowork API. Uses the service role, so every
 * caller authorises first: OS routes check the session can read the request
 * through RLS (owner/admin only), Cowork is bearer-key authed.
 *
 * Server-only. The guard below throws if this is ever bundled for the browser.
 */
if (typeof window !== 'undefined') {
  throw new Error('lib/rfi/server.ts is server-only')
}

export class RfiError extends Error {
  status: number
  details?: Record<string, unknown>
  constructor(message: string, status = 400, details?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.details = details
  }
}

export { DEFAULT_FROM, defaultIntro } from '@/lib/rfi/defaults'
import { DEFAULT_FROM, defaultIntro } from '@/lib/rfi/defaults'

export function rfiPublicUrl(token: string): string {
  return `${appOrigin()}/rfi/${token}`
}

const REQUEST_COLUMNS =
  'id, account_id, client_name, engagement_id, project_id, title, intro_message, from_name, from_email, from_phone, recipient_name, recipient_email, recipient_phone, approver_name, approver_email, preset_key, status, due_date, strict_required, token_hash, token_ciphertext, token_expires_at, revoked_at, first_opened_at, last_activity_at, submitted_at, reviewed_at, closed_at, archived_at, reminders_enabled, reminder_after_days, reminders_sent, last_reminder_at, created_at, updated_at'

const ITEM_COLUMNS =
  'id, request_id, library_item_id, section_key, section_title, key, label, help_text, example_text, type, options, show_if, is_sensitive, enabled, required, sort_order, is_custom, review_status, review_note, private_note'

function fail(error: { message?: string } | null, fallback: string): never {
  throw new RfiError(error?.message || fallback, 500)
}

/** Strip the token hash before anything leaves the server. */
export function publicRequestShape(row: RfiRequestRow): RfiRequest {
  const { token_hash: _hash, token_ciphertext: _cipher, ...rest } = row
  void _hash
  void _cipher
  return rest
}

/**
 * The live public link rebuilt from the encrypted token, for Copy link and
 * reminders. Null when there is no live link or no encryption key.
 */
export function currentLinkUrl(row: Pick<RfiRequestRow, 'token_hash' | 'token_ciphertext' | 'revoked_at' | 'token_expires_at'>): string | null {
  if (linkState(row) !== 'active' || !row.token_ciphertext) return null
  try {
    const token = decryptToken(row.token_ciphertext)
    return hashRfiToken(token) === row.token_hash ? rfiPublicUrl(token) : null
  } catch {
    return null
  }
}

export function linkState(row: Pick<RfiRequestRow, 'token_hash' | 'revoked_at' | 'token_expires_at'>, now = new Date()): RfiLinkState {
  if (!row.token_hash) return 'none'
  if (row.revoked_at) return 'revoked'
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() <= now.getTime()) return 'expired'
  return 'active'
}

export async function logRfiEvent(requestId: string, type: RfiEventType, meta: Record<string, unknown> = {}): Promise<void> {
  const { error } = await supabaseService.from('rfi_events').insert({ request_id: requestId, type, meta })
  if (error) console.error('[rfi] event insert failed', type, error.message)
}

/* ------------------------------------------------------------------ */
/* Library                                                             */
/* ------------------------------------------------------------------ */

export interface RfiLibrary {
  sections: RfiSection[]
  items: RfiLibraryItem[]
  presets: RfiPreset[]
  presetItems: RfiPresetItem[]
}

export async function loadLibrary(options: { includeInactive?: boolean } = {}): Promise<RfiLibrary> {
  let itemsQuery = supabaseService.from('rfi_library_items').select('*').order('sort_order')
  if (!options.includeInactive) itemsQuery = itemsQuery.eq('active', true)
  const [sections, items, presets, presetItems] = await Promise.all([
    supabaseService.from('rfi_sections').select('id, key, title, description, sort_order').order('sort_order'),
    itemsQuery,
    supabaseService.from('rfi_presets').select('id, key, name, description, is_default, sort_order').order('sort_order'),
    supabaseService.from('rfi_preset_items').select('preset_id, library_item_id, enabled, required'),
  ])
  if (sections.error) fail(sections.error, 'Failed to load RFI sections')
  if (items.error) fail(items.error, 'Failed to load RFI library')
  if (presets.error) fail(presets.error, 'Failed to load RFI presets')
  if (presetItems.error) fail(presetItems.error, 'Failed to load RFI presets')
  return {
    sections: (sections.data ?? []) as RfiSection[],
    items: (items.data ?? []) as RfiLibraryItem[],
    presets: (presets.data ?? []) as RfiPreset[],
    presetItems: (presetItems.data ?? []) as RfiPresetItem[],
  }
}

export function findPreset(library: RfiLibrary, presetKey?: string | null): RfiPreset {
  const preset =
    (presetKey ? library.presets.find((p) => p.key === presetKey) : null) ??
    (presetKey ? null : library.presets.find((p) => p.is_default) ?? library.presets[0])
  if (!preset) throw new RfiError(presetKey ? `Unknown preset: ${presetKey}` : 'No RFI presets exist yet.', 400)
  return preset
}

/**
 * Every active library item, in section order, switched on or off by the
 * preset. Items the preset does not mention are off.
 */
export function builderItemsFromPreset(library: RfiLibrary, presetKey?: string | null): BuilderItem[] {
  const preset = findPreset(library, presetKey)
  const flags = new Map(
    library.presetItems.filter((pi) => pi.preset_id === preset.id).map((pi) => [pi.library_item_id, pi])
  )
  const sectionById = new Map(library.sections.map((s) => [s.id, s]))
  const sorted = [...library.items].sort((a, b) => {
    const sa = sectionById.get(a.section_id)?.sort_order ?? 0
    const sb = sectionById.get(b.section_id)?.sort_order ?? 0
    return sa - sb || a.sort_order - b.sort_order
  })
  return sorted.map((item, index) => {
    const section = sectionById.get(item.section_id)
    const flag = flags.get(item.id)
    return {
      id: null,
      library_item_id: item.id,
      section_key: section?.key ?? 'other',
      section_title: section?.title ?? 'Other',
      key: item.key,
      label: item.label,
      help_text: item.help_text,
      example_text: item.example_text,
      type: item.type,
      options: item.options,
      show_if: item.show_if,
      is_sensitive: item.is_sensitive || item.type === 'access',
      enabled: flag?.enabled ?? false,
      required: Boolean(flag?.enabled && flag?.required),
      sort_order: (index + 1) * 10,
      is_custom: false,
    }
  })
}

/** Apply Cowork-style overrides and custom items to a builder list. */
export function applyOverrides(
  items: BuilderItem[],
  overrides: NonNullable<CreateRequestInput['overrides']> = [],
  customItems: NonNullable<CreateRequestInput['custom_items']> = []
): BuilderItem[] {
  const byKey = new Map(items.map((item) => [item.key, item]))
  const unknown: string[] = []
  for (const o of overrides) {
    const item = byKey.get(o.key)
    if (!item) {
      unknown.push(o.key)
      continue
    }
    if (o.enabled !== undefined) item.enabled = o.enabled
    if (o.required !== undefined) item.required = o.required
    if (o.label !== undefined) item.label = o.label
    if (o.help_text !== undefined) item.help_text = o.help_text
    if (!item.enabled) item.required = false
  }
  if (unknown.length > 0) throw new RfiError(`Unknown item key(s): ${unknown.join(', ')}`, 400)

  const taken = new Set(items.map((item) => item.key))
  for (const c of customItems) {
    const sectionItems = items.filter((item) => item.section_key === c.section_key)
    const section = sectionItems[0]
    if (!section) throw new RfiError(`Unknown section: ${c.section_key}`, 400)
    const key = c.key && !taken.has(c.key) ? c.key : keyFromLabel(c.label, taken)
    taken.add(key)
    const lastSort = Math.max(0, ...sectionItems.map((item) => item.sort_order))
    const item: BuilderItem = {
      id: null,
      library_item_id: null,
      section_key: c.section_key,
      section_title: section.section_title,
      key,
      label: c.label,
      help_text: c.help_text ?? null,
      example_text: c.example_text ?? null,
      type: c.type,
      options: c.options ?? null,
      show_if: c.show_if ?? null,
      is_sensitive: c.type === 'access',
      enabled: true,
      required: c.required ?? false,
      sort_order: lastSort + 1,
      is_custom: true,
    }
    const at = items.indexOf(sectionItems[sectionItems.length - 1]) + 1
    items.splice(at, 0, item)
  }
  return items.map((item, index) => ({ ...item, sort_order: (index + 1) * 10 }))
}

/* ------------------------------------------------------------------ */
/* Requests                                                            */
/* ------------------------------------------------------------------ */

export async function getRequestRow(id: string): Promise<RfiRequestRow> {
  const { data, error } = await supabaseService.from('rfi_requests').select(REQUEST_COLUMNS).eq('id', id).maybeSingle()
  if (error) fail(error, 'Failed to load the request')
  if (!data) throw new RfiError('Information request not found', 404)
  return data as unknown as RfiRequestRow
}

async function assertAccount(accountId: string): Promise<{ id: string; name: string }> {
  const { data, error } = await supabaseService.from('accounts').select('id, name').eq('id', accountId).maybeSingle()
  if (error) fail(error, 'Failed to load the account')
  if (!data) throw new RfiError('Account not found', 404)
  return data as { id: string; name: string }
}

function itemRow(requestId: string, item: BuilderItem) {
  return {
    request_id: requestId,
    library_item_id: item.library_item_id,
    section_key: item.section_key,
    section_title: item.section_title,
    key: item.key,
    label: item.label.trim(),
    help_text: item.help_text?.trim() || null,
    example_text: item.example_text?.trim() || null,
    type: item.type,
    options: item.options,
    show_if: item.show_if,
    is_sensitive: item.is_sensitive || item.type === 'access',
    enabled: item.enabled,
    required: item.enabled && item.required,
    sort_order: item.sort_order,
    is_custom: item.is_custom,
  }
}

function assertUniqueKeys(items: readonly BuilderItem[]) {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.key)) throw new RfiError(`Two items share the key "${item.key}".`, 400)
    seen.add(item.key)
  }
}

export async function createRequest(input: CreateRequestInput): Promise<{ request: RfiRequest; items: number }> {
  const account = input.account_id ? await assertAccount(input.account_id) : null
  const clientName = input.client_name?.trim() || null
  const library = await loadLibrary()
  const preset = findPreset(library, input.preset_key)

  let items: BuilderItem[]
  if (input.items && input.items.length > 0) {
    items = input.items.map((item) => ({ ...item, id: null }))
  } else {
    items = builderItemsFromPreset(library, preset.key)
  }
  items = applyOverrides(items, input.overrides, input.custom_items)
  assertUniqueKeys(items)

  let engagementId = input.engagement_id ?? null
  if (input.project_id && !engagementId) {
    const { data } = await supabaseService.from('projects').select('engagement_id').eq('id', input.project_id).maybeSingle()
    engagementId = (data?.engagement_id as string | null | undefined) ?? null
  }

  const approverName = input.approver_name?.trim() || input.recipient_name?.trim() || null
  const approverEmail = input.approver_email || input.recipient_email || null

  const { data, error } = await supabaseService
    .from('rfi_requests')
    .insert({
      account_id: account?.id ?? null,
      client_name: account ? null : clientName,
      engagement_id: engagementId,
      project_id: input.project_id ?? null,
      title: input.title?.trim() || `Website information request: ${account?.name ?? clientName ?? input.recipient_name?.trim() ?? 'new client'}`,
      intro_message: input.intro_message ?? defaultIntro(input.recipient_name),
      from_name: input.from_name ?? DEFAULT_FROM.name,
      from_email: input.from_email ?? DEFAULT_FROM.email,
      from_phone: input.from_phone ?? DEFAULT_FROM.phone,
      recipient_name: input.recipient_name?.trim() || null,
      recipient_email: input.recipient_email ?? null,
      recipient_phone: input.recipient_phone ?? null,
      approver_name: approverName,
      approver_email: approverEmail,
      preset_key: preset.key,
      status: 'draft',
      due_date: input.due_date ?? null,
      strict_required: input.strict_required ?? false,
      reminders_enabled: input.reminders_enabled ?? false,
      reminder_after_days: input.reminder_after_days ?? 3,
    })
    .select(REQUEST_COLUMNS)
    .single()
  if (error || !data) fail(error, 'Failed to create the request')
  const request = data as unknown as RfiRequestRow

  const { error: itemsError } = await supabaseService.from('rfi_request_items').insert(items.map((item) => itemRow(request.id, item)))
  if (itemsError) {
    await supabaseService.from('rfi_requests').delete().eq('id', request.id)
    fail(itemsError, 'Failed to save the checklist')
  }

  await logRfiEvent(request.id, 'created', { preset_key: preset.key, items: items.length, enabled: items.filter((i) => i.enabled).length })
  return { request: publicRequestShape(request), items: items.length }
}

export async function updateRequest(id: string, patch: UpdateRequestInput): Promise<RfiRequest> {
  await getRequestRow(id)
  if (patch.account_id) await assertAccount(patch.account_id)
  const update: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) update[k] = v
  if (Object.keys(update).length === 0) return publicRequestShape(await getRequestRow(id))
  const { data, error } = await supabaseService.from('rfi_requests').update(update).eq('id', id).select(REQUEST_COLUMNS).single()
  if (error || !data) fail(error, 'Failed to update the request')
  return publicRequestShape(data as unknown as RfiRequestRow)
}

async function answeredItemIds(requestId: string): Promise<Set<string>> {
  const { data: items } = await supabaseService.from('rfi_request_items').select('id').eq('request_id', requestId)
  const ids = (items ?? []).map((row) => row.id as string)
  if (ids.length === 0) return new Set()
  const [responses, files] = await Promise.all([
    supabaseService.from('rfi_responses').select('request_item_id, state').in('request_item_id', ids),
    supabaseService.from('rfi_files').select('request_item_id').in('request_item_id', ids),
  ])
  const out = new Set<string>()
  for (const r of responses.data ?? []) if (r.state !== 'empty') out.add(r.request_item_id as string)
  for (const f of files.data ?? []) out.add(f.request_item_id as string)
  return out
}

/**
 * Builder save: the full item list for a request. Existing rows (by id) are
 * updated, new rows inserted, and rows missing from the list are deleted, except
 * rows the client has answered: those are switched off instead, so the answer
 * is kept and still shows in the tracker as disabled.
 */
export async function replaceItems(requestId: string, items: BuilderItem[]): Promise<{ items: RfiRequestItem[]; kept_disabled: string[] }> {
  await getRequestRow(requestId)
  assertUniqueKeys(items)

  const { data: existingRows, error } = await supabaseService.from('rfi_request_items').select('id, key').eq('request_id', requestId)
  if (error) fail(error, 'Failed to load the checklist')
  const existing = new Map((existingRows ?? []).map((row) => [row.id as string, row.key as string]))
  const answered = await answeredItemIds(requestId)

  const incomingIds = new Set(items.filter((item) => item.id && existing.has(item.id)).map((item) => item.id as string))
  const removed = [...existing.keys()].filter((id) => !incomingIds.has(id))
  const keptDisabled: string[] = []
  const toDelete: string[] = []
  for (const id of removed) {
    if (answered.has(id)) keptDisabled.push(id)
    else toDelete.push(id)
  }

  // Free the keys of rows being deleted first, so a new item can reuse a key.
  if (toDelete.length > 0) {
    const { error: delError } = await supabaseService.from('rfi_request_items').delete().in('id', toDelete)
    if (delError) fail(delError, 'Failed to remove items')
  }
  if (keptDisabled.length > 0) {
    const { error: offError } = await supabaseService.from('rfi_request_items').update({ enabled: false, required: false }).in('id', keptDisabled)
    if (offError) fail(offError, 'Failed to switch items off')
  }

  // Updates: run per row (keys may swap, so park changed keys first).
  const updates = items.filter((item) => item.id && existing.has(item.id))
  const keyChanges = updates.filter((item) => existing.get(item.id as string) !== item.key)
  for (const item of keyChanges) {
    await supabaseService.from('rfi_request_items').update({ key: `zz_tmp_${(item.id as string).replace(/-/g, '')}` }).eq('id', item.id as string)
  }
  const keptKeys = new Set(
    keptDisabled.map((id) => existing.get(id)).filter((k): k is string => Boolean(k))
  )
  for (const item of updates) {
    if (keptKeys.has(item.key)) throw new RfiError(`The key "${item.key}" belongs to an answered item.`, 409)
    const row = itemRow(requestId, item)
    const { error: upError } = await supabaseService
      .from('rfi_request_items')
      .update({ ...row, request_id: undefined })
      .eq('id', item.id as string)
    if (upError) fail(upError, 'Failed to save an item')
  }

  const inserts = items.filter((item) => !item.id || !existing.has(item.id))
  for (const item of inserts) {
    if (keptKeys.has(item.key)) throw new RfiError(`The key "${item.key}" belongs to an answered item.`, 409)
  }
  if (inserts.length > 0) {
    const { error: insError } = await supabaseService.from('rfi_request_items').insert(inserts.map((item) => itemRow(requestId, item)))
    if (insError) fail(insError, 'Failed to add items')
  }

  const { data: fresh, error: freshError } = await supabaseService
    .from('rfi_request_items')
    .select(ITEM_COLUMNS)
    .eq('request_id', requestId)
    .order('sort_order')
  if (freshError) fail(freshError, 'Failed to reload the checklist')
  return { items: (fresh ?? []) as unknown as RfiRequestItem[], kept_disabled: keptDisabled }
}

/** Partial item edits by key, for Cowork: toggle enabled/required, edit labels and help text. */
export async function patchItemsByKey(
  requestId: string,
  changes: Array<{ key: string; enabled?: boolean; required?: boolean; label?: string; help_text?: string | null }>
): Promise<RfiRequestItem[]> {
  await getRequestRow(requestId)
  const { data: rows, error } = await supabaseService.from('rfi_request_items').select('id, key, enabled').eq('request_id', requestId)
  if (error) fail(error, 'Failed to load the checklist')
  const byKey = new Map((rows ?? []).map((row) => [row.key as string, row as { id: string; enabled: boolean }]))
  const unknown = changes.filter((c) => !byKey.has(c.key)).map((c) => c.key)
  if (unknown.length > 0) throw new RfiError(`Unknown item key(s): ${unknown.join(', ')}`, 400)
  for (const c of changes) {
    const row = byKey.get(c.key)!
    const patch: Record<string, unknown> = {}
    if (c.enabled !== undefined) patch.enabled = c.enabled
    if (c.required !== undefined) patch.required = c.required
    if (c.label !== undefined) patch.label = c.label
    if (c.help_text !== undefined) patch.help_text = c.help_text
    const enabled = c.enabled ?? row.enabled
    if (!enabled) patch.required = false
    if (Object.keys(patch).length === 0) continue
    const { error: upError } = await supabaseService.from('rfi_request_items').update(patch).eq('id', row.id)
    if (upError) fail(upError, `Failed to update ${c.key}`)
  }
  const { data } = await supabaseService.from('rfi_request_items').select(ITEM_COLUMNS).eq('request_id', requestId).order('sort_order')
  return (data ?? []) as unknown as RfiRequestItem[]
}

export async function reviewItem(
  requestId: string,
  itemId: string,
  patch: { review_status?: RfiReviewStatus; review_note?: string | null; private_note?: string | null }
): Promise<RfiRequestItem> {
  const update: Record<string, unknown> = {}
  if (patch.review_status !== undefined) update.review_status = patch.review_status
  if (patch.review_note !== undefined) update.review_note = patch.review_note?.trim() || null
  if (patch.private_note !== undefined) update.private_note = patch.private_note?.trim() || null
  const { data, error } = await supabaseService
    .from('rfi_request_items')
    .update(update)
    .eq('id', itemId)
    .eq('request_id', requestId)
    .select(ITEM_COLUMNS)
    .maybeSingle()
  if (error) fail(error, 'Failed to save the review')
  if (!data) throw new RfiError('Item not found', 404)
  return data as unknown as RfiRequestItem
}

/* ------------------------------------------------------------------ */
/* Link                                                                */
/* ------------------------------------------------------------------ */

export interface IssuedLink {
  url: string
  token: string
  expires_at: string
}

/**
 * Create (or regenerate) the public link. Returns the raw token once; only its
 * hash is stored. A draft request moves to sent. A closed request cannot get a
 * link: reopen it first.
 */
export async function issueLink(requestId: string, options: { days?: number } = {}): Promise<IssuedLink> {
  const row = await getRequestRow(requestId)
  if (row.status === 'closed') throw new RfiError('This request is closed. Reopen it before creating a link.', 409)
  const regenerated = Boolean(row.token_hash)
  const token = generateRfiToken()
  const expiresAt = defaultExpiry(new Date(), options.days)
  const patch: Record<string, unknown> = {
    token_hash: hashRfiToken(token),
    token_ciphertext: tokenEncryptionReady() ? encryptToken(token) : null,
    token_expires_at: expiresAt,
    revoked_at: null,
  }
  if (row.status === 'draft') patch.status = 'sent'
  const { error } = await supabaseService.from('rfi_requests').update(patch).eq('id', requestId)
  if (error) fail(error, 'Failed to create the link')
  await logRfiEvent(requestId, regenerated ? 'link_regenerated' : 'sent', { expires_at: expiresAt })
  return { url: rfiPublicUrl(token), token, expires_at: expiresAt }
}

export async function revokeLink(requestId: string): Promise<{ revoked: boolean }> {
  const row = await getRequestRow(requestId)
  if (!row.token_hash || row.revoked_at) return { revoked: false }
  const { error } = await supabaseService.from('rfi_requests').update({ revoked_at: new Date().toISOString() }).eq('id', requestId)
  if (error) fail(error, 'Failed to revoke the link')
  await logRfiEvent(requestId, 'link_revoked')
  return { revoked: true }
}

export async function extendLink(requestId: string, days = 30): Promise<{ expires_at: string }> {
  const row = await getRequestRow(requestId)
  if (!row.token_hash) throw new RfiError('There is no link to extend yet. Create one first.', 409)
  const base = row.token_expires_at && new Date(row.token_expires_at).getTime() > Date.now() ? new Date(row.token_expires_at) : new Date()
  const expiresAt = defaultExpiry(base, days)
  const { error } = await supabaseService.from('rfi_requests').update({ token_expires_at: expiresAt }).eq('id', requestId)
  if (error) fail(error, 'Failed to extend the link')
  return { expires_at: expiresAt }
}

/* ------------------------------------------------------------------ */
/* Status actions                                                      */
/* ------------------------------------------------------------------ */

export type StatusAction = 'reopen' | 'mark_reviewed' | 'close' | 'archive' | 'unarchive'

export async function applyStatusAction(requestId: string, action: StatusAction): Promise<RfiRequest> {
  const row = await getRequestRow(requestId)
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = {}
  let event: RfiEventType | null = null
  switch (action) {
    case 'reopen':
      patch.status = row.token_hash ? 'in_progress' : 'draft'
      patch.closed_at = null
      event = 'reopened'
      break
    case 'mark_reviewed':
      patch.status = 'reviewed'
      patch.reviewed_at = now
      event = 'reviewed'
      break
    case 'close':
      patch.status = 'closed'
      patch.closed_at = now
      break
    case 'archive':
      patch.archived_at = now
      break
    case 'unarchive':
      patch.archived_at = null
      break
  }
  const { data, error } = await supabaseService.from('rfi_requests').update(patch).eq('id', requestId).select(REQUEST_COLUMNS).single()
  if (error || !data) fail(error, 'Failed to update the request')
  if (event) await logRfiEvent(requestId, event, { by: 'admin' })
  return publicRequestShape(data as unknown as RfiRequestRow)
}

export async function duplicateRequest(requestId: string): Promise<RfiRequest> {
  const row = await getRequestRow(requestId)
  const { data: items, error } = await supabaseService.from('rfi_request_items').select(ITEM_COLUMNS).eq('request_id', requestId).order('sort_order')
  if (error) fail(error, 'Failed to load the checklist')
  const { data, error: insError } = await supabaseService
    .from('rfi_requests')
    .insert({
      account_id: row.account_id,
      engagement_id: row.engagement_id,
      project_id: row.project_id,
      title: `${row.title} (copy)`,
      intro_message: row.intro_message,
      from_name: row.from_name,
      from_email: row.from_email,
      from_phone: row.from_phone,
      recipient_name: row.recipient_name,
      recipient_email: row.recipient_email,
      recipient_phone: row.recipient_phone,
      client_name: row.client_name,
      approver_name: row.approver_name,
      approver_email: row.approver_email,
      preset_key: row.preset_key,
      status: 'draft',
      due_date: row.due_date,
      strict_required: row.strict_required,
      reminders_enabled: row.reminders_enabled,
      reminder_after_days: row.reminder_after_days,
    })
    .select(REQUEST_COLUMNS)
    .single()
  if (insError || !data) fail(insError, 'Failed to duplicate the request')
  const copy = data as unknown as RfiRequestRow
  const rows = ((items ?? []) as unknown as RfiRequestItem[]).map((item) =>
    itemRow(copy.id, { ...item, id: null })
  )
  if (rows.length > 0) {
    const { error: itemsError } = await supabaseService.from('rfi_request_items').insert(rows)
    if (itemsError) fail(itemsError, 'Failed to copy the checklist')
  }
  await logRfiEvent(copy.id, 'created', { duplicated_from: requestId })
  return publicRequestShape(copy)
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export interface RfiDetail {
  request: RfiRequest
  link_state: RfiLinkState
  /** The live link, when it can be rebuilt. OS only, never public. */
  link_url: string | null
  account: { id: string; name: string } | null
  engagement: { id: string; name: string } | null
  project: { id: string; name: string } | null
  items: RfiRequestItem[]
  responses: RfiResponse[]
  files: RfiFile[]
  events: RfiEvent[]
  progress: RfiProgress
}

export function progressFor(items: readonly RfiRequestItem[], responses: readonly RfiResponse[], files: readonly RfiFile[] = []): RfiProgress {
  const byItem = new Map(responses.map((r) => [r.request_item_id, r]))
  const fileCount = new Map<string, number>()
  for (const f of files) fileCount.set(f.request_item_id, (fileCount.get(f.request_item_id) ?? 0) + 1)
  const answers = new Map<string, LogicAnswer>()
  for (const item of items) {
    const r = byItem.get(item.id)
    if (r) answers.set(item.key, { value: r.value, state: r.state })
    else if ((fileCount.get(item.id) ?? 0) > 0) answers.set(item.key, { value: null, state: 'answered' })
  }
  return computeProgress(items, answers)
}

export async function getRequestDetail(id: string): Promise<RfiDetail> {
  const row = await getRequestRow(id)
  const { data: itemRows, error } = await supabaseService.from('rfi_request_items').select(ITEM_COLUMNS).eq('request_id', id).order('sort_order')
  if (error) fail(error, 'Failed to load the checklist')
  const items = (itemRows ?? []) as unknown as RfiRequestItem[]
  const ids = items.map((item) => item.id)
  const [responses, files, events, account, engagement, project] = await Promise.all([
    ids.length ? supabaseService.from('rfi_responses').select('id, request_item_id, value, state, help_note, updated_at').in('request_item_id', ids) : Promise.resolve({ data: [], error: null }),
    ids.length ? supabaseService.from('rfi_files').select('*').in('request_item_id', ids).order('uploaded_at') : Promise.resolve({ data: [], error: null }),
    supabaseService.from('rfi_events').select('*').eq('request_id', id).order('created_at', { ascending: false }).limit(300),
    row.account_id ? supabaseService.from('accounts').select('id, name').eq('id', row.account_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    row.engagement_id ? supabaseService.from('engagements').select('id, name').eq('id', row.engagement_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    row.project_id ? supabaseService.from('projects').select('id, name').eq('id', row.project_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  const responseRows = (responses.data ?? []) as RfiResponse[]
  const fileRows = (files.data ?? []) as RfiFile[]
  return {
    request: publicRequestShape(row),
    link_state: linkState(row),
    link_url: currentLinkUrl(row),
    account: (account.data as { id: string; name: string } | null) ?? null,
    engagement: (engagement.data as { id: string; name: string } | null) ?? null,
    project: (project.data as { id: string; name: string } | null) ?? null,
    items,
    responses: responseRows,
    files: fileRows,
    events: (events.data ?? []) as RfiEvent[],
    progress: progressFor(items, responseRows, fileRows),
  }
}

export interface RfiListRow {
  id: string
  title: string
  status: RfiRequestStatus
  account: { id: string; name: string } | null
  /** First-contact name when no account is linked. */
  client_name: string | null
  engagement: { id: string; name: string } | null
  project: { id: string; name: string } | null
  link_state: RfiLinkState
  link_url: string | null
  last_activity_at: string | null
  created_at: string
  due_date: string | null
  archived: boolean
  progress: { required_done: number; required_total: number; answered: number; visible: number; need_help: number }
}

export interface ListFilters {
  status?: RfiRequestStatus
  account_id?: string
  engagement_id?: string
  project_id?: string
  include_archived?: boolean
  limit?: number
}

export async function listRequests(filters: ListFilters = {}): Promise<RfiListRow[]> {
  let query = supabaseService
    .from('rfi_requests')
    .select(`${REQUEST_COLUMNS}, accounts(id, name), engagements(id, name), projects(id, name)`)
    .order('updated_at', { ascending: false })
    .limit(filters.limit ?? 200)
  if (filters.status) query = query.eq('status', filters.status)
  if (filters.account_id) query = query.eq('account_id', filters.account_id)
  if (filters.engagement_id) query = query.eq('engagement_id', filters.engagement_id)
  if (filters.project_id) query = query.eq('project_id', filters.project_id)
  if (!filters.include_archived) query = query.is('archived_at', null)
  const { data, error } = await query
  if (error) fail(error, 'Failed to load information requests')
  const rows = (data ?? []) as unknown as Array<RfiRequestRow & Record<string, unknown>>
  if (rows.length === 0) return []

  const { data: itemRows } = await supabaseService
    .from('rfi_request_items')
    .select('id, request_id, key, type, enabled, required, show_if')
    .in('request_id', rows.map((r) => r.id))
  const items = (itemRows ?? []) as unknown as RfiRequestItem[]
  const itemIds = items.map((i) => i.id)
  const responses: RfiResponse[] = []
  const files: RfiFile[] = []
  for (let i = 0; i < itemIds.length; i += 400) {
    const chunk = itemIds.slice(i, i + 400)
    const [r, f] = await Promise.all([
      supabaseService.from('rfi_responses').select('id, request_item_id, value, state, help_note, updated_at').in('request_item_id', chunk),
      supabaseService.from('rfi_files').select('id, request_item_id').in('request_item_id', chunk),
    ])
    responses.push(...((r.data ?? []) as RfiResponse[]))
    files.push(...((f.data ?? []) as RfiFile[]))
  }

  const one = <T,>(v: unknown): T | null => (Array.isArray(v) ? ((v[0] as T) ?? null) : ((v as T) ?? null))
  return rows.map((row) => {
    const own = items.filter((item) => item.request_id === row.id)
    const ownIds = new Set(own.map((item) => item.id))
    const p = progressFor(
      own,
      responses.filter((r) => ownIds.has(r.request_item_id)),
      files.filter((f) => ownIds.has(f.request_item_id))
    )
    return {
      id: row.id,
      title: row.title,
      client_name: row.client_name ?? null,
      status: row.status,
      account: one<{ id: string; name: string }>(row.accounts),
      engagement: one<{ id: string; name: string }>(row.engagements),
      project: one<{ id: string; name: string }>(row.projects),
      link_state: linkState(row),
      link_url: currentLinkUrl(row),
      last_activity_at: row.last_activity_at,
      created_at: row.created_at,
      due_date: row.due_date,
      archived: Boolean(row.archived_at),
      progress: {
        required_done: p.requiredDone,
        required_total: p.requiredVisible,
        answered: p.answered,
        visible: p.visible,
        need_help: p.needHelp,
      },
    }
  })
}

/* ------------------------------------------------------------------ */
/* Files (admin)                                                       */
/* ------------------------------------------------------------------ */

export const RFI_BUCKET = 'rfi-uploads'

/** Short-lived signed download URLs, served as attachments. */
export async function signedDownloadUrls(files: readonly RfiFile[], expiresIn = 300): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  await Promise.all(
    files.map(async (file) => {
      const { data } = await supabaseService.storage
        .from(RFI_BUCKET)
        .createSignedUrl(file.storage_path, expiresIn, { download: file.original_name })
      if (data?.signedUrl) out.set(file.id, data.signedUrl)
    })
  )
  return out
}

/* ------------------------------------------------------------------ */
/* Save as template                                                    */
/* ------------------------------------------------------------------ */

/**
 * Save a builder state as a new preset. Library items keep their library row;
 * custom items are added to the library (in their section) so the preset can
 * point at them.
 */
export async function saveAsPreset(name: string, items: readonly BuilderItem[], description?: string | null): Promise<RfiPreset> {
  const library = await loadLibrary({ includeInactive: true })
  const sectionByKey = new Map(library.sections.map((s) => [s.key, s]))
  const takenKeys = new Set(library.items.map((i) => i.key))
  const presetKeyBase = keyFromLabel(name, new Set(library.presets.map((p) => p.key)))

  const links: Array<{ library_item_id: string; enabled: boolean; required: boolean }> = []
  for (const item of items) {
    let libraryId = item.library_item_id
    if (!libraryId) {
      const section = sectionByKey.get(item.section_key)
      if (!section) continue
      const key = takenKeys.has(item.key) ? keyFromLabel(item.label, takenKeys) : item.key
      takenKeys.add(key)
      const { data, error } = await supabaseService
        .from('rfi_library_items')
        .insert({
          key,
          section_id: section.id,
          label: item.label,
          help_text: item.help_text,
          example_text: item.example_text,
          type: item.type,
          options: item.options,
          show_if: item.show_if,
          is_sensitive: item.is_sensitive || item.type === 'access',
          sort_order: item.sort_order,
          active: true,
        })
        .select('id')
        .single()
      if (error || !data) fail(error, 'Failed to add a custom item to the library')
      libraryId = (data as { id: string }).id
    }
    links.push({ library_item_id: libraryId, enabled: item.enabled, required: item.enabled && item.required })
  }

  const { data: preset, error } = await supabaseService
    .from('rfi_presets')
    .insert({
      key: presetKeyBase,
      name: name.trim(),
      description: description?.trim() || null,
      is_default: false,
      sort_order: (Math.max(0, ...library.presets.map((p) => p.sort_order)) || 0) + 10,
    })
    .select('id, key, name, description, is_default, sort_order')
    .single()
  if (error || !preset) fail(error, 'Failed to save the template')
  const p = preset as RfiPreset
  const unique = new Map(links.map((l) => [l.library_item_id, l]))
  if (unique.size > 0) {
    const { error: linkError } = await supabaseService
      .from('rfi_preset_items')
      .insert([...unique.values()].map((l) => ({ preset_id: p.id, ...l })))
    if (linkError) fail(linkError, 'Failed to save the template items')
  }
  return p
}

/** A request's own items as builder state, flagging the ones the client has answered. */
export function builderItemsFromDetail(detail: Pick<RfiDetail, 'items' | 'responses' | 'files'>): BuilderItem[] {
  const answered = new Set([
    ...detail.responses.filter((r) => r.state !== 'empty').map((r) => r.request_item_id),
    ...detail.files.map((f) => f.request_item_id),
  ])
  return detail.items.map((item) => ({
    id: item.id,
    library_item_id: item.library_item_id,
    section_key: item.section_key,
    section_title: item.section_title,
    key: item.key,
    label: item.label,
    help_text: item.help_text,
    example_text: item.example_text,
    type: item.type,
    options: item.options,
    show_if: item.show_if,
    is_sensitive: item.is_sensitive,
    enabled: item.enabled,
    required: item.required,
    sort_order: item.sort_order,
    is_custom: item.is_custom,
    has_answer: answered.has(item.id),
  }))
}
