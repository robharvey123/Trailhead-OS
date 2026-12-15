import { NextRequest, NextResponse } from 'next/server'
import { supabaseService } from '@/lib/supabase/service'
import { applyPrState, verifyGithubSignature } from '@/lib/growth/fix-pr-status'

// GitHub webhook for the Growth fix queue. Added to each site repo with content
// type application/json, the "Pull requests" event, and GITHUB_WEBHOOK_SECRET as
// the secret. A merged or closed fix PR moves its seo_fixes row straight away,
// and the fixes page picks the change up through Supabase Realtime.

interface PullRequestEvent {
  action?: string
  pull_request?: { html_url: string; state: string; merged: boolean }
}

export async function POST(request: NextRequest) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 })

  const body = await request.text()
  if (!verifyGithubSignature(secret, body, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  const event = request.headers.get('x-github-event')
  if (event === 'ping') return NextResponse.json({ ok: true, pong: true })
  if (event !== 'pull_request') return NextResponse.json({ ok: true, ignored: event })

  let payload: PullRequestEvent
  try {
    payload = JSON.parse(body) as PullRequestEvent
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  const pr = payload.pull_request
  if (!pr || !['closed', 'reopened'].includes(payload.action ?? '')) {
    return NextResponse.json({ ok: true, ignored: payload.action })
  }

  try {
    const changed = await applyPrState(supabaseService, pr)
    return NextResponse.json({ ok: true, changed })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Update failed' }, { status: 500 })
  }
}
