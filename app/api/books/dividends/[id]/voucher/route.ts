import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { loadDividendDoc } from '@/lib/books/dividend-doc'
import { renderVoucherPdf } from '@/lib/books/dividend-pdf'
import { requireBankAdmin } from '@/lib/revolut/admin-route'

export const runtime = 'nodejs'

/** The dividend voucher for one shareholder: ?holder=<shareholder id>. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireBankAdmin()
  if (!auth.ok) return auth.response
  const { id } = await params
  const holderId = request.nextUrl.searchParams.get('holder') ?? ''
  const loaded = await loadDividendDoc(auth.supabase as unknown as SupabaseClient, id)
  if (!loaded) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const allocation = loaded.dividend.allocations.find((a) => a.shareholderId === holderId)
  const holder = loaded.holders.find((h) => h.id === holderId)
  if (!allocation || !holder) return NextResponse.json({ error: 'That shareholder had no share of this dividend' }, { status: 404 })
  const pdf = await renderVoucherPdf(loaded.doc, { name: holder.name, address: holder.address, shares: allocation.shares, amount: allocation.amount })
  const file = `${loaded.doc.reference}-${holder.name.replace(/[^a-z0-9]+/gi, '-')}.pdf`
  return new NextResponse(new Uint8Array(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${file}"`, 'Cache-Control': 'no-store' },
  })
}
