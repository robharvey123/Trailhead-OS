/**
 * Shared RFI types. Client-safe: no server imports here.
 */

export const RFI_ITEM_TYPES = [
  'text', 'longtext', 'email', 'phone', 'url', 'date', 'choice', 'multichoice',
  'yesno', 'file', 'files', 'colours', 'contact', 'address', 'list', 'access',
] as const
export type RfiItemType = (typeof RFI_ITEM_TYPES)[number]

export const RFI_REQUEST_STATUSES = ['draft', 'sent', 'in_progress', 'submitted', 'reviewed', 'closed'] as const
export type RfiRequestStatus = (typeof RFI_REQUEST_STATUSES)[number]

export const RFI_REVIEW_STATUSES = ['pending', 'accepted', 'needs_rework'] as const
export type RfiReviewStatus = (typeof RFI_REVIEW_STATUSES)[number]

export const RFI_RESPONSE_STATES = ['answered', 'skipped', 'dont_have', 'need_help', 'empty'] as const
export type RfiResponseState = (typeof RFI_RESPONSE_STATES)[number]

export const RFI_EVENT_TYPES = [
  'created', 'sent', 'opened', 'answer_saved', 'file_uploaded', 'file_deleted', 'submitted',
  'reopened', 'reviewed', 'link_revoked', 'link_regenerated', 'reminder_sent',
] as const
export type RfiEventType = (typeof RFI_EVENT_TYPES)[number]

export const SHOW_IF_OPS = ['eq', 'neq', 'in', 'not_in', 'includes', 'includes_any'] as const
export type ShowIfOp = (typeof SHOW_IF_OPS)[number]

/** "Only show if [item] [op] [value]". value is a boolean for yesno, a string or string[] otherwise. */
export interface RfiShowIf {
  item: string
  op: ShowIfOp
  value: boolean | string | string[]
}

/** Per-type options. Every field optional; unknown fields are ignored. */
export interface RfiItemOptions {
  /** choice / multichoice */
  choices?: string[]
  /** choices that reveal a free-text box. "Other" always does. */
  detail_on?: string[]
  detail_label?: string
  /** list */
  item_type?: 'text' | 'url'
  with_note?: boolean
  /** date */
  allow_no_date?: boolean
}

/* -------- answer value shapes, one per type -------- */
export type TextValue = string
export interface DateValue { date: string | null; no_fixed_date?: boolean }
export interface ChoiceValue { choice: string | null; detail?: string }
export interface MultiChoiceValue { choices: string[]; detail?: string }
export type YesNoValue = boolean
export interface ColoursValue { colours: string[]; not_sure?: boolean }
export interface ContactValue { name?: string; email?: string; phone?: string }
export interface AddressValue { line1?: string; line2?: string; town?: string; postcode?: string }
export interface ListValue { rows: Array<{ text: string; note?: string }> }
export interface AccessValue { service?: string; holder?: string; note?: string }

export type RfiValue =
  | TextValue
  | DateValue
  | ChoiceValue
  | MultiChoiceValue
  | YesNoValue
  | ColoursValue
  | ContactValue
  | AddressValue
  | ListValue
  | AccessValue
  | null

/* -------- rows -------- */
export interface RfiSection {
  id: string
  key: string
  title: string
  description: string | null
  sort_order: number
}

export interface RfiLibraryItem {
  id: string
  key: string
  section_id: string
  label: string
  help_text: string | null
  example_text: string | null
  type: RfiItemType
  options: RfiItemOptions | null
  show_if: RfiShowIf | null
  is_sensitive: boolean
  sort_order: number
  active: boolean
}

export interface RfiPreset {
  id: string
  key: string
  name: string
  description: string | null
  is_default: boolean
  sort_order: number
}

export interface RfiPresetItem {
  preset_id: string
  library_item_id: string
  enabled: boolean
  required: boolean
}

