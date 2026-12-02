import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import {
  PASSWORD_REJECTED_MESSAGE,
  RFI_MAX_BYTES_PER_REQUEST,
  RFI_MAX_FILE_BYTES,
  RFI_MAX_FILES_PER_ITEM,
  computeProgress,
  isAllowedFileName,
  looksLikePassword,
  sanitiseFileName,
  valueHasContent,
  type LogicAnswer,
} from '@/lib/rfi/logic'
import { parseValue } from '@/lib/rfi/schemas'
import { hashRfiToken, isRfiToken, linkIsLive } from '@/lib/rfi/token'
import {
  createRfiTask,
  emailRob,
  logRfiTouchpoint,
  notifyInApp,
  osRfiPath,
} from '@/lib/rfi/automation'
import { RFI_BUCKET, RfiError, logRfiEvent } from '@/lib/rfi/server'
import type {
  RfiItemOptions,
  RfiItemType,
  RfiRequestItem,
  RfiRequestRow,
  RfiResponseState,
  RfiReviewStatus,
  RfiShowIf,
  RfiValue,
} from '@/lib/rfi/types'

/**
 * Server-only logic behind the public client page /rfi/{token}.
 *
 * Every call starts with `loadLiveRequest(token)`, which hashes the token and
 * applies every gate (match, not revoked, not expired, not closed). Failures
 * all look the same: null. Only then does anything touch the RFI tables, with
 * the service role. The projection below is the only shape that reaches the
 * browser: no private notes, no token hash, no disabled items.
 */
if (typeof window !== 'undefined') {
  throw new Error('lib/rfi/public.ts is server-only')
}

const REQUEST_COLUMNS =
  'id, account_id, client_name, engagement_id, project_id, title, intro_message, from_name, from_email, from_phone, recipient_name, recipient_email, status, due_date, strict_required, token_hash, token_expires_at, revoked_at, first_opened_at, last_activity_at, submitted_at'

type LiveRequest = Pick<
  RfiRequestRow,
  | 'id' | 'account_id' | 'client_name' | 'engagement_id' | 'project_id' | 'title' | 'intro_message' | 'from_name' | 'from_email' | 'from_phone'
  | 'recipient_name' | 'recipient_email' | 'status' | 'due_date' | 'strict_required' | 'token_hash' | 'token_expires_at'
  | 'revoked_at' | 'first_opened_at' | 'last_activity_at' | 'submitted_at'
>

/** The sender details for the friendly "link no longer active" page. Never says why. */
export interface InactiveContact {
  name: string
  phone: string
  email: string
}

export async function loadLiveRequest(token: string | null | undefined): Promise<LiveRequest | null> {
  if (!isRfiToken(token)) return null
  const { data, error } = await supabaseService
    .from('rfi_requests')
    .select(REQUEST_COLUMNS)
    .eq('token_hash', hashRfiToken(token))
    .maybeSingle()
  if (error) {
    console.error('[rfi] token lookup failed', error.message)
    return null
  }
  const row = data as unknown as LiveRequest | null
  return row && linkIsLive(row, token) ? row : null
}

/** Contact details to show on the inactive page: the request's sender when the token once matched, else Rob. */
export async function inactiveContact(token: string | null | undefined): Promise<InactiveContact> {
  const fallback = { name: 'Rob', phone: '+44 7525 423700', email: 'rob@trailheadholdings.uk' }
  if (!isRfiToken(token)) return fallback
  const { data } = await supabaseService
    .from('rfi_requests')
    .select('from_name, from_phone, from_email')
    .eq('token_hash', hashRfiToken(token))
    .maybeSingle()
  if (!data) return fallback
  return {
    name: String(data.from_name || 'Rob').split(' ')[0],
    phone: String(data.from_phone || fallback.phone),
    email: String(data.from_email || fallback.email),
  }
}

/* ------------------------------------------------------------------ */
/* Projection                                                          */
/* ------------------------------------------------------------------ */

export interface PublicRfiFile {
  id: string
  name: string
  size: number
  mime: string | null
  /** Short-lived signed URL for image thumbnails only. */
  thumb_url: string | null
}

