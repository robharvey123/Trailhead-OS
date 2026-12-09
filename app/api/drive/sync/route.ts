import { NextResponse } from 'next/server'
import { requireAdminSession } from '@/lib/api/auth'
import { driveConfigured, ensureFolder } from '@/lib/google/drive'
import { createClient as createServiceClient } from '@/lib/supabase/service'

export const maxDuration = 300

// POST → make (or tidy) the Drive folder for every engagement and project.
// Safe to run again: existing folders are reused, not duplicated.
export async function POST() {
  const gate = await requireAdminSession()
  if (!gate.ok) return gate.response
  if (!driveConfigured()) return NextResponse.json({ error: 'Google Drive is not set up' }, { status: 409 })

  const db = createServiceClient()
  const [{ data: engagements }, { data: projects }] = await Promise.all([
    db.from('engagements').select('id').order('created_at', { ascending: true }),
    db.from('projects').select('id').order('created_at', { ascending: true }),
  ])

  let done = 0
  const failed: string[] = []
  const started = Date.now()
  const jobs: Array<['engagement' | 'project', string]> = [
    ...(engagements ?? []).map((e) => ['engagement', String(e.id)] as ['engagement', string]),
    ...(projects ?? []).map((p) => ['project', String(p.id)] as ['project', string]),
  ]
  for (const [type, id] of jobs) {
    // Leave headroom under maxDuration; a second press picks up the rest.
    if (Date.now() - started > 270_000) break
    try {
      await ensureFolder(type, id)
      done += 1
    } catch (err) {
      console.warn('[drive] sync', type, id, err)
      failed.push(`${type} ${id}`)
    }
  }
  return NextResponse.json({ total: jobs.length, done, failed: failed.length, remaining: jobs.length - done - failed.length })
}
