import type {
  AccessValue,
  AddressValue,
  ChoiceValue,
  ColoursValue,
  ContactValue,
  DateValue,
  ListValue,
  MultiChoiceValue,
  RfiFile,
  RfiItemType,
  RfiRequestItem,
  RfiResponse,
  RfiValue,
} from '@/lib/rfi/types'
import { STATE_LABEL } from '@/lib/rfi/types'

/**
 * Plain-text rendering of answers, and the markdown export that feeds a build
 * brief. Pure: no database, so it is shared by the OS, the PDF and Cowork.
 */

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

/** One answer as human text. Multi-line where it helps (lists, addresses). Empty string when there is nothing. */
export function formatValue(type: RfiItemType, value: RfiValue): string {
  if (value === null || value === undefined) return ''
  switch (type) {
    case 'text':
    case 'longtext':
    case 'email':
    case 'phone':
    case 'url':
      return clean(value)
    case 'yesno':
      return value === true ? 'Yes' : value === false ? 'No' : ''
    case 'date': {
      const v = value as DateValue
      if (v.no_fixed_date) return 'No fixed date'
      return v.date ? formatDate(v.date) : ''
    }
    case 'choice': {
      const v = value as ChoiceValue
      const detail = clean(v.detail)
      return [clean(v.choice), detail].filter(Boolean).join(': ')
    }
    case 'multichoice': {
      const v = value as MultiChoiceValue
      const detail = clean(v.detail)
      const list = (v.choices ?? []).filter(Boolean).join(', ')
      return detail ? `${list} (${detail})` : list
    }
    case 'colours': {
      const v = value as ColoursValue
      const colours = (v.colours ?? []).map(clean).filter(Boolean)
      if (v.not_sure && colours.length === 0) return 'Not sure'
      return colours.join(', ') + (v.not_sure ? ' (not sure)' : '')
    }
    case 'contact': {
      const v = value as ContactValue
      return [clean(v.name), clean(v.email), clean(v.phone)].filter(Boolean).join(', ')
    }
    case 'address': {
      const v = value as AddressValue
      return [clean(v.line1), clean(v.line2), clean(v.town), clean(v.postcode).toUpperCase()].filter(Boolean).join(', ')
    }
    case 'list': {
      const v = value as ListValue
      return (v.rows ?? [])
        .filter((r) => clean(r?.text))
        .map((r) => (clean(r.note) ? `${clean(r.text)} (${clean(r.note)})` : clean(r.text)))
        .join('\n')
    }
    case 'access': {
      const v = value as AccessValue
      return [
        clean(v.service) ? `Service: ${clean(v.service)}` : '',
        clean(v.holder) ? `Login held by: ${clean(v.holder)}` : '',
        clean(v.note) ? `Note: ${clean(v.note)}` : '',
      ]
        .filter(Boolean)
        .join('; ')
    }
    case 'file':
    case 'files':
      return ''
    default:
      return ''
  }
}

export interface ExportSection {
  title: string
  rows: Array<{
    label: string
    answer: string
    state: string
    files: string[]
    help_note: string | null
    disabled: boolean
  }>
}

export interface ExportInput {
  title: string
  accountName: string
  recipientName: string | null
  submittedAt: string | null
  items: readonly RfiRequestItem[]
  responses: readonly RfiResponse[]
  files: readonly RfiFile[]
}

/** Answered (or flagged) items grouped by section, in checklist order. */
export function exportSections(input: ExportInput, options: { includeUnanswered?: boolean } = {}): ExportSection[] {
  const byItem = new Map(input.responses.map((r) => [r.request_item_id, r]))
  const sections: ExportSection[] = []
  for (const item of [...input.items].sort((a, b) => a.sort_order - b.sort_order)) {
    const r = byItem.get(item.id)
    const files = input.files.filter((f) => f.request_item_id === item.id).map((f) => f.original_name)
    const answer = r ? formatValue(item.type, r.value) : ''
    const state = r?.state ?? 'empty'
    const hasSomething = answer.length > 0 || files.length > 0 || state === 'dont_have' || state === 'need_help'
    if (!hasSomething && !(options.includeUnanswered && item.enabled)) continue
    let section = sections.find((s) => s.title === item.section_title)
    if (!section) {
      section = { title: item.section_title, rows: [] }
      sections.push(section)
    }
    section.rows.push({
      label: item.label,
      answer,
      state: STATE_LABEL[state],
      files,
      help_note: r?.help_note ?? null,
      disabled: !item.enabled,
    })
  }
  return sections
}

/** Markdown for a build brief: `Label: answer` lines by section, plus uploaded filenames. */
export function toMarkdown(input: ExportInput): string {
  const lines: string[] = [`# ${input.title}`, '']
  lines.push(`Client: ${input.accountName}`)
  if (input.recipientName) lines.push(`Completed by: ${input.recipientName}`)
  if (input.submittedAt) lines.push(`Submitted: ${formatDate(input.submittedAt.slice(0, 10))}`)
  lines.push('')

  const sections = exportSections(input)
  if (sections.length === 0) {
    lines.push('No answers yet.')
    return lines.join('\n') + '\n'
  }

  const allFiles: string[] = []
  for (const section of sections) {
    lines.push(`## ${section.title}`, '')
    for (const row of section.rows) {
      const suffix = row.disabled ? ' (item switched off)' : ''
      if (row.answer.includes('\n')) {
        lines.push(`${row.label}${suffix}:`)
        for (const part of row.answer.split('\n')) lines.push(`- ${part}`)
      } else if (row.answer) {
        lines.push(`${row.label}${suffix}: ${row.answer}`)
      } else if (row.state === "Don't have") {
        lines.push(`${row.label}${suffix}: Client does not have this`)
      } else if (row.state === 'Needs help') {
        lines.push(`${row.label}${suffix}: Client needs help${row.help_note ? ` (${row.help_note})` : ''}`)
      } else if (row.files.length > 0) {
        lines.push(`${row.label}${suffix}: ${row.files.length} file${row.files.length === 1 ? '' : 's'}`)
      }
      if (row.files.length > 0) {
        for (const f of row.files) lines.push(`- File: ${f}`)
        allFiles.push(...row.files)
      }
    }
    lines.push('')
  }

  if (allFiles.length > 0) {
    lines.push('## Uploaded files', '')
    for (const f of allFiles) lines.push(`- ${f}`)
    lines.push('')
  }
  return lines.join('\n')
}

export function exportFileBase(title: string): string {
  return title.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60) || 'information-request'
}
