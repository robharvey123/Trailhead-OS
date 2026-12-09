import { Readable } from 'node:stream'
import { google, type drive_v3 } from 'googleapis'

/**
 * Google Drive storage for engagements and projects.
 *
 * Everything lives in one Shared Drive (GOOGLE_DRIVE_SHARED_DRIVE_ID). The OS
 * signs in as a service account (GOOGLE_DRIVE_SERVICE_ACCOUNT, the key JSON, raw
 * or base64) that is a Content manager of that Shared Drive. People never need
 * their own Google connected for storage to work, and files belong to the
 * company, not to whoever uploaded them.
 *
 * Layout inside the Shared Drive:
 *   Clients/<Account>/<CODE - Engagement>/<Project>
 *   Clients/<Account>/<Project>                (project with an account, no engagement)
 *   Internal/Projects/<Project>                (no account)
 *   Internal/Admin, Internal/Finance, Internal/Templates
 *
 * Folders are made on demand (when a record is created, when its files are
 * opened, or from Settings > Integrations for everything at once) and tracked
 * in drive_folders.
 */

// Imported lazily: lib/supabase/service builds a client at import time, and the
// record libraries that queue folder syncs are imported in places without env.
async function createServiceClient() {
  const { createClient } = await import('@/lib/supabase/service')
  return createClient()
}

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive'
const FOLDER_MIME = 'application/vnd.google-apps.folder'
const FILE_FIELDS = 'id, name, mimeType, size, modifiedTime, createdTime, webViewLink, iconLink, lastModifyingUser(displayName)'

export class DriveNotConfiguredError extends Error {
  constructor(message = 'Google Drive is not set up') {
    super(message)
    this.name = 'DriveNotConfiguredError'
  }
}

type ServiceAccountKey = { client_email: string; private_key: string }

function readServiceAccount(): ServiceAccountKey | null {
  const raw = process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT?.trim()
  if (!raw) return null
  const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf-8')
  try {
    const parsed = JSON.parse(text) as Partial<ServiceAccountKey>
    if (!parsed.client_email || !parsed.private_key) return null
    return { client_email: parsed.client_email, private_key: parsed.private_key }
  } catch {
    return null
  }
}

export function sharedDriveId(): string | null {
  return process.env.GOOGLE_DRIVE_SHARED_DRIVE_ID?.trim() || null
}

/** True when both env vars are present (says nothing about whether Google accepts them). */
export function driveConfigured(): boolean {
  return !!readServiceAccount() && !!sharedDriveId()
}

export function serviceAccountEmail(): string | null {
  return readServiceAccount()?.client_email ?? null
}

let cached: drive_v3.Drive | null = null

export function getDrive(): drive_v3.Drive {
  if (cached) return cached
  const key = readServiceAccount()
  if (!key || !sharedDriveId()) throw new DriveNotConfiguredError()
  const auth = new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: [DRIVE_SCOPE] })
  cached = google.drive({ version: 'v3', auth })
  return cached
}

function rootId(): string {
  const id = sharedDriveId()
  if (!id) throw new DriveNotConfiguredError()
  return id
}