export interface PublicRfiItem {
  id: string
  key: string
  section_key: string
  label: string
  help_text: string | null
  example_text: string | null
  type: RfiItemType
  options: RfiItemOptions | null
  show_if: RfiShowIf | null
  is_sensitive: boolean
  required: boolean
  /** Shown to the client only when the item needs rework. */
  rework_note: string | null
  review_status: RfiReviewStatus
  value: RfiValue
  state: RfiResponseState
  help_note: string | null
  files: PublicRfiFile[]
}

export interface PublicRfiSection {
  key: string
  title: string
}

export interface PublicRfi {
  title: string
  intro_message: string | null
  from: { name: string; first_name: string; phone: string; email: string }
  recipient_first_name: string | null
  due_date: string | null
  status: 'open' | 'submitted'
  strict_required: boolean
  sections: PublicRfiSection[]
  items: PublicRfiItem[]
  returning: boolean
}

const IMAGE_MIME = /^image\/(jpeg|png|webp|gif)$/i

export async function buildPublicRfi(request: LiveRequest): Promise<PublicRfi> {
  const { data: itemRows, error } = await supabaseService
    .from('rfi_request_items')
    .select('id, key, section_key, section_title, label, help_text, example_text, type, options, show_if, is_sensitive, required, enabled, sort_order, review_status, review_note')
    .eq('request_id', request.id)
    .eq('enabled', true)
    .order('sort_order')
  if (error) throw new RfiError('Failed to load the questions', 500)
  const items = (itemRows ?? []) as unknown as Array<RfiRequestItem>
  const ids = items.map((i) => i.id)
  const [responses, files] = ids.length
    ? await Promise.all([
        supabaseService.from('rfi_responses').select('request_item_id, value, state, help_note').in('request_item_id', ids),
        supabaseService.from('rfi_files').select('id, request_item_id, storage_path, original_name, mime_type, size_bytes').in('request_item_id', ids).order('uploaded_at'),
      ])
    : [{ data: [] }, { data: [] }]

  const fileRows = (files.data ?? []) as Array<{ id: string; request_item_id: string; storage_path: string; original_name: string; mime_type: string | null; size_bytes: number }>
  const imagePaths = fileRows.filter((f) => f.mime_type && IMAGE_MIME.test(f.mime_type)).map((f) => f.storage_path)
  const thumbs = new Map<string, string>()
  if (imagePaths.length > 0) {
    const { data: signed } = await supabaseService.storage.from(RFI_BUCKET).createSignedUrls(imagePaths, 60 * 30)
    for (const s of signed ?? []) if (s.path && s.signedUrl) thumbs.set(s.path, s.signedUrl)
  }

  const responseByItem = new Map(
    ((responses.data ?? []) as Array<{ request_item_id: string; value: RfiValue; state: RfiResponseState; help_note: string | null }>).map((r) => [r.request_item_id, r])
  )
  const sections: PublicRfiSection[] = []
  for (const item of items) {
    if (!sections.some((s) => s.key === item.section_key)) sections.push({ key: item.section_key, title: item.section_title })
  }

  const first = (name: string | null) => name?.trim().split(/\s+/)[0] || null
  return {
    title: request.title,
    intro_message: request.intro_message,
    from: { name: request.from_name, first_name: first(request.from_name) ?? 'Rob', phone: request.from_phone, email: request.from_email },
    recipient_first_name: first(request.recipient_name),
    due_date: request.due_date,
    status: request.status === 'submitted' || request.status === 'reviewed' ? 'submitted' : 'open',
    strict_required: request.strict_required,
    sections,
    returning: Boolean(request.last_activity_at),
    items: items.map((item) => {
      const r = responseByItem.get(item.id)
      return {
        id: item.id,
        key: item.key,
        section_key: item.section_key,
        label: item.label,
        help_text: item.help_text,
        example_text: item.example_text,
        type: item.type,
        options: item.options,
        show_if: item.show_if,
        is_sensitive: item.is_sensitive,
        required: item.required,
        review_status: item.review_status,
        rework_note: item.review_status === 'needs_rework' ? item.review_note : null,
        value: r?.value ?? null,
        state: r?.state ?? 'empty',
        help_note: r?.help_note ?? null,
        files: fileRows
          .filter((f) => f.request_item_id === item.id)
          .map((f) => ({ id: f.id, name: f.original_name, size: Number(f.size_bytes), mime: f.mime_type, thumb_url: thumbs.get(f.storage_path) ?? null })),
      }
    }),
  }
}

