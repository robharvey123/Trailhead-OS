'use server'

import { revalidatePath } from 'next/cache'
import {
  approveLeadCore,
  assignLeadCore,
  setProductLeadOwnerCore,
  dismissLeadCore,
  reEnrichLeadCore,
  restoreLeadCore,
  scanNowCore,
} from '@/lib/leads/actions-core'
import type { ApproveEdits, DismissScope } from '@/lib/leads/service'

export async function approveLeadAction(id: string, edits: ApproveEdits) {
  const r = await approveLeadCore(id, edits)
  revalidatePath('/sales/leads')
  return r
}

export async function dismissLeadAction(id: string, scope: DismissScope, reason: string | null) {
  const r = await dismissLeadCore(id, scope, reason)
  revalidatePath('/sales/leads')
  return r
}

export async function restoreLeadAction(id: string) {
  const r = await restoreLeadCore(id)
  revalidatePath('/sales/leads')
  return r
}

export async function reEnrichLeadAction(id: string) {
  const r = await reEnrichLeadCore(id)
  revalidatePath('/sales/leads')
  return r
}

export async function scanNowAction() {
  const r = await scanNowCore()
  revalidatePath('/sales/leads')
  return r
}

export async function assignLeadAction(id: string, assignee: string | null) {
  const r = await assignLeadCore(id, assignee)
  revalidatePath('/sales/leads')
  return r
}

export async function setProductLeadOwnerAction(product: string, owner: string | null) {
  const r = await setProductLeadOwnerCore(product, owner)
  revalidatePath('/sales/leads')
  return r
}
