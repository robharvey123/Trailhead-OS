'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentProfile, roleIsAdmin, roleIsEmployee } from '@/lib/auth/roles'
import { CoworkApiError } from '@/lib/cowork-api'
import { PERMISSION_LEVELS, type PermissionLevel } from '@/lib/agents/types'
import { decideAction, getAction, updateAgent, type Db } from '@/lib/agents/service'
import { createClient } from '@/lib/supabase/server'

/**
 * Agents UI mutations. Always the signed-in user's session client: never the
 * service role. RLS and the guard triggers enforce the same rules again.
 */

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string }

const MAX_BULK = 100

async function session() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!profile || !roleIsEmployee(profile.role)) throw new CoworkApiError('You do not have access to Agents', 403)
  return { db: supabase as unknown as Db, profile }
}

function fail(error: unknown): ActionResult {
  if (error instanceof CoworkApiError) return { ok: false, error: error.message }
  return { ok: false, error: 'Something went wrong. Please try again.' }
}

function done(message?: string): ActionResult {
  revalidatePath('/agents', 'layout')
  return { ok: true, message }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Approve or reject one pending action. editedPayload (approve only) is kept apart from payload. */
export async function decideAgentAction(
  actionId: string,
  decision: 'approve' | 'reject',
  note?: string | null,
  editedPayload?: unknown
): Promise<ActionResult> {
  try {
    if (!isUuid(actionId)) return { ok: false, error: 'Unknown action' }
    if (decision !== 'approve' && decision !== 'reject') return { ok: false, error: 'Unknown decision' }
    if (editedPayload !== undefined && editedPayload !== null && !plainObject(editedPayload)) {
      return { ok: false, error: 'The edited version must be a JSON object' }
    }
    const { db } = await session()
    await decideAction(db, actionId, { decision, note: typeof note === 'string' ? note : null, editedPayload: decision === 'approve' ? editedPayload : undefined })
    return done(decision === 'approve' ? 'Approved' : 'Rejected')
  } catch (error) {
    return fail(error)
  }
}

/**
 * Approve several pending actions at once: one agent, one action type, never
 * money. Each still goes through decideAction, so approver checks apply per row.
 */
export async function bulkApproveAgentActions(actionIds: string[]): Promise<ActionResult & { approved?: number }> {
  try {
    if (!Array.isArray(actionIds) || actionIds.length === 0) return { ok: false, error: 'Nothing selected' }
    if (actionIds.length > MAX_BULK) return { ok: false, error: `Approve at most ${MAX_BULK} at once` }
    if (!actionIds.every(isUuid)) return { ok: false, error: 'Unknown action' }
    const { db } = await session()
    const actions = await Promise.all(actionIds.map((id) => getAction(db, id)))
    if (actions.some((a) => a.risk === 'money')) {
      return { ok: false, error: 'Money actions are approved one at a time. Open each one.' }
    }
    if (new Set(actions.map((a) => a.agent_id)).size > 1 || new Set(actions.map((a) => a.action_type)).size > 1) {
      return { ok: false, error: 'Bulk approve works within one agent and one action type' }
    }
    if (actions.some((a) => a.approval_status !== 'pending')) {
      return { ok: false, error: 'Some of these are no longer pending. Refresh and try again.' }
    }
    let approved = 0
    for (const a of actions) {
      await decideAction(db, a.id, { decision: 'approve' })
      approved += 1
    }
    revalidatePath('/agents', 'layout')
    return { ok: true, approved, message: `Approved ${approved}` }
  } catch (error) {
    revalidatePath('/agents', 'layout')
    return fail(error)
  }
}

/** Pause (any member) or resume (admin only). */
export async function setAgentStatus(agentId: string, status: 'active' | 'paused'): Promise<ActionResult> {
  try {
    if (!isUuid(agentId)) return { ok: false, error: 'Unknown agent' }
    if (status !== 'active' && status !== 'paused') return { ok: false, error: 'Unknown status' }
    const { db, profile } = await session()
    if (status === 'active' && !roleIsAdmin(profile.role)) return { ok: false, error: 'Only an admin can resume an agent' }
    const agent = await updateAgent(db, agentId, { status }, 'human')
    return done(`${agent.name} ${status === 'active' ? 'resumed' : 'paused'}`)
  } catch (error) {
    return fail(error)
  }
}

/** Admin only: set the permission level, up or down. */
export async function setAgentPermission(agentId: string, level: PermissionLevel): Promise<ActionResult> {
  try {
    if (!isUuid(agentId)) return { ok: false, error: 'Unknown agent' }
    if (!(PERMISSION_LEVELS as readonly string[]).includes(level)) return { ok: false, error: 'Unknown permission level' }
    const { db, profile } = await session()
    if (!roleIsAdmin(profile.role)) return { ok: false, error: 'Only an admin can change permissions' }
    const agent = await updateAgent(db, agentId, { permission_level: level }, 'human')
    return done(`${agent.name} is now ${level.replace(/_/g, ' ')}`)
  } catch (error) {
    return fail(error)
  }
}
