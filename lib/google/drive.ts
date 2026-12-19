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
 *   Clients/<Account>/People/<Contact>         (contact at an account)
 *   Clients/<Contact>/<Project>                (contact with no account, e.g. a sole trader,
 *                                               and projects linked only to them)
 *   Internal/Projects/<Project>                (no account and no contact)
 *   Internal/Admin, Internal/Finance, Internal/Templates
 *
 * Because work nests inside the client's folder, files uploaded to an account
 * or contact before any engagement or project exists stay where they are when
 * the work starts, and the work's folder is made right next to them. When a
 * contact is later linked to an account, their folder (and anything nested in
 * it) moves under the account's People folder, so nothing is copied.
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

/** The OS service account key, shared with Google Analytics (lib/growth/ga4.ts). */
export function readServiceAccount(): ServiceAccountKey | null {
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

export type DriveEntityType = 'clients' | 'internal' | 'internal_projects' | 'account' | 'contact' | 'engagement' | 'project'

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

/** The account's People folder, where contacts at that account keep their own folders. */
async function peopleFolder(accountId: string): Promise<string> {
  const parent = await accountFolder(accountId, false)
  return (await findChildFolder(parent, 'People')) ?? (await createFolder(parent, 'People'))
}

type ContactRecord = { id: string; name: string; company: string | null; account_id: string | null }

export function contactFolderName(c: Pick<ContactRecord, 'name' | 'company'>, atAccount: boolean): string {
  // Under an account the account already names the company; on their own, a
  // sole trader reads better with their business name too.
  const company = c.company?.trim()
  return !atAccount && company && company.toLowerCase() !== c.name.trim().toLowerCase() ? `${company} - ${c.name}` : c.name
}

async function contactFolder(contactId: string, reconcile: boolean): Promise<string> {
  const build = async () => {
    const { data } = await (await createServiceClient()).from('contacts').select('id, name, company, account_id').eq('id', contactId).maybeSingle()
    if (!data) throw new Error('Contact not found')
    const c = data as ContactRecord
    const parent = c.account_id ? await peopleFolder(c.account_id) : await clientsFolder()
    return ensureRow('contact', c.id, contactFolderName(c, !!c.account_id), parent)
  }
  return reconcile ? build() : storedOr('contact', contactId, build)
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

/** The first person linked to a project, and the account they sit at (if any). */
async function firstProjectContact(projectId: string): Promise<{ contactId: string; accountId: string | null } | null> {
  const { data } = await (await createServiceClient())
    .from('project_contacts')
    .select('contact_id, created_at, contacts(account_id)')
    .eq('project_id', projectId)
    .order('created_at', { ascending: true })
    .limit(1)
  const row = (data ?? [])[0] as { contact_id: string; contacts: { account_id: string | null } | { account_id: string | null }[] | null } | undefined
  if (!row) return null
  const contact = Array.isArray(row.contacts) ? row.contacts[0] : row.contacts
  return { contactId: row.contact_id, accountId: contact?.account_id ?? null }
}

async function projectFolder(projectId: string): Promise<string> {
  const { data } = await (await createServiceClient())
    .from('projects')
    .select('id, name, title, account_id, engagement_id')
    .eq('id', projectId)
    .maybeSingle()
  if (!data) throw new Error('Project not found')
  const p = data as { id: string; name: string; title: string | null; account_id: string | null; engagement_id: string | null }
  let parent: string
  if (p.engagement_id) parent = await engagementFolder(p.engagement_id, false)
  else if (p.account_id) parent = await accountFolder(p.account_id, false)
  else {
    // No account on the project: it follows the first person linked to it. Their
    // account's folder if they have one, else their own (a sole trader).
    const person = await firstProjectContact(p.id)
    parent = person?.accountId
      ? await accountFolder(person.accountId, false)
      : person
        ? await contactFolder(person.contactId, false)
        : await internalProjectsFolder()
  }
  return ensureRow('project', p.id, p.title || p.name, parent)
}

export type FolderEntity = 'account' | 'contact' | 'engagement' | 'project'

/** Ensure (and reconcile name and place of) the folder for a record. Returns its id and link. */
export async function ensureFolder(type: FolderEntity, id: string): Promise<{ folderId: string; url: string }> {
  const folderId =
    type === 'account'
      ? await accountFolder(id, true)
      : type === 'contact'
        ? await contactFolder(id, true)
        : type === 'engagement'
          ? await engagementFolder(id, true)
          : await projectFolder(id)
  return { folderId, url: folderUrl(folderId) }
}

/**
 * Like ensureFolder, but only for a record that already has a folder: returns
 * null (and makes nothing) otherwise. Contacts and accounts get a folder on
 * their first upload, not just for being opened, so hundreds of leads do not
 * each leave an empty folder behind.
 */
export async function existingFolder(type: FolderEntity, id: string): Promise<{ folderId: string; url: string } | null> {
  if (!(await loadRow(type, id))) return null
  return ensureFolder(type, id)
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

/**
 * After a rename or relink: reconcile the folder only if the record already
 * has one (a contact's folder follows them under a new account, an account
 * rename is pushed to Drive). Never makes a folder.
 */
export function queueDriveFolderIfExists(type: FolderEntity, id: string | null | undefined): void {
  if (!id || !driveConfigured()) return
  const job = () =>
    existingFolder(type, id).then(
      () => undefined,
      (err) => console.warn(`[drive] ${type} ${id} folder sync failed`, err),
    )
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

/**
 * A contact was renamed or moved to another account: their folder follows,
 * and so do folders of projects filed by them. Only folders that exist.
 */
export function queueContactFolders(contactId: string | null | undefined): void {
  if (!contactId || !driveConfigured()) return
  queueDriveFolderIfExists('contact', contactId)
  void createServiceClient()
    .then((db) => db.from('project_contacts').select('project_id').eq('contact_id', contactId))
    .then(({ data }) => {
      for (const row of (data ?? []) as Array<{ project_id: string }>) queueDriveFolderIfExists('project', row.project_id)
    })
    .catch(() => undefined)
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

/** A named folder inside parentId: the existing one with that name, else a new one. */
export async function ensureSubfolder(parentId: string, name: string): Promise<DriveFile> {
  if (!name.trim()) throw new Error('Give the folder a name')
  const clean = cleanFolderName(name)
  const id = (await findChildFolder(parentId, clean)) ?? (await createFolder(parentId, clean))
  const { data } = await getDrive().files.get({ fileId: id, fields: FILE_FIELDS, supportsAllDrives: true })
  return toDriveFile(data)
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

// ── Email attachments ────────────────────────────────────────

/** Files (not folders) in the Shared Drive whose name contains the text, newest first. */
export async function searchDriveFiles(text: string, limit = 30): Promise<DriveFile[]> {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 6)
  if (!words.length) return []
  const nameClauses = words.map((w) => `name contains '${escapeQuery(w)}'`).join(' and ')
  const { data } = await getDrive().files.list({
    q: `${nameClauses} and trashed = false and mimeType != '${FOLDER_MIME}'`,
    fields: `files(${FILE_FIELDS})`,
    corpora: 'drive',
    driveId: rootId(),
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
    orderBy: 'modifiedTime desc',
    pageSize: Math.min(Math.max(limit, 1), 100),
  })
  return (data.files ?? []).map(toDriveFile)
}

/**
 * What a Google Doc, Sheet or Slides file becomes when attached to an email:
 * Sheets go as Excel so the numbers stay usable, everything else as PDF.
 */
export function exportFormatFor(mimeType: string): { mimeType: string; extension: string } {
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    return { mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx' }
  }
  return { mimeType: 'application/pdf', extension: 'pdf' }
}

/** A file's bytes for an email attachment; Google-native files are exported (see exportFormatFor). */
export async function driveFileForEmail(file: DriveFile): Promise<{ filename: string; contentType: string; bytes: Buffer }> {
  if (isGoogleNative(file.mimeType)) {
    const format = exportFormatFor(file.mimeType)
    const res = await getDrive().files.export({ fileId: file.id, mimeType: format.mimeType }, { responseType: 'arraybuffer' })
    const base = file.name.replace(/\.(pdf|xlsx)$/i, '')
    return { filename: `${base}.${format.extension}`, contentType: format.mimeType, bytes: Buffer.from(res.data as ArrayBuffer) }
  }
  const res = await getDrive().files.get({ fileId: file.id, alt: 'media', supportsAllDrives: true }, { responseType: 'arraybuffer' })
  return { filename: file.name, contentType: file.mimeType, bytes: Buffer.from(res.data as ArrayBuffer) }
}

/**
 * Lets anyone with the link view the file (no edit, no Google sign-in) and
 * returns that link. Running it again on a file already shared this way
 * changes nothing.
 */
export async function shareDriveFileByLink(file: DriveFile): Promise<string> {
  const drive = getDrive()
  const { data } = await drive.permissions.list({ fileId: file.id, supportsAllDrives: true, fields: 'permissions(id, type, role)' })
  const already = (data.permissions ?? []).some((p) => p.type === 'anyone')
  if (!already) {
    await drive.permissions.create({
      fileId: file.id,
      supportsAllDrives: true,
      requestBody: { type: 'anyone', role: 'reader', allowFileDiscovery: false },
    })
  }
  return file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`
}