export interface RfiRequest {
  id: string
  /** Null for first contact, before an account exists. */
  account_id: string | null
  client_name: string | null
  engagement_id: string | null
  project_id: string | null
  title: string
  intro_message: string | null
  from_name: string
  from_email: string
  from_phone: string
  recipient_name: string | null
  recipient_email: string | null
  /** Mobile for WhatsApp, as typed. Normalised when the wa.me link is built. */
  recipient_phone: string | null
  approver_name: string | null
  approver_email: string | null
  preset_key: string | null
  status: RfiRequestStatus
  due_date: string | null
  strict_required: boolean
  token_expires_at: string | null
  revoked_at: string | null
  first_opened_at: string | null
  last_activity_at: string | null
  submitted_at: string | null
  reviewed_at: string | null
  closed_at: string | null
  archived_at: string | null
  reminders_enabled: boolean
  reminder_after_days: number
  reminders_sent: number
  last_reminder_at: string | null
  created_at: string
  updated_at: string
}

/** The request row as the OS sees it: token_hash never leaves the server. */
export type RfiRequestRow = RfiRequest & { token_hash: string | null; token_ciphertext: string | null }

export interface RfiRequestItem {
  id: string
  request_id: string
  library_item_id: string | null
  section_key: string
  section_title: string
  key: string
  label: string
  help_text: string | null
  example_text: string | null
  type: RfiItemType
  options: RfiItemOptions | null
  show_if: RfiShowIf | null
  is_sensitive: boolean
  enabled: boolean
  required: boolean
  sort_order: number
  is_custom: boolean
  review_status: RfiReviewStatus
  review_note: string | null
  private_note: string | null
}

export interface RfiResponse {
  id: string
  request_item_id: string
  value: RfiValue
  state: RfiResponseState
  help_note: string | null
  updated_at: string
}

export interface RfiFile {
  id: string
  request_item_id: string
  storage_path: string
  original_name: string
  mime_type: string | null
  size_bytes: number
  uploaded_at: string
}

export interface RfiEvent {
  id: string
  request_id: string
  type: RfiEventType
  meta: Record<string, unknown>
  created_at: string
}

/** Link state shown in the OS. */
export type RfiLinkState = 'none' | 'active' | 'expired' | 'revoked'

export interface RfiProgress {
  /** Items the client can currently see (enabled and show_if passes). */
  visible: number
  requiredVisible: number
  requiredDone: number
  answered: number
  needHelp: number
  skipped: number
  dontHave: number
  missingRequiredKeys: string[]
}

/** Builder state for one item, used by the new-request flow and the editor. */
export interface BuilderItem {
  /** Existing request item id, or null for an unsaved one. */
  id: string | null
  library_item_id: string | null
  section_key: string
  section_title: string
  key: string
  label: string
  help_text: string | null
  example_text: string | null
  type: RfiItemType
  options: RfiItemOptions | null
  show_if: RfiShowIf | null
  is_sensitive: boolean
  enabled: boolean
  required: boolean
  sort_order: number
  is_custom: boolean
  /** True when the client has answered it. Answered items are never deleted, only disabled. */
  has_answer?: boolean
}

export const ITEM_TYPE_LABEL: Record<RfiItemType, string> = {
  text: 'Short text',
  longtext: 'Long text',
  email: 'Email',
  phone: 'Phone',
  url: 'Web address',
  date: 'Date',
  choice: 'Pick one',
  multichoice: 'Pick several',
  yesno: 'Yes or no',
  file: 'One file',
  files: 'Files',
  colours: 'Colours',
  contact: 'Contact',
  address: 'Address',
  list: 'List',
  access: 'Access',
}

export const STATUS_LABEL: Record<RfiRequestStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  in_progress: 'In progress',
  submitted: 'Submitted',
  reviewed: 'Reviewed',
  closed: 'Closed',
}

export const STATE_LABEL: Record<RfiResponseState | 'waiting', string> = {
  waiting: 'Waiting',
  empty: 'Waiting',
  answered: 'Provided',
  skipped: 'Skipped',
  dont_have: "Don't have",
  need_help: 'Needs help',
}