/* ------------------------------------------------------------------ */
/* Activity                                                            */
/* ------------------------------------------------------------------ */

/** First open: stamp it, log it, tell Rob. Later opens do nothing. */
export async function recordOpen(request: LiveRequest): Promise<void> {
  if (request.first_opened_at) return
  const now = new Date().toISOString()
  const { data } = await supabaseService
    .from('rfi_requests')
    .update({ first_opened_at: now })
    .eq('id', request.id)
    .is('first_opened_at', null)
    .select('id')
  if (!data || data.length === 0) return
  await logRfiEvent(request.id, 'opened')
  const accountName = await accountNameFor(request)
  await notifyInApp({
    title: `Information request opened: ${accountName}`,
    body: `${request.recipient_name ?? 'The client'} opened "${request.title}".`,
    link: osRfiPath(request.id),
  })
}

/** Who the request is for: the account, else the first-contact name, else the recipient. */
async function accountNameFor(request: Pick<LiveRequest, 'account_id' | 'client_name' | 'recipient_name'>): Promise<string> {
  if (request.account_id) {
    const { data } = await supabaseService.from('accounts').select('name').eq('id', request.account_id).maybeSingle()
    if (data?.name) return data.name as string
  }
  return request.client_name?.trim() || request.recipient_name?.trim() || 'new client'
}

/**
 * Any client change: stamp last activity, and move the status on. A change
 * after submit re-flags the request as in progress and tells Rob.
 */
async function touchActivity(request: LiveRequest): Promise<void> {
  const patch: Record<string, unknown> = { last_activity_at: new Date().toISOString() }
  const wasSubmitted = request.status === 'submitted' || request.status === 'reviewed'
  if (request.status === 'sent' || wasSubmitted) patch.status = 'in_progress'
  await supabaseService.from('rfi_requests').update(patch).eq('id', request.id)
  if (wasSubmitted) {
    request.status = 'in_progress'
    const accountName = await accountNameFor(request)
    await notifyInApp({
      title: `Information request updated after submit: ${accountName}`,
      body: `${request.recipient_name ?? 'The client'} changed an answer on "${request.title}".`,
      link: osRfiPath(request.id),
    })
  } else if (request.status === 'sent') {
    request.status = 'in_progress'
  }
}

async function loadOwnItem(request: LiveRequest, itemId: string) {
  const { data, error } = await supabaseService
    .from('rfi_request_items')
    .select('id, key, label, type, enabled')
    .eq('id', itemId)
    .eq('request_id', request.id)
    .maybeSingle()
  if (error) throw new RfiError('Something went wrong. Please try again.', 500)
  if (!data || !data.enabled) throw new RfiError('This question is no longer on the list.', 404)
  return data as { id: string; key: string; label: string; type: RfiItemType; enabled: boolean }
}

/* ------------------------------------------------------------------ */
/* Save an answer                                                      */
/* ------------------------------------------------------------------ */

export interface SaveAnswerInput {
  item_id: string
  state: RfiResponseState
  value?: unknown
  help_note?: string | null
}

const EVENT_THROTTLE_MS = 15 * 60 * 1000

