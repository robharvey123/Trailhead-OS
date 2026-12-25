'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { matchMeeting } from '@/lib/meetings/match'
import { getMeetingNote, updateMeetingNoteLinks } from '@/lib/db/meeting-notes'
import { syncGoogleMeetMeetings } from '@/lib/meetings/meet-ingest'

/**
 * Re-run matching for a meeting note against the current CRM data, using the
 * attendee emails stored on the note (no Google round-trip). Runs as the user, so
 * RLS governs what can be read/written. The caller refreshes the page after.
 */
export async function rematchMeetingNote(noteId: string): Promise<{ error?: string }> {
  try {
    const supabase = await createClient()

    const note = await getMeetingNote(noteId, supabase)
    if (!note) return { error: 'Meeting note not found' }

    const [{ data: accounts }, { data: contacts }, { data: deals }] = await Promise.all([
      supabase.from('accounts').select('id, website, email_contact').eq('record_type', 'sales'),
      supabase.from('contacts').select('id, email, account_id'),
      supabase.from('deals').select('id, account_id, stage, updated_at'),
    ])

    const link = matchMeeting({
      attendeeEmails: note.attendee_emails,
      accounts: accounts ?? [],
      contacts: contacts ?? [],
      deals: deals ?? [],
    })

    await updateMeetingNoteLinks(noteId, link, supabase)
    return {}
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Re-match failed' }
  }
}

/**
 * "Check Google Meet" on the Meetings page: pulls Meet calls. Looks back 30 days
 * so a first run picks up the past month.
 */
export async function syncMeetingsNow(): Promise<{
  error?: string
  meet?: number
  meetNotes?: number
}> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { error: 'Not authorised' }

    const meet = await syncGoogleMeetMeetings({ sinceDays: 30 })
    revalidatePath('/crm/meetings')
    return {
      meet: meet.created + meet.adHoc + meet.merged,
      meetNotes: meet.withNotes,
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Sync failed' }
  }
}

/** "Check Google again" on a Meet meeting: fetch its recording, transcript and Gemini notes now. */
export async function checkMeetArtifacts(meetingId: string): Promise<{ error?: string; found?: boolean }> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { error: 'Not authorised' }
    // RLS decides whether this person can see the meeting at all.
    const { data: meeting } = await supabase.from('meetings').select('id').eq('id', meetingId).maybeSingle()
    if (!meeting) return { error: 'Meeting not found' }

    const result = await syncGoogleMeetMeetings({ meetingId })
    revalidatePath(`/crm/meetings/${meetingId}`)
    if (result.checked === 0) return { error: 'No Google account with Meet access is connected' }
    return { found: result.withNotes > 0 }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Check failed' }
  }
}
