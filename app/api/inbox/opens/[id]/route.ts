import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'

// Open history for one sent email (email_logs.id). RLS on email_opens follows
// the parent email, so a person only sees opens of mail they can already read.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { ok, response, supabase } = await getAuthenticatedSupabase()
  if (!ok) return response
  const { id } = await params
  const { data, error } = await supabase
    .from('email_opens')
    .select('opened_at, source, maybe_automatic')
    .eq('email_log_id', id)
    .eq('counted', true)
    .order('opened_at', { ascending: false })
    .limit(50)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ opens: data ?? [] })
}
