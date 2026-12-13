import { NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { contractPdfFilename, loadContract } from '@/lib/contracts/data'
import { fileContractToDrive, signedContractPdf } from '@/lib/contracts/sign'
import { driveConfigured } from '@/lib/google/drive'

export const runtime = 'nodejs'
export const maxDuration = 60

/** File (or re-file) a signed agreement's PDF in the client's Google Drive folder. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  const { id } = await params
  const contract = await loadContract(id, auth.supabase).catch(() => null)
  if (!contract) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 })
  if (contract.status !== 'signed') return NextResponse.json({ error: 'Only signed agreements are filed to Drive.' }, { status: 409 })
  if (!driveConfigured()) return NextResponse.json({ error: 'Google Drive is not set up.' }, { status: 409 })
  if (!contract.engagement_id && !contract.account_id) {
    return NextResponse.json({ error: 'Link the agreement to an engagement or account first.' }, { status: 409 })
  }
  try {
    const pdf = await signedContractPdf(contract)
    if (!pdf) return NextResponse.json({ error: 'Could not build the signed PDF.' }, { status: 500 })
    const url = await fileContractToDrive(contract, pdf, contractPdfFilename(contract))
    return NextResponse.json({ ok: true, url })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Drive filing failed' }, { status: 502 })
  }
}
