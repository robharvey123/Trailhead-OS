import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { after } from 'next/server'
import ContractSignView from '@/components/contracts/ContractSignView'
import { loadContractByToken, logContractEvent } from '@/lib/contracts/data'
import { createClient } from '@/lib/supabase/server'

/**
 * Public signing page for a standalone agreement, reached by its 256-bit
 * token. Every failure is the same notFound(). Voided agreements 404 too.
 */
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: { absolute: 'Agreement | Trailhead' },
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
  openGraph: null,
  twitter: null,
}

export default async function ContractSignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const contract = await loadContractByToken(token)
  if (!contract || contract.status === 'void' || !contract.rendered || !contract.document_hash) notFound()

  // Count client opens only, never Rob's own.
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user && contract.status === 'issued') {
    const h = await headers()
    const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip')?.trim() || null
    after(() => logContractEvent(contract.id, 'viewed', {}, { ip, user_agent: h.get('user-agent')?.slice(0, 400) ?? null }))
  }

  return (
    <ContractSignView
      token={token}
      doc={contract.rendered}
      hash={contract.document_hash}
      number={contract.contract_number}
      provider={{ name: contract.provider_signed_name ?? '', title: contract.provider_signed_title ?? '', svg: contract.provider_signature_svg }}
      signed={
        contract.status === 'signed'
          ? { name: contract.client_signed_name ?? '', svg: contract.client_signature_svg, at: contract.client_signed_at ?? '' }
          : null
      }
    />
  )
}
