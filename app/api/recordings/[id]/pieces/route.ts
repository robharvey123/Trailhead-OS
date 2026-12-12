import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { jsonError } from '@/lib/cowork-api'
import { addPiece, parsePieceForm } from '@/lib/recorder/recordings'

export const maxDuration = 60

// POST /api/recordings/:id/pieces: one ~30 s piece of audio (multipart:
// stream, seq, offset_ms, duration_ms, audio). Transcribed straight away; the
// audio itself is not kept.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuthenticatedSupabase()
  if (!auth.ok) return auth.response
  try {
    const { id } = await params
    const form = await request.formData()
    const result = await addPiece(id, parsePieceForm(form))
    return NextResponse.json(result)
  } catch (error) {
    return jsonError(error, 'Could not transcribe that piece')
  }
}
