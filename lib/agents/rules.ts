import type { Risk } from '@/lib/agents/risk-policy'
import type { ApprovalStatus, PermissionLevel, Rag } from '@/lib/agents/types'

/** Pure rules shared by the service layer, the UI and the tests. No I/O. */

export const MAX_PAYLOAD_BYTES = 65536

const PERMISSION_RANK: Record<PermissionLevel, number> = { read_only: 0, draft: 1, auto_low_risk: 2 }

export function permissionRank(level: PermissionLevel): number {
  return PERMISSION_RANK[level]
}

/** The status a newly proposed action starts in. Only low risk on auto_low_risk agents skips the gate. */
export function initialApprovalStatus(level: PermissionLevel, risk: Risk): Extract<ApprovalStatus, 'pending' | 'auto_approved'> {
  return level === 'auto_low_risk' && risk === 'low' ? 'auto_approved' : 'pending'
}

const SECRET_KEY = /(key|token|secret|password|authorization)/i

/** Drop any object key that looks like a credential, at any depth. */
export function stripSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSecrets)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) continue
      out[k] = stripSecrets(v)
    }
    return out
  }
  return value
}

/** Byte size of a JSON value as Postgres measures it (octet_length of the text). */
export function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value ?? null)).length
}

/**
 * RAG: no target is grey. Higher is better: green at or above target, amber at
 * or above 0.8 x target, else red. Lower is better: green at or below target,
 * amber at or below 1.25 x target, else red. No value is grey.
 */
export function rag(value: number | null | undefined, target: number | null | undefined, higherIsBetter: boolean): Rag {
  if (target === null || target === undefined) return 'grey'
  if (value === null || value === undefined || Number.isNaN(value)) return 'grey'
  if (higherIsBetter) {
    if (value >= target) return 'green'
    if (value >= 0.8 * target) return 'amber'
    return 'red'
  }
  if (value <= target) return 'green'
  if (value <= 1.25 * target) return 'amber'
  return 'red'
}

/** Fields an agent's PATCH can never carry: decisions are human only. */
export const DECISION_FIELDS = ['approval_status', 'decided_by', 'decided_at', 'decision_note', 'edited_payload'] as const

export const TERMINAL_RUN_STATUSES = ['succeeded', 'failed', 'cancelled'] as const
