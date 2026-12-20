'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentProfile, roleIsAdmin, roleIsEmployee } from '@/lib/auth/roles'
import { CoworkApiError } from '@/lib/cowork-api'
import { PERMISSION_LEVELS, type PermissionLevel } from '@/lib/agents/types'
import {
  cancelRunRequest,
  createRunRequest,
  decideAction,
  getAction,
  pauseAll,
  resumeAll,
  updateAgent,
  type Db,
} from '@/lib/agents/service'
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

// ---------------------------------------------------------------------------
// Run controls. Approvers only; RLS and the guard triggers check again.
// ---------------------------------------------------------------------------

const MAX_TEXT = 500

function optionalText(value: unknown): string | null | 'too_long' {
  if (typeof value !== 'string' || !value.trim()) return null
  return value.trim().length > MAX_TEXT ? 'too_long' : value.trim()
}

async function signedInUserId(db: Db): Promise<string> {
  const { data } = await db.auth.getUser()
  if (!data.user?.id) throw new CoworkApiError('Please sign in again', 401)
  return data.user.id
}

/** Pause every agent. Any approver. */
export async function pauseAllAction(reason?: string | null): Promise<ActionResult> {
  try {
    const text = optionalText(reason)
    if (text === 'too_long') return { ok: false, error: `Keep the reason under ${MAX_TEXT} characters` }
    const { db } = await session()
    const userId = await signedInUserId(db)
    await pauseAll(db, { reason: text, via: 'ui', userId })
    return done('All agents paused')
  } catch (error) {
    return fail(error)
  }
}

/** Resume all agents. Any approver, signed in. Each agent keeps its own status. */
export async function resumeAllAction(): Promise<ActionResult> {
  try {
    const { db } = await session()
    await resumeAll(db)
    return done('All agents resumed')
  } catch (error) {
    return fail(error)
  }
}

/** Queue a run for one agent. Approvers of that agent only. */
export async function queueRunAction(agentId: string, note?: string | null): Promise<ActionResult> {
  try {
    if (!isUuid(agentId)) return { ok: false, error: 'Unknown agent' }
    const text = optionalText(note)
    if (text === 'too_long') return { ok: false, error: `Keep the note under ${MAX_TEXT} characters` }
    const { db } = await session()
    const userId = await signedInUserId(db)
    const { warning } = await createRunRequest(db, agentId, { note: text, via: 'ui', userId })
    return done(warning ? 'Queued. It will be picked up once the agent is resumed.' : 'Queued for the next scheduled check')
  } catch (error) {
    if (error instanceof CoworkApiError && error.message === 'request_already_queued') {
      revalidatePath('/agents', 'layout')
      return { ok: false, error: 'A run is already queued for this agent' }
    }
    return fail(error)
  }
}

/** Cancel a queued request. Approvers of that agent only. */
export async function cancelRunRequestAction(requestId: string): Promise<ActionResult> {
  try {
    if (!isUuid(requestId)) return { ok: false, error: 'Unknown request' }
    const { db } = await session()
    await cancelRunRequest(db, requestId)
    return done('Queued run cancelled')
  } catch (error) {
    return fail(error)
  }
}