export function folderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`
}

/** Drive allows almost anything in a name; strip slashes and control characters so names read cleanly. */
export function cleanFolderName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f/\\]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (cleaned || 'Untitled').slice(0, 200)
}

function escapeQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

function errorStatus(err: unknown): number | null {
  const e = err as { code?: number | string; status?: number; response?: { status?: number } }
  const code = e?.response?.status ?? e?.status ?? (typeof e?.code === 'number' ? e.code : Number(e?.code))
  return Number.isFinite(code) ? Number(code) : null
}

// ── Status ───────────────────────────────────────────────────

export type DriveStatus =
  | { state: 'not_configured'; serviceAccount: string | null; sharedDriveId: string | null }
  | { state: 'error'; message: string; serviceAccount: string | null; sharedDriveId: string | null }
  | { state: 'ready'; serviceAccount: string; sharedDriveId: string; driveName: string; driveUrl: string }

/** Checks the service account can actually open the Shared Drive. */
export async function getDriveStatus(): Promise<DriveStatus> {
  const serviceAccount = serviceAccountEmail()
  const driveId = sharedDriveId()
  if (!serviceAccount || !driveId) return { state: 'not_configured', serviceAccount, sharedDriveId: driveId }
  try {
    const { data } = await getDrive().drives.get({ driveId, fields: 'id, name' })
    return { state: 'ready', serviceAccount, sharedDriveId: driveId, driveName: data.name ?? 'Shared Drive', driveUrl: folderUrl(driveId) }
  } catch (err) {
    const status = errorStatus(err)
    const message =
      status === 404
        ? `Shared Drive not found. Add ${serviceAccount} to it as a Content manager.`
        : err instanceof Error
          ? err.message
          : 'Could not reach Google Drive'
    return { state: 'error', message, serviceAccount, sharedDriveId: driveId }
  }
}

// ── Folder records ───────────────────────────────────────────

export type DriveEntityType = 'clients' | 'internal' | 'internal_projects' | 'account' | 'engagement' | 'project'

type FolderRow = { id: string; entity_type: DriveEntityType; entity_id: string | null; folder_id: string; name: string; parent_folder_id: string | null }

async function loadRow(type: DriveEntityType, entityId: string | null): Promise<FolderRow | null> {
  const db = await createServiceClient()
  let q = db.from('drive_folders').select('id, entity_type, entity_id, folder_id, name, parent_folder_id').eq('entity_type', type)
  q = entityId ? q.eq('entity_id', entityId) : q.is('entity_id', null)
  const { data, error } = await q.maybeSingle()
  if (error) throw new Error(error.message)
  return (data as FolderRow | null) ?? null
}

/** The stored folder for a record, without touching Drive. */
export async function getStoredFolder(type: DriveEntityType, entityId: string | null): Promise<{ folderId: string; url: string } | null> {
  const row = await loadRow(type, entityId).catch(() => null)
  return row ? { folderId: row.folder_id, url: folderUrl(row.folder_id) } : null
}

async function findChildFolder(parentId: string, name: string): Promise<string | null> {
  const { data } = await getDrive().files.list({
    q: `'${escapeQuery(parentId)}' in parents and name = '${escapeQuery(name)}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id)',
    corpora: 'drive',
    driveId: rootId(),
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
    pageSize: 1,
  })
  return data.files?.[0]?.id ?? null
}

async function createFolder(parentId: string, name: string): Promise<string> {
  const { data } = await getDrive().files.create({
    requestBody: { name, mimeType: FOLDER_MIME, parents: [parentId] },
    fields: 'id',
    supportsAllDrives: true,
  })
  if (!data.id) throw new Error('Drive did not return a folder id')
  return data.id
}

/**
 * Make sure the folder for a record exists, under the right parent, with the
 * right name. Reuses a same-named folder already in the parent (so folders
 * made by hand are adopted, not duplicated).
 *
 * A name or parent is only pushed to Drive when the OS's own value changed
 * since it last set it, so renaming or moving a folder by hand in Drive sticks.
 */
async function ensureRow(type: DriveEntityType, entityId: string | null, name: string, parentId: string): Promise<string> {
  const db = await createServiceClient()
  const desired = cleanFolderName(name)
  const row = await loadRow(type, entityId)

  if (row) {
    let alive = true
    try {
      const { data } = await getDrive().files.get({ fileId: row.folder_id, fields: 'id, trashed', supportsAllDrives: true })
      alive = !data.trashed
    } catch (err) {
      if (errorStatus(err) === 404) alive = false
      else throw err
    }

    if (alive) {
      const patch: Record<string, unknown> = {}
      const update: drive_v3.Params$Resource$Files$Update = { fileId: row.folder_id, supportsAllDrives: true, fields: 'id' }
      let touch = false
      if (row.name !== desired) {
        update.requestBody = { name: desired }
        patch.name = desired
        touch = true
      }
      if (row.parent_folder_id !== parentId) {
        if (row.parent_folder_id) update.removeParents = row.parent_folder_id
        update.addParents = parentId
        patch.parent_folder_id = parentId
        touch = true
      }
      if (touch) {
        await getDrive().files.update(update)
        await db.from('drive_folders').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', row.id)
      }
      return row.folder_id
    }
  }

  // No folder (or it was deleted in Drive): adopt a same-named one, else create.
  const folderId = (await findChildFolder(parentId, desired)) ?? (await createFolder(parentId, desired))
  if (row) {
    await db
      .from('drive_folders')
      .update({ folder_id: folderId, name: desired, parent_folder_id: parentId, updated_at: new Date().toISOString() })
      .eq('id', row.id)
    return folderId
  }
  const { error } = await db
    .from('drive_folders')
    .insert({ entity_type: type, entity_id: entityId, folder_id: folderId, name: desired, parent_folder_id: parentId })
  if (error) {
    // Another request made the row first: use theirs.
    const winner = await loadRow(type, entityId)
    if (winner) return winner.folder_id
    throw new Error(error.message)
  }
  return folderId
}

