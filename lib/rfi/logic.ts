import type {
  AccessValue,
  AddressValue,
  ChoiceValue,
  ColoursValue,
  ContactValue,
  DateValue,
  ListValue,
  MultiChoiceValue,
  RfiItemType,
  RfiProgress,
  RfiResponseState,
  RfiShowIf,
  RfiValue,
} from '@/lib/rfi/types'

/**
 * Pure RFI rules shared by the public page, the OS and the server. The server
 * re-runs every one of these on save and on submit; the browser copy is for
 * instant feedback only and is never trusted.
 *
 * No imports beyond types, so this stays tiny in the client bundle.
 */

/* ------------------------------------------------------------------ */
/* show_if                                                             */
/* ------------------------------------------------------------------ */

export interface LogicItem {
  key: string
  type: RfiItemType
  enabled: boolean
  required: boolean
  show_if: RfiShowIf | null
}

export interface LogicAnswer {
  value: RfiValue
  state: RfiResponseState
}

/** The comparable value of an answer: boolean for yesno, the choice string, or the array of choices. */
export function comparableValue(type: RfiItemType, answer: LogicAnswer | undefined): boolean | string | string[] | null {
  if (!answer || answer.state !== 'answered' || answer.value === null || answer.value === undefined) return null
  const v = answer.value
  switch (type) {
    case 'yesno':
      return typeof v === 'boolean' ? v : null
    case 'choice':
      return typeof v === 'object' && v !== null && 'choice' in v ? ((v as ChoiceValue).choice ?? null) : null
    case 'multichoice':
      return typeof v === 'object' && v !== null && 'choices' in v ? (v as MultiChoiceValue).choices : null
    default:
      return typeof v === 'string' ? v : null
  }
}

/** Evaluate one condition against a comparable value. An unanswered dependency only satisfies neq and not_in. */
export function evaluateCondition(cond: RfiShowIf, actual: boolean | string | string[] | null): boolean {
  const expected = cond.value
  const list = Array.isArray(expected) ? expected : [expected]
  switch (cond.op) {
    case 'eq':
      return actual !== null && !Array.isArray(actual) && actual === expected
    case 'neq':
      return actual === null || Array.isArray(actual) || actual !== expected
    case 'in':
      return actual !== null && !Array.isArray(actual) && list.includes(actual as never)
    case 'not_in':
      return actual === null || Array.isArray(actual) || !list.includes(actual as never)
    case 'includes':
      return Array.isArray(actual) && actual.includes(String(expected))
    case 'includes_any':
      return Array.isArray(actual) && list.some((x) => actual.includes(String(x)))
    default:
      return true
  }
}

/**
 * Which items the client can see now. An item is visible when it is enabled
 * and its show_if passes. When the item it depends on is off or itself hidden,
 * the dependent item is hidden too (the builder greys it with a note).
 * Chains resolve in any order; a cycle hides every item in it.
 */
export function visibleKeys(items: readonly LogicItem[], answers: ReadonlyMap<string, LogicAnswer>): Set<string> {
  const byKey = new Map(items.map((item) => [item.key, item]))
  const memo = new Map<string, boolean>()
  const visiting = new Set<string>()

  const visit = (key: string): boolean => {
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const item = byKey.get(key)
    if (!item || !item.enabled) {
      memo.set(key, false)
      return false
    }
    if (!item.show_if) {
      memo.set(key, true)
      return true
    }
    if (visiting.has(key)) return false
    visiting.add(key)
    const dep = byKey.get(item.show_if.item)
    let result = false
    if (dep && visit(dep.key)) {
      result = evaluateCondition(item.show_if, comparableValue(dep.type, answers.get(dep.key)))
    }
    visiting.delete(key)
    memo.set(key, result)
    return result
  }

  const out = new Set<string>()
  for (const item of items) if (visit(item.key)) out.add(item.key)
  return out
}

/** True when an enabled item's dependency is turned off, so it can never show. Used for the builder note. */
export function dependencyIsOff(item: LogicItem, items: readonly LogicItem[]): boolean {
  if (!item.show_if) return false
  const dep = items.find((other) => other.key === item.show_if?.item)
  return !dep || !dep.enabled
}

