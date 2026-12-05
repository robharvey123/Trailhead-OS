import { NextResponse } from 'next/server'
import { createMandateSetup, gocardlessConfigured } from '@/lib/gocardless/client'
import { rateLimit } from '@/lib/rate-limit'
import { MANDATE_USABLE, directDebitUrl, loadRetainerByToken } from '@/lib/retainers/data'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'

/**
 * Start the GoCardless hosted mandate flow for a retainer and send the client
 * there. A form post, so it works without JavaScript. Every failure sends the
 * client back to the page with ?error=1.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const retainer = await loadRetainerByToken(token)
  if (!retainer) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const page = directDebitUrl(token)

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!rateLimit(`direct-debit:${token}:${ip}`, 10, 10 * 60 * 1000).ok) return NextResponse.redirect(`${page}?error=1`, 303)

  if (MANDATE_USABLE.has(retainer.mandate_status ?? '')) return NextResponse.redirect(`${page}?done=1`, 303)
  if (retainer.collection_method !== 'direct_debit' || retainer.status === 'cancelled' || !gocardlessConfigured()) {
    return NextResponse.redirect(`${page}?error=1`, 303)
  }

  try {
    const [contact, account] = await Promise.all([
      retainer.contact_id
        ? supabaseService.from('contacts').select('name, email').eq('id', retainer.contact_id).maybeSingle().then((r) => r.data as { name: string | null; email: string | null } | null)
        : null,
      retainer.account_id
        ? supabaseService.from('accounts').select('name').eq('id', retainer.account_id).maybeSingle().then((r) => r.data as { name: string | null } | null)
        : null,
    ])
    const fullName = (retainer.signer_name ?? contact?.name ?? '').trim()
    const [given, ...rest] = fullName.split(/\s+/)
    const { billingRequestId, authorisationUrl } = await createMandateSetup({
      retainerId: retainer.id,
      description: retainer.title,
      redirectUri: `${page}?done=1`,
      exitUri: page,
      customer: {
        given_name: given || undefined,
        family_name: rest.join(' ') || undefined,
        email: retainer.signer_email ?? contact?.email ?? undefined,
        company_name: account?.name ?? undefined,
      },
      // Ten-minute buckets: a double click reuses the same request.
      attempt: String(Math.floor(Date.now() / 600_000)),
    })
    await supabaseService.from('retainers').update({ gocardless_billing_request_id: billingRequestId }).eq('id', retainer.id)
    return NextResponse.redirect(authorisationUrl, 303)
  } catch (err) {
    console.error('[direct-debit] start failed', err instanceof Error ? err.message : err)
    return NextResponse.redirect(`${page}?error=1`, 303)
  }
}
