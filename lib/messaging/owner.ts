import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getCurrentProfile } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@/lib/supabase/service'

/** Messaging bridge routes are owner only: Rob's own chats. */
export async function requireMessagingOwner(): Promise<{ service: SupabaseClient; userId: string } | { response: NextResponse }> {
  const profile = await getCurrentProfile(await createClient())
  if (profile?.role !== 'owner') return { response: NextResponse.json({ error: 'Not authorised' }, { status: 403 }) }
  return { service: createServiceClient() as unknown as SupabaseClient, userId: profile.id }
}