/** Parent lookups trust the stored row (no Drive call) and only build it when missing. */
async function storedOr(type: DriveEntityType, entityId: string | null, build: () => Promise<string>): Promise<string> {
  const row = await loadRow(type, entityId)
  return row ? row.folder_id : build()
}

const INTERNAL_SUBFOLDERS = ['Admin', 'Finance', 'Templates']

async function clientsFolder(): Promise<string> {
  return storedOr('clients', null, () => ensureRow('clients', null, 'Clients', rootId()))
}

async function internalFolder(): Promise<string> {
  return storedOr('internal', null, async () => {
    const id = await ensureRow('internal', null, 'Internal', rootId())
    for (const sub of INTERNAL_SUBFOLDERS) {
      if (!(await findChildFolder(id, sub))) await createFolder(id, sub)
    }
    return id
  })
}

async function internalProjectsFolder(): Promise<string> {
  return storedOr('internal_projects', null, async () => ensureRow('internal_projects', null, 'Projects', await internalFolder()))
}

async function accountName(accountId: string): Promise<string> {
  const { data } = await (await createServiceClient()).from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data?.name as string | undefined) ?? 'Account'
}

async function accountFolder(accountId: string, reconcile: boolean): Promise<string> {
  const build = async () => ensureRow('account', accountId, await accountName(accountId), await clientsFolder())
  return reconcile ? build() : storedOr('account', accountId, build)
}

type EngagementRecord = { id: string; code: string | null; name: string; end_client_account_id: string | null; billed_via_account_id: string | null }

export function engagementFolderName(e: Pick<EngagementRecord, 'code' | 'name'>): string {
  return e.code ? `${e.code} - ${e.name}` : e.name
}

async function engagementFolder(engagementId: string, reconcile: boolean): Promise<string> {
  const build = async () => {
    const { data } = await (await createServiceClient())
      .from('engagements')
      .select('id, code, name, end_client_account_id, billed_via_account_id')
      .eq('id', engagementId)
      .maybeSingle()
    if (!data) throw new Error('Engagement not found')
    const e = data as EngagementRecord
    // File under the end client (Qola), not the paper it is billed through.
    const accountId = e.end_client_account_id ?? e.billed_via_account_id
    const parent = accountId ? await accountFolder(accountId, false) : await internalFolder()
    return ensureRow('engagement', e.id, engagementFolderName(e), parent)
  }
  return reconcile ? build() : storedOr('engagement', engagementId, build)
}

async function projectFolder(projectId: string): Promise<string> {
  const { data } = await (await createServiceClient())
    .from('projects')
    .select('id, name, title, account_id, engagement_id')
    .eq('id', projectId)
    .maybeSingle()
  if (!data) throw new Error('Project not found')
  const p = data as { id: string; name: string; title: string | null; account_id: string | null; engagement_id: string | null }
  const parent = p.engagement_id
    ? await engagementFolder(p.engagement_id, false)
    : p.account_id
      ? await accountFolder(p.account_id, false)
      : await internalProjectsFolder()
  return ensureRow('project', p.id, p.title || p.name, parent)
}

export type FolderEntity = 'account' | 'engagement' | 'project'

/** Ensure (and reconcile name and place of) the folder for a record. Returns its id and link. */
export async function ensureFolder(type: FolderEntity, id: string): Promise<{ folderId: string; url: string }> {
  const folderId = type === 'account' ? await accountFolder(id, true) : type === 'engagement' ? await engagementFolder(id, true) : await projectFolder(id)
  return { folderId, url: folderUrl(folderId) }
}

/**
 * Fire-and-forget folder sync after a record is created or renamed. Runs after
 * the response when inside a request (next/server `after`), never throws, and
 * does nothing when Drive is not set up.
 */
