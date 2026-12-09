import { NextResponse } from 'next/server'
import { requireAdminSession } from '@/lib/api/auth'
import { moveEngagementDocToDrive } from '@/lib/drive/files'
import { driveConfigured } from '@/lib/google/drive'
import { createClient as createServiceClient } from '@/lib/supabase/service'

export const maxDuration = 300

// POST → move engagement uploads still held in Supabase storage into each
// engagement's Drive folder. Each file is in Drive before its stored copy goes.
export async function POST() {
  const gate = await requireAdminSession()
  if (!gate.ok) return gate.response
  if (!driveConfigured()) return NextResponse.json({ error: 'Google Drive is not set up' }, { status: 409 })

  const { data } = await createServiceClient()
    .from('engagement_documents')
    .select('id')
    .not('file_path', 'is', null)
    .is('drive_file_id', null)
    .eq('upload_state', 'live')
    .order('created_at', { ascending: true })

  const ids = (data ?? []).map((d) => String(d.id))
  let moved = 0
  let failed = 0
  const started = Date.now()
  for (const id of ids) {
    if (Date.now() - started > 270_000) break
    try {
      if (await moveEngagementDocToDrive(id)) moved += 1
    } catch (err) {
      console.warn('[drive] move upload', id, err)
      failed += 1
    }
  }
  return NextResponse.json({ total: ids.length, moved, failed, remaining: ids.length - moved - failed })
}
