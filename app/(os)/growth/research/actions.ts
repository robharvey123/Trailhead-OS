'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth/roles'
import { getSeoSiteById } from '@/lib/db/growth'
import { formatCostGbp, fixFromKeyword, type FixSource } from '@/lib/growth/research'
import {
  queueKeywordFixes,
  runCompetitorSuggest,
  runKeywordLookup,
  takeCompetitorSnapshot,
  trackCompetitor,
  untrackCompetitor,
} from '@/lib/growth/research-run'

function isRedirect(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'digest' in err)
}

function back(siteId: string, kind: 'notice' | 'error', message: string, extra = '', hash = ''): never {
  redirect(`/growth/research?site=${siteId}${extra}&${kind}=${encodeURIComponent(message)}${hash}`)
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong'
}

async function siteOrBack(siteId: string) {
  const site = await getSeoSiteById(siteId)
  if (!site) redirect('/growth/research')
  return site
}

export async function searchKeywordsAction(siteId: string, formData: FormData) {
  await requireAdmin()
  const site = await siteOrBack(siteId)
  try {
    const r = await runKeywordLookup(site, String(formData.get('seeds') ?? ''))
    revalidatePath('/growth/research')
    back(siteId, 'notice', `Found ${r.count} searches. Cost ${formatCostGbp(r.costUsd)}.`, `&lookup=${r.id}`, '#keywords')
  } catch (err) {
    if (isRedirect(err)) throw err
    back(siteId, 'error', messageOf(err), '', '#keywords')
  }
}

export async function suggestCompetitorsAction(siteId: string) {
  await requireAdmin()
  const site = await siteOrBack(siteId)
  try {
    const r = await runCompetitorSuggest(site)
    revalidatePath('/growth/research')
    back(siteId, 'notice', `${r.count} sites compete with ${site.name} in Google. Cost ${formatCostGbp(r.costUsd)}.`, '', '#competitors')
  } catch (err) {
    if (isRedirect(err)) throw err
    back(siteId, 'error', messageOf(err), '', '#competitors')
  }
}

export async function addCompetitorAction(siteId: string, formData: FormData) {
  await requireAdmin()
  const site = await siteOrBack(siteId)
  const addedBy = formData.get('added_by') === 'labs' ? 'labs' : 'manual'
  try {
    const domain = await trackCompetitor(site, String(formData.get('domain') ?? ''), addedBy)
    revalidatePath('/growth/research')
    back(siteId, 'notice', `Now tracking ${domain}. Press Check competitors to see how you compare.`, '', '#competitors')
  } catch (err) {
    if (isRedirect(err)) throw err
    back(siteId, 'error', messageOf(err), '', '#competitors')
  }
}

export async function stopTrackingAction(siteId: string, domain: string) {
  await requireAdmin()
  await untrackCompetitor(siteId, domain)
  revalidatePath('/growth/research')
  back(siteId, 'notice', `Stopped tracking ${domain}.`, '', '#competitors')
}

export async function checkCompetitorsAction(siteId: string) {
  await requireAdmin()
  const site = await siteOrBack(siteId)
  try {
    const r = await takeCompetitorSnapshot(site)
    revalidatePath('/growth/research')
    const failed = r.failed.length > 0 ? ` Some data was missing for ${r.failed.join(', ')}.` : ''
    back(siteId, 'notice', `Checked ${r.domains} sites. Cost ${formatCostGbp(r.costUsd)}.${failed}`, '', '#competitors')
  } catch (err) {
    if (isRedirect(err)) throw err
    back(siteId, 'error', messageOf(err), '', '#competitors')
  }
}

/** Ticked rows arrive as JSON in each checkbox value; each becomes one fix. */
export async function addToFixesAction(siteId: string, source: 'research' | 'competitor_gap', formData: FormData) {
  await requireAdmin()
  const hash = source === 'research' ? '#keywords' : '#gap'
  const picked: FixSource[] = []
  for (const raw of formData.getAll('pick')) {
    try {
      const k = JSON.parse(String(raw)) as FixSource
      if (k && typeof k.keyword === 'string') picked.push(k)
    } catch {
      /* ignore a malformed box */
    }
  }
  if (picked.length === 0) back(siteId, 'error', 'Tick at least one search first.', '', hash)
  try {
    const r = await queueKeywordFixes(siteId, picked.map(fixFromKeyword), source)
    revalidatePath('/growth/research')
    revalidatePath('/growth/fixes')
    const dup = r.duplicates > 0 ? ` ${r.duplicates} were already covered by a fix.` : ''
    back(siteId, 'notice', `${r.added} added to Fixes.${dup} Claude Code builds them from the Fixes tab.`, '', hash)
  } catch (err) {
    if (isRedirect(err)) throw err
    back(siteId, 'error', messageOf(err), '', hash)
  }
}
