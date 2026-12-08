import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireBankAdmin } from '@/lib/revolut/admin-route'
import { MAX_RECEIPT_UPLOAD_BYTES, createReceipt, processReceipt, receiptMime } from '@/lib/receipts/service'
import type { Receipt } from '@/lib/receipts/types'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Upload receipts (multipart, one or more `file` fields): a phone photo or a
 * PDF. Each is stored, read by Claude and matched to its bank line before the
 * response, so the page shows the result straight away. Owner/admin only.
 */
export async function POST(request: NextRequest) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const form = await request.formData().catch(() => null)
  const files = (form?.getAll('file') ?? []).filter((f): f is File => typeof f === 'object' && f !== null && 'arrayBuffer' in f)
  if (files.length === 0) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
  if (files.length > 10) return NextResponse.json({ error: 'Up to 10 receipts at a time' }, { status: 400 })

  const db = createAdminClient() as unknown as SupabaseClient
  const results: Array<{ name: string; receipt?: Receipt; error?: string }> = []
  for (const file of files) {
    if (file.size > MAX_RECEIPT_UPLOAD_BYTES) {
      results.push({ name: file.name, error: 'Over 20 MB' })
      continue
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mime = receiptMime((file.type || '').toLowerCase(), bytes)
    if (!mime || mime.startsWith('text/')) {
      results.push({ name: file.name, error: 'Send a PDF or a photo' })
      continue
    }
    try {
      const id = await createReceipt(db, { bytes, mime, fileName: file.name || null, source: 'upload', uploadedBy: auth.user.id })
      results.push({ name: file.name, receipt: await processReceipt(db, id) })
    } catch (err) {
      results.push({ name: file.name, error: err instanceof Error ? err.message : 'Upload failed' })
    }
  }
  const ok = results.some((r) => r.receipt)
  return NextResponse.json({ results }, { status: ok ? 201 : 400 })
}