export function queueDriveFolder(type: FolderEntity, id: string | null | undefined): void {
  if (!id || !driveConfigured()) return
  const job = () => ensureFolder(type, id).then(() => undefined, (err) => console.warn(`[drive] ${type} ${id} folder sync failed`, err))
  void import('next/server')
    .then(({ after }) => {
      try {
        after(job)
      } catch {
        void job()
      }
    })
    .catch(() => void job())
}

// ── Files ────────────────────────────────────────────────────

export type DriveFile = {
  id: string
  name: string
  mimeType: string
  isFolder: boolean
  size: number | null
  modifiedTime: string | null
  webViewLink: string | null
  modifiedBy: string | null
}

function toDriveFile(f: drive_v3.Schema$File): DriveFile {
  return {
    id: f.id ?? '',
    name: f.name ?? 'Untitled',
    mimeType: f.mimeType ?? 'application/octet-stream',
    isFolder: f.mimeType === FOLDER_MIME,
    size: f.size ? Number(f.size) : null,
    modifiedTime: f.modifiedTime ?? null,
    webViewLink: f.webViewLink ?? null,
    modifiedBy: f.lastModifyingUser?.displayName ?? null,
  }
}

/** Direct children of a folder, folders first, then newest first. */
export async function listFolder(folderId: string): Promise<DriveFile[]> {
  const out: DriveFile[] = []
  let pageToken: string | undefined
  do {
    const { data } = await getDrive().files.list({
      q: `'${escapeQuery(folderId)}' in parents and trashed = false`,
      fields: `nextPageToken, files(${FILE_FIELDS})`,
      corpora: 'drive',
      driveId: rootId(),
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      orderBy: 'folder, modifiedTime desc',
      pageSize: 200,
      pageToken,
    })
    for (const f of data.files ?? []) out.push(toDriveFile(f))
    pageToken = data.nextPageToken ?? undefined
  } while (pageToken && out.length < 1000)
  return out
}

export async function uploadToFolder(folderId: string, name: string, mimeType: string, bytes: Buffer): Promise<DriveFile> {
  const { data } = await getDrive().files.create({
    requestBody: { name: name.slice(0, 250) || 'file', parents: [folderId] },
    media: { mimeType: mimeType || 'application/octet-stream', body: Readable.from(bytes) },
    fields: FILE_FIELDS,
    supportsAllDrives: true,
  })
  return toDriveFile(data)
}

/** File metadata, only if it sits in the Trailhead Shared Drive. */
export async function getDriveFile(fileId: string): Promise<(DriveFile & { parents: string[] }) | null> {
  try {
    const { data } = await getDrive().files.get({ fileId, fields: `${FILE_FIELDS}, parents, driveId, trashed`, supportsAllDrives: true })
    if (data.driveId !== rootId() || data.trashed) return null
    return { ...toDriveFile(data), parents: data.parents ?? [] }
  } catch (err) {
    if (errorStatus(err) === 404) return null
    throw err
  }
}

/** Whether a file sits directly in, or anywhere below, a folder (walks up at most 8 levels). */
export async function fileIsUnder(fileId: string, folderId: string): Promise<boolean> {
  let current: string[] = [fileId]
  for (let depth = 0; depth < 8 && current.length; depth++) {
    const next: string[] = []
    for (const id of current) {
      const { data } = await getDrive().files.get({ fileId: id, fields: 'parents', supportsAllDrives: true })
      const parents = data.parents ?? []
      if (parents.includes(folderId)) return true
      next.push(...parents)
    }
    current = next.filter((p) => p !== rootId())
  }
  return false
}

export async function downloadDriveFile(fileId: string): Promise<Readable> {
  const res = await getDrive().files.get({ fileId, alt: 'media', supportsAllDrives: true }, { responseType: 'stream' })
  return res.data as unknown as Readable
}

/** Moves a file to the Shared Drive's trash (restorable from Drive for 30 days). */
export async function trashDriveFile(fileId: string): Promise<void> {
  await getDrive().files.update({ fileId, requestBody: { trashed: true }, supportsAllDrives: true })
}

export function isGoogleNative(mimeType: string): boolean {
  return mimeType.startsWith('application/vnd.google-apps.')
}
