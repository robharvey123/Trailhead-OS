import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { loadDividendDoc } from '@/lib/books/dividend-doc'
import { renderMinutesPdf } from '@/lib/books/dividend-pdf'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** The board minute declaring the dividend. */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const loaded = await loadDividendDoc(auth.supabase as unknown as SupabaseClient, id)
  if (!loaded) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const pdf = await renderMinutesPdf(loaded.doc)
  return new NextResponse(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${loaded.doc.reference}-board-minutes.pdf"`, 'Cache-Control': 'no-store' },
  })
}
