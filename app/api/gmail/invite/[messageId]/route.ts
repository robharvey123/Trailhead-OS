import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedSupabase } from '@/lib/api/auth'
import { withMailbox } from '@/lib/google/mailbox-route'
import { getInvite, InviteError, respondToInvite } from '@/lib/google/invite'
import type { RsvpResponse } from '@/lib/calendar/invite-ics'

const RESPONSES: RsvpResponse[] = ['accepted', 'tentative', 'declined']

type Ctx = { params: Promise<{ messageId: string }> }

/** The message must be one we synced: that is the ownership check. */
async function checkMessage(messageId: string) {
  const { ok, response, supabase } = await getAuthenticatedSupabase()
  if (!ok) return response
  const { data } = await supabase.from('email_logs').select('id').eq('gmail_message_id', messageId).maybeSingle()
  if (!data) return NextResponse.json({ error: 'Message not found' }, { status: 404 })
  return null
}

function fail(error: unknown, fallback: string) {
  if (error instanceof InviteError) return NextResponse.json({ error: error.message }, { status: error.status })
  const message = error instanceof Error ? error.message : fallback
  return NextResponse.json({ error: message }, { status: 500 })
}

async function handleGET(_request: NextRequest, { params }: Ctx) {
  try {
    const { messageId } = await params
    const denied = await checkMessage(messageId)
    if (denied) return denied
    return NextResponse.json({ invite: await getInvite(messageId) })
  } catch (error) {
    return fail(error, 'Failed to read invite')
  }
}

async function handlePOST(request: NextRequest, { params }: Ctx) {
  try {
    const { messageId } = await params
    const denied = await checkMessage(messageId)
    if (denied) return denied
    const body = (await request.json().catch(() => ({}))) as { response?: string }
    const response = RESPONSES.find((r) => r === body.response)
    if (!response) return NextResponse.json({ error: 'response must be accepted, tentative or declined' }, { status: 400 })
    return NextResponse.json({ invite: await respondToInvite(messageId, response) })
  } catch (error) {
    return fail(error, 'Failed to answer invite')
  }
}

export const GET = withMailbox(handleGET)
export const POST = withMailbox(handlePOST)
