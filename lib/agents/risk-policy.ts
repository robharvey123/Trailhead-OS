export type Risk = 'low' | 'outbound' | 'money'

export const RISKS: readonly Risk[] = ['low', 'outbound', 'money']

// Fail closed: anything not listed is 'outbound'.
const ACTION_RISK: Record<string, Risk> = {
  // low: internal, reversible, no third party touched
  create_task: 'low', add_note: 'low', create_contact: 'low', update_contact: 'low',
  update_task: 'low', update_account: 'low', resolve_meeting_action: 'low',
  create_account: 'low', log_call_outcome: 'low', log_time: 'low',
  draft_email: 'low', draft_document: 'low', research_brief: 'low',
  // outbound: reaches another person or goes public
  send_email: 'outbound', send_campaign: 'outbound', send_message: 'outbound',
  publish_post: 'outbound', publish_quote: 'outbound', send_calendar_invite: 'outbound',
  // money
  raise_invoice: 'money', mark_invoice_paid: 'money', pay_bill: 'money',
  refund: 'money', stripe_charge: 'money',
}

const ORDER: Record<Risk, number> = { low: 0, outbound: 1, money: 2 }

export function isRisk(value: unknown): value is Risk {
  return typeof value === 'string' && (RISKS as readonly string[]).includes(value)
}

/** The policy risk for an action type. Unknown types are 'outbound'. */
export function policyRisk(actionType: string): Risk {
  return Object.prototype.hasOwnProperty.call(ACTION_RISK, actionType) ? ACTION_RISK[actionType] : 'outbound'
}

// Caller may raise risk, never lower it below the policy map.
export function resolveRisk(actionType: string, requested?: Risk): Risk {
  const base = policyRisk(actionType)
  if (!requested) return base
  return ORDER[requested] > ORDER[base] ? requested : base
}