/* ------------------------------------------------------------------ */
/* Values                                                              */
/* ------------------------------------------------------------------ */

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** Does this value count as an actual answer for its type? Files are counted separately. */
export function valueHasContent(type: RfiItemType, value: RfiValue, fileCount = 0): boolean {
  if (type === 'file' || type === 'files') return fileCount > 0
  if (value === null || value === undefined) return false
  switch (type) {
    case 'text':
    case 'longtext':
    case 'email':
    case 'phone':
    case 'url':
      return str(value).length > 0
    case 'yesno':
      return typeof value === 'boolean'
    case 'date': {
      const v = value as DateValue
      return Boolean(v && (str(v.date) || v.no_fixed_date))
    }
    case 'choice':
      return Boolean(str((value as ChoiceValue).choice))
    case 'multichoice':
      return Array.isArray((value as MultiChoiceValue).choices) && (value as MultiChoiceValue).choices.length > 0
    case 'colours': {
      const v = value as ColoursValue
      return Boolean(v.not_sure) || (Array.isArray(v.colours) && v.colours.some((c) => str(c)))
    }
    case 'contact': {
      const v = value as ContactValue
      return Boolean(str(v.name) || str(v.email) || str(v.phone))
    }
    case 'address': {
      const v = value as AddressValue
      return Boolean(str(v.line1) || str(v.town) || str(v.postcode))
    }
    case 'list':
      return Array.isArray((value as ListValue).rows) && (value as ListValue).rows.some((r) => str(r?.text))
    case 'access': {
      const v = value as AccessValue
      return Boolean(str(v.service) || str(v.holder) || str(v.note))
    }
    default:
      return false
  }
}

/** A required item is done when the client answered it or told us they don't have it. */
export function stateSatisfiesRequired(state: RfiResponseState | undefined): boolean {
  return state === 'answered' || state === 'dont_have'
}

/* ------------------------------------------------------------------ */
/* Passwords in access items                                           */
/* ------------------------------------------------------------------ */

const PASSWORD_PATTERN = /\b(password|passwd|passcode|pwd|pw|pass)\s*[:=]/i

/** True when any field of an access answer looks like it carries a password. */
export function looksLikePassword(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return PASSWORD_PATTERN.test(value)
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some((v) => looksLikePassword(v))
  return false
}

export const PASSWORD_REJECTED_MESSAGE =
  'That looks like a password. Please take it out. Rob will tell you the safest way to share access, usually by adding him as a user.'

/* ------------------------------------------------------------------ */
/* Gentle format checks (warn only, never block)                       */
/* ------------------------------------------------------------------ */

export function emailLooksOdd(v: string): boolean {
  return v.trim().length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())
}

export function phoneLooksOdd(v: string): boolean {
  const digits = v.replace(/\D/g, '')
  return v.trim().length > 0 && (digits.length < 10 || digits.length > 13)
}

export function urlLooksOdd(v: string): boolean {
  const t = v.trim()
  return t.length > 0 && !/^(https?:\/\/)?[^\s.]+\.[^\s]{2,}/i.test(t)
}

export function postcodeLooksOdd(v: string): boolean {
  const t = v.trim()
  return t.length > 0 && !/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(t)
}

export function isHexColour(v: string): boolean {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim())
}

/* ------------------------------------------------------------------ */
/* Progress                                                            */
/* ------------------------------------------------------------------ */

export function computeProgress(items: readonly LogicItem[], answers: ReadonlyMap<string, LogicAnswer>): RfiProgress {
  const visible = visibleKeys(items, answers)
  const progress: RfiProgress = {
    visible: visible.size,
    requiredVisible: 0,
    requiredDone: 0,
    answered: 0,
    needHelp: 0,
    skipped: 0,
    dontHave: 0,
    missingRequiredKeys: [],
  }
  for (const item of items) {
    if (!visible.has(item.key)) continue
    const state = answers.get(item.key)?.state
    if (state === 'answered') progress.answered++
    if (state === 'need_help') progress.needHelp++
    if (state === 'skipped') progress.skipped++
    if (state === 'dont_have') progress.dontHave++
    if (item.required) {
      progress.requiredVisible++
      if (stateSatisfiesRequired(state)) progress.requiredDone++
      else progress.missingRequiredKeys.push(item.key)
    }
  }
  return progress
}

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

export const RFI_ALLOWED_EXTENSIONS = [
  'jpg', 'jpeg', 'png', 'webp', 'heic', 'gif', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'svg', 'ai', 'eps', 'zip',
] as const
export const RFI_MAX_FILE_BYTES = 25 * 1024 * 1024
export const RFI_MAX_FILES_PER_ITEM = 30
export const RFI_MAX_BYTES_PER_REQUEST = 300 * 1024 * 1024
export const RFI_ACCEPT_ATTR = RFI_ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(',') + ',image/*'

export function fileExtension(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim())
  return match ? match[1].toLowerCase() : ''
}

export function isAllowedFileName(name: string): boolean {
  return (RFI_ALLOWED_EXTENSIONS as readonly string[]).includes(fileExtension(name))
}

/** Safe for a storage key: letters, digits, dot, dash, underscore. Keeps the extension. */
export function sanitiseFileName(name: string): string {
  const base = name.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, '')
  return (base || 'file').slice(-120)
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Item keys for custom items: snake_case from the label, made unique against `taken`. */
export function keyFromLabel(label: string, taken: ReadonlySet<string>): string {
  const base =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'q_$1')
      .slice(0, 40) || 'custom_item'
  let key = /^[a-z]/.test(base) ? base : `q_${base}`
  let n = 2
  while (taken.has(key)) key = `${base}_${n++}`
  return key
}
