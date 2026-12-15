'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/auth/roles'
import { createClient } from '@/lib/supabase/server'
import { setSeoFixStatus } from '@/lib/db/seo-fixes'

export async function skipSeoFixAction(id: string) {
  await requireAdmin()
  await setSeoFixStatus(await createClient(), id, 'skipped')
  revalidatePath('/growth/fixes')
}

export async function reopenSeoFixAction(id: string) {
  await requireAdmin()
  await setSeoFixStatus(await createClient(), id, 'open')
  revalidatePath('/growth/fixes')
}