export async function saveAnswer(request: LiveRequest, input: SaveAnswerInput, ipHash: string): Promise<{ state: RfiResponseState; saved_at: string }> {
  const item = await loadOwnItem(request, input.item_id)

  let value: RfiValue = null
  try {
    value = parseValue(item.type, input.value)
  } catch {
    throw new RfiError('That answer did not save. Please check it and try again.', 422)
  }
  if (item.type === 'access' && looksLikePassword(value)) {
    throw new RfiError(PASSWORD_REJECTED_MESSAGE, 422, { code: 'password' })
  }

  const { data: existing } = await supabaseService
    .from('rfi_responses')
    .select('id, state, updated_at')
    .eq('request_item_id', item.id)
    .maybeSingle()
  const { count: fileCount } = await supabaseService
    .from('rfi_files')
    .select('id', { count: 'exact', head: true })
    .eq('request_item_id', item.id)

  // The server decides the state: "answered" with nothing in it is just empty.
  let state = input.state
  if (state === 'answered' && !valueHasContent(item.type, value, fileCount ?? 0)) state = 'empty'
  if (state === 'empty' && valueHasContent(item.type, value, fileCount ?? 0)) state = 'answered'

  const helpNote = state === 'need_help' ? (input.help_note?.trim() || null) : null
  const now = new Date().toISOString()
  const { error } = await supabaseService
    .from('rfi_responses')
    .upsert(
      { request_item_id: item.id, value, state, help_note: helpNote, updated_by_ip_hash: ipHash },
      { onConflict: 'request_item_id' }
    )
  if (error) throw new RfiError('That answer did not save. Please try again.', 500)

  await touchActivity(request)

  const prevState = (existing?.state as RfiResponseState | undefined) ?? 'empty'
  const lastSaved = existing?.updated_at ? new Date(existing.updated_at as string).getTime() : 0
  if (!existing || Date.now() - lastSaved > EVENT_THROTTLE_MS || prevState !== state) {
    await logRfiEvent(request.id, 'answer_saved', { item: item.key, state })
  }

  if (state === 'need_help' && prevState !== 'need_help') {
    const accountName = await accountNameFor(request)
    await Promise.all([
      notifyInApp({
        title: `Help needed: ${item.label}`,
        body: `${accountName}${helpNote ? `: ${helpNote}` : ''}`,
        link: osRfiPath(request.id),
      }),
      createRfiTask(
        request,
        `RFI help needed: ${item.label} (${accountName})`,
        [`The client pressed "I need help" on "${item.label}".`, helpNote ? `They said: ${helpNote}` : '', `Open the request: ${osRfiPath(request.id)}`]
          .filter(Boolean)
          .join('\n\n'),
        'high'
      ),
    ])
  }
  return { state, saved_at: now }
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

async function requestBytesUsed(requestId: string): Promise<number> {
  const { data: items } = await supabaseService.from('rfi_request_items').select('id').eq('request_id', requestId)
  const ids = (items ?? []).map((i) => i.id as string)
  if (ids.length === 0) return 0
  const { data } = await supabaseService.from('rfi_files').select('size_bytes').in('request_item_id', ids)
  return (data ?? []).reduce((sum, f) => sum + Number(f.size_bytes ?? 0), 0)
}

export async function createUpload(
  request: LiveRequest,
  input: { item_id: string; file_name: string; mime_type?: string; size_bytes: number }
): Promise<{ upload_url: string; path: string }> {
  const item = await loadOwnItem(request, input.item_id)
  if (item.type !== 'file' && item.type !== 'files') throw new RfiError('This question does not take files.', 400)
  if (!isAllowedFileName(input.file_name)) {
    throw new RfiError('We cannot accept that type of file. Photos, PDFs, Word, Excel, logos and zip files are fine.', 415)
  }
  if (input.size_bytes > RFI_MAX_FILE_BYTES) throw new RfiError('That file is bigger than 25 MB. Please send a smaller copy.', 413)

  const { count } = await supabaseService.from('rfi_files').select('id', { count: 'exact', head: true }).eq('request_item_id', item.id)
  const limit = item.type === 'file' ? 1 : RFI_MAX_FILES_PER_ITEM
  if ((count ?? 0) >= limit) {
    throw new RfiError(item.type === 'file' ? 'This question takes one file. Remove the current one first.' : 'That is the most files this question can take (30).', 409)
  }
  if ((await requestBytesUsed(request.id)) + input.size_bytes > RFI_MAX_BYTES_PER_REQUEST) {
    throw new RfiError('You have reached the 300 MB limit for uploads. Call or email and we will sort it out.', 413)
  }

  const path = `${request.id}/${item.id}/${randomUUID()}-${sanitiseFileName(input.file_name)}`
  const { data, error } = await supabaseService.storage.from(RFI_BUCKET).createSignedUploadUrl(path)
  if (error || !data) throw new RfiError('The upload could not start. Please try again.', 500)
  return { upload_url: data.signedUrl, path }
}

export async function confirmUpload(
  request: LiveRequest,
  input: { item_id: string; path: string; file_name: string; mime_type?: string },
  ipHash: string
): Promise<{ file: PublicRfiFile }> {
  const item = await loadOwnItem(request, input.item_id)
  const prefix = `${request.id}/${item.id}/`
  if (!input.path.startsWith(prefix) || input.path.includes('..')) throw new RfiError('That upload does not belong here.', 400)

  // Idempotent: a repeated confirm returns the existing row.
  const { data: already } = await supabaseService.from('rfi_files').select('id, original_name, size_bytes, mime_type').eq('storage_path', input.path).maybeSingle()
  if (already) {
    return { file: { id: already.id as string, name: already.original_name as string, size: Number(already.size_bytes), mime: (already.mime_type as string | null) ?? null, thumb_url: null } }
  }

  const fileName = input.path.slice(prefix.length)
  const { data: listed, error: listError } = await supabaseService.storage.from(RFI_BUCKET).list(prefix.slice(0, -1), { search: fileName, limit: 5 })
  const object = listed?.find((o) => o.name === fileName)
  if (listError || !object) throw new RfiError('The file did not arrive. Please try again.', 409)
  const meta = (object.metadata ?? {}) as { size?: number; mimetype?: string }
  const size = Number(meta.size ?? 0)
  if (size > RFI_MAX_FILE_BYTES) {
    await supabaseService.storage.from(RFI_BUCKET).remove([input.path])
    throw new RfiError('That file is bigger than 25 MB. Please send a smaller copy.', 413)
  }

  const mime = meta.mimetype || input.mime_type || null
  const { data: row, error } = await supabaseService
    .from('rfi_files')
    .insert({ request_item_id: item.id, storage_path: input.path, original_name: input.file_name.slice(0, 255), mime_type: mime, size_bytes: size })
    .select('id')
    .single()
  if (error || !row) throw new RfiError('The file did not save. Please try again.', 500)

  await supabaseService
    .from('rfi_responses')
    .upsert({ request_item_id: item.id, value: null, state: 'answered', help_note: null, updated_by_ip_hash: ipHash }, { onConflict: 'request_item_id' })
  await touchActivity(request)
  await logRfiEvent(request.id, 'file_uploaded', { item: item.key, name: input.file_name, size })

  let thumb: string | null = null
  if (mime && IMAGE_MIME.test(mime)) {
    const { data: signed } = await supabaseService.storage.from(RFI_BUCKET).createSignedUrl(input.path, 60 * 30)
    thumb = signed?.signedUrl ?? null
  }
  return { file: { id: (row as { id: string }).id, name: input.file_name, size, mime, thumb_url: thumb } }
}

export async function deleteFile(request: LiveRequest, fileId: string, ipHash: string): Promise<{ remaining: number }> {
  const { data: file } = await supabaseService
    .from('rfi_files')
    .select('id, request_item_id, storage_path, original_name, rfi_request_items!inner(request_id, key, enabled)')
    .eq('id', fileId)
    .maybeSingle()
  const rel = file ? (file as unknown as { rfi_request_items: { request_id: string; key: string; enabled: boolean } | Array<{ request_id: string; key: string; enabled: boolean }> }).rfi_request_items : null
  const owner = Array.isArray(rel) ? rel[0] : rel
  if (!file || !owner || owner.request_id !== request.id || !owner.enabled) throw new RfiError('That file is no longer here.', 404)

  await supabaseService.storage.from(RFI_BUCKET).remove([file.storage_path as string])
  await supabaseService.from('rfi_files').delete().eq('id', fileId)
  const { count } = await supabaseService.from('rfi_files').select('id', { count: 'exact', head: true }).eq('request_item_id', file.request_item_id as string)
  if ((count ?? 0) === 0) {
    await supabaseService
      .from('rfi_responses')
      .update({ state: 'empty', updated_by_ip_hash: ipHash })
      .eq('request_item_id', file.request_item_id as string)
      .eq('state', 'answered')
  }
  await touchActivity(request)
  await logRfiEvent(request.id, 'file_deleted', { item: owner.key, name: file.original_name })
  return { remaining: count ?? 0 }
}

/* ------------------------------------------------------------------ */
/* Submit                                                              */
/* ------------------------------------------------------------------ */

export type SubmitResult =
  | { ok: true; missing: string[] }
  | { ok: false; reason: 'missing_required'; strict: boolean; missing: Array<{ key: string; label: string }> }

/**
 * Required checks and show_if are re-evaluated here from the stored answers,
 * never taken from the browser. Missing items block only in strict mode;
 * otherwise the client must confirm they want to send anyway.
 */
export async function submit(request: LiveRequest, confirmMissing: boolean): Promise<SubmitResult> {
  const { data: itemRows } = await supabaseService
    .from('rfi_request_items')
    .select('id, key, label, type, enabled, required, show_if')
    .eq('request_id', request.id)
  const items = (itemRows ?? []) as unknown as Array<Pick<RfiRequestItem, 'id' | 'key' | 'label' | 'type' | 'enabled' | 'required' | 'show_if'>>
  const ids = items.map((i) => i.id)
  const [{ data: responses }, { data: files }] = ids.length
    ? await Promise.all([
        supabaseService.from('rfi_responses').select('request_item_id, value, state').in('request_item_id', ids),
        supabaseService.from('rfi_files').select('request_item_id').in('request_item_id', ids),
      ])
    : [{ data: [] }, { data: [] }]
  const withFiles = new Set((files ?? []).map((f) => f.request_item_id as string))
  const answers = new Map<string, LogicAnswer>()
  for (const item of items) {
    const r = (responses ?? []).find((x) => x.request_item_id === item.id)
    if (r) answers.set(item.key, { value: r.value as RfiValue, state: r.state as RfiResponseState })
    else if (withFiles.has(item.id)) answers.set(item.key, { value: null, state: 'answered' })
  }
  const progress = computeProgress(items, answers)
  const missing = progress.missingRequiredKeys.map((key) => ({ key, label: items.find((i) => i.key === key)?.label ?? key }))

  if (missing.length > 0 && (request.strict_required || !confirmMissing)) {
    return { ok: false, reason: 'missing_required', strict: request.strict_required, missing }
  }

  const now = new Date().toISOString()
  const firstSubmit = !request.submitted_at
  await supabaseService.from('rfi_requests').update({ status: 'submitted', submitted_at: now, last_activity_at: now }).eq('id', request.id)
  await logRfiEvent(request.id, 'submitted', { missing_required: missing.map((m) => m.key), answered: progress.answered })

  const accountName = await accountNameFor(request)
  const summary = `${progress.requiredDone} of ${progress.requiredVisible} required items done, ${progress.answered} answered, ${progress.needHelp} need help.`
  await Promise.all([
    notifyInApp({
      title: `Information request submitted: ${accountName}`,
      body: summary,
      link: osRfiPath(request.id),
    }),
    createRfiTask(
      request,
      `Review RFI: ${accountName}`,
      [`${request.recipient_name ?? 'The client'} submitted "${request.title}".`, summary, missing.length ? `Still missing: ${missing.map((m) => m.label).join(', ')}.` : 'Nothing required is missing.', `Open the request: ${osRfiPath(request.id)}`].join('\n\n')
    ),
    logRfiTouchpoint(
      request,
      `${firstSubmit ? 'Information request submitted' : 'Information request resubmitted'}: ${request.title}`,
      summary
    ),
    emailRob({
      subject: `RFI submitted: ${accountName}`,
      lines: [
        `${request.recipient_name ?? 'The client'} submitted "${request.title}".`,
        summary,
        ...(missing.length ? [`Still missing: ${missing.map((m) => m.label).join(', ')}.`] : []),
      ],
      requestId: request.id,
      replyTo: request.recipient_email,
    }),
  ])
  return { ok: true, missing: missing.map((m) => m.key) }
}
