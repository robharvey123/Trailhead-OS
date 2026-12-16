import { randomUUID } from 'node:crypto'
import { createClient as createServiceClient } from '@/lib/supabase/service'
import { driveConfigured, ensureFolder, fileIsUnder, uploadToFolder, type DriveFile, type FolderEntity } from '@/lib/google/drive'

/**
 * Getting files into Drive without pushing them through a Vercel function body
 * (capped at about 4.5 MB): the browser PUTs the bytes to a signed Supabase
 * storage URL under drive-staging/, then the server copies them into the
 * record's Drive folder and deletes the staged copy.
 */

const BUCKET = 'engagement-docs'
export const MAX_DRIVE_UPLOAD_BYTES = 50 * 1024 * 1024

export type DriveTarget = FolderEntity

export function isDriveTarget(v: unknown): v is DriveTarget {
  return v === 'engagement' || v === 'project' || v === 'account' || v === 'contact'
}

function safeName(name: string) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file'
}

function stagingPrefix(target: DriveTarget, id: string) {
  return `drive-staging/${target}/${id}/`
}

export async function createStagingUpload(target: DriveTarget, id: string, fileName: string) {
  const path = `${stagingPrefix(target, id)}${randomUUID()}-${safeName(fileName)}`
  const { data, error } = await createServiceClient().storage.from(BUCKET).createSignedUploadUrl(path)
  if (error || !data) throw new Error(error?.message || 'Could not start the upload')
  return { path, upload_url: data.signedUrl }
}

async function downloadStored(path: string): Promise<Buffer> {
  const { data, error } = await createServiceClient().storage.from(BUCKET).download(path)
  if (error || !data) throw new Error(error?.message || 'The uploaded file has not arrived yet')
  return Buffer.from(await data.arrayBuffer())
}

/** Insert the engagement_documents row that keeps a Drive upload visible to the document tools. */
export async function recordEngagementDriveDoc(engagementId: string, file: DriveFile, title?: string | null) {
  const { data, error } = await createServiceClient()
    .from('engagement_documents')
    .insert({
      engagement_id: engagementId,
      type: 'upload',
      title: title || file.name,
      file_name: file.name,
      mime_type: file.mimeType,
      size_bytes: file.size,
      drive_file_id: file.id,
      drive_web_url: file.webViewLink,
    })
    .select('id, type, title, file_name, mime_type, size_bytes, drive_file_id, drive_web_url, created_at')
    .single()
  if (error) throw new Error(error.message)
  return data
}

/** Copy a staged upload into the record's Drive folder, then remove the staged copy. */
export async function finishStagingUpload(target: DriveTarget, id: string, path: string, fileName: string, mimeType: string | null, intoFolderId?: string | null) {
  if (!path.startsWith(stagingPrefix(target, id)) || path.includes('..')) throw new Error('That upload does not belong to this record')
  const bytes = await downloadStored(path)
  if (bytes.length === 0) throw new Error('The file is empty')
  if (bytes.length > MAX_DRIVE_UPLOAD_BYTES) throw new Error('The file is over 50 MB')

  const { folderId: recordFolderId } = await ensureFolder(target, id)
  // Optionally into a subfolder of the record's folder (when browsing one in the panel).
  let folderId = recordFolderId
  if (intoFolderId && intoFolderId !== recordFolderId) {
    if (!(await fileIsUnder(intoFolderId, recordFolderId))) throw new Error('That folder does not belong to this record')
    folderId = intoFolderId
  }
  const file = await uploadToFolder(folderId, fileName, mimeType || 'application/octet-stream', bytes)
  await createServiceClient().storage.from(BUCKET).remove([path]).then(() => {}, () => {})

  if (target === 'engagement') await recordEngagementDriveDoc(id, file)
  return file
}

/**
 * Move one stored (Supabase) engagement upload into the engagement's Drive
 * folder: upload, point the row at Drive, then delete the stored copy. Returns
 * null (and changes nothing) when Drive is not set up or the row has no file.
 */
export async function moveEngagementDocToDrive(docId: string) {
  if (!driveConfigured()) return null
  const db = createServiceClient()
  const { data: row } = await db
    .from('engagement_documents')
    .select('id, engagement_id, file_path, file_name, title, mime_type, drive_file_id')
    .eq('id', docId)
    .maybeSingle()
  const doc = row as { id: string; engagement_id: string; file_path: string | null; file_name: string | null; title: string | null; mime_type: string | null; drive_file_id: string | null } | null
  if (!doc?.file_path || doc.drive_file_id) return null

  const bytes = await downloadStored(doc.file_path)
  const { folderId } = await ensureFolder('engagement', doc.engagement_id)
  const file = await uploadToFolder(folderId, doc.file_name || doc.title || 'file', doc.mime_type || 'application/octet-stream', bytes)

  const { error } = await db
    .from('engagement_documents')
    .update({ drive_file_id: file.id, drive_web_url: file.webViewLink, file_path: null, size_bytes: file.size ?? bytes.length })
    .eq('id', doc.id)
  if (error) throw new Error(error.message)
  await db.storage.from(BUCKET).remove([doc.file_path]).then(() => {}, () => {})
  return file
}
