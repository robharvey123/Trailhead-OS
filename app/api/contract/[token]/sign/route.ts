import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { loadContractByToken, logContractEvent } from '@/lib/contracts/data'
import { cleanSignaturePath, SIGNATURE_MAX_CHARS } from '@/lib/contracts/signature'
import { finalizeSignedContract } from '@/lib/contracts/sign'
import { notifyRob } from '@/lib/quotes/notify'
import { jsonError, limitOrNull, proposalNotFound, readJson, requestMeta } from '@/lib/quotes/proposal-api'
import { supabaseService } from '@/lib/supabase/service'

export const runtime = 'nodejs'

const Body = z.object({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  signer_name: z.string().trim().min(2, 'Enter your full name').max(120),
  signer_role: z.string().trim().max(120).optional().nullable(),
  signature_svg: z.string().max(SIGNATURE_MAX_CHARS),
  agree: z.literal(true, { message: 'Tick to agree and to sign electronically' }),
})

/** Sign a standalone agreement. One atomic flip from issued to signed, guarded on the hash the client read. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const limited = limitOrNull(request, 'contract-sign', token, 6, 10 * 60 * 1000)
  if (limited) return limited

  const contract = await loadContractByToken(token)
  if (!contract) return proposalNotFound()
  if (contract.status === 'signed') return jsonError('This agreement is already signed.', 409, { state: 'signed' })
  if (contract.status !== 'issued') return proposalNotFound()

  const body = await readJson(request, Body, 64 * 1024)
  if (!body.ok) return body.response
  if (body.data.hash !== contract.document_hash) return jsonError('This agreement changed. Refresh the page to read the latest version.', 409)
  const svg = cleanSignaturePath(body.data.signature_svg)
  if (!svg) return jsonError('Draw your signature in the box before signing.', 400)

  const meta = requestMeta(request)
  const now = new Date().toISOString()
  const email = contract.rendered?.client.email ?? null
  const { data, error } = await supabaseService
    .from('contracts')
    .update({
      status: 'signed',
      client_signed_name: body.data.signer_name,
      client_signed_email: email,
      client_signed_role: body.data.signer_role || null,
      client_signature_svg: svg,
      client_signed_at: now,
      client_ip: meta.ip,
      client_user_agent: meta.user_agent,
    })
    .eq('id', contract.id)
    .eq('status', 'issued')
    .eq('document_hash', body.data.hash)
    .select('id')
  if (error) {
    console.error('[contracts] sign failed', error.message)
    return jsonError('Something went wrong. Please try again.', 500)
  }
  if (!data || data.length !== 1) return jsonError('This agreement can no longer be signed. Refresh to see its status.', 409)

  await logContractEvent(
    contract.id,
    'client_signed',
    { name: body.data.signer_name, email, role: body.data.signer_role || null, drawn: true, document_hash: contract.document_hash },
    meta
  )

  const client = contract.rendered?.client.legal_name ?? 'A client'
  after(async () => {
    await Promise.allSettled([
      finalizeSignedContract(contract.id, { emailClient: true }),
      notifyRob({
        subject: `${client} signed ${contract.title} (${contract.contract_number})`,
        lines: [`${body.data.signer_name} signed ${contract.title} for ${client}.`, 'The signed copy follows in a separate email.'],
        osPath: `/contracts/${contract.id}`,
        ...(email ? { replyTo: email } : {}),
        pushTitle: `${client} signed ${contract.contract_number}`,
        pushBody: contract.title,
        tag: `contract:${contract.id}:signed`,
      }),
    ])
  })

  return NextResponse.json({ ok: true, signed_at: now })
}
