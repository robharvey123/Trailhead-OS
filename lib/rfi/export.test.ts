import { describe, expect, it } from 'vitest'
import { exportSections, formatValue, toMarkdown, type ExportInput } from '@/lib/rfi/export'
import type { RfiFile, RfiRequestItem, RfiResponse } from '@/lib/rfi/types'

let n = 0
const item = (key: string, label: string, type: RfiRequestItem['type'], section = 'About you', extra: Partial<RfiRequestItem> = {}): RfiRequestItem => ({
  id: `i-${key}`,
  request_id: 'r',
  library_item_id: null,
  section_key: section.toLowerCase().replace(/\s+/g, '_'),
  section_title: section,
  key,
  label,
  help_text: null,
  example_text: null,
  type,
  options: null,
  show_if: null,
  is_sensitive: false,
  enabled: true,
  required: false,
  sort_order: ++n,
  is_custom: false,
  review_status: 'pending',
  review_note: null,
  private_note: 'never export me',
  ...extra,
})
const resp = (itemId: string, value: RfiResponse['value'], state: RfiResponse['state'] = 'answered', help_note: string | null = null): RfiResponse => ({
  id: `r-${itemId}`,
  request_item_id: itemId,
  value,
  state,
  help_note,
  updated_at: '2026-12-02T10:00:00Z',
})

const items = [
  item('business_name', 'Business name', 'text'),
  item('has_logo', 'Do you have a logo?', 'yesno'),
  item('logo_files', 'Logo files', 'files', 'Brand'),
  item('competitors', 'Sites you like', 'list', 'Brand'),
  item('domain_login', 'Domain login', 'access', 'Access'),
  item('tagline', 'Tagline', 'text', 'Brand'),
  item('unused', 'Not answered', 'text', 'Brand'),
]
const input: ExportInput = {
  title: 'Website information request: Yasin & Co',
  accountName: 'Yasin & Co',
  recipientName: 'Sam Yasin',
  submittedAt: '2026-12-02T10:00:00Z',
  items,
  responses: [
    resp('i-business_name', 'Yasin & Co'),
    resp('i-has_logo', true),
    resp('i-competitors', { rows: [{ text: 'https://a.example', note: 'menu' }, { text: 'https://b.example' }] }),
    resp('i-domain_login', { service: 'GoDaddy', holder: 'Sam' }),
    resp('i-tagline', null, 'need_help', 'Not sure what to say'),
  ],
  files: [{ id: 'f1', request_item_id: 'i-logo_files', storage_path: 'x', original_name: 'logo.svg', mime_type: 'image/svg+xml', size_bytes: 1200, uploaded_at: '' } satisfies RfiFile],
}

describe('export', () => {
  it('formats values as plain text', () => {
    expect(formatValue('yesno', true)).toBe('Yes')
    expect(formatValue('date', { date: null, no_fixed_date: true })).toBe('No fixed date')
    expect(formatValue('choice', { choice: 'Other', detail: 'Pubs' })).toBe('Other: Pubs')
    expect(formatValue('address', { line1: '1 High St', town: 'Brentwood', postcode: 'cm14 4aa' })).toBe('1 High St, Brentwood, CM14 4AA')
    expect(formatValue('colours', { colours: [], not_sure: true })).toBe('Not sure')
  })

  it('groups answered items by section and skips empty ones', () => {
    const sections = exportSections(input)
    expect(sections.map((s) => s.title)).toEqual(['About you', 'Brand', 'Access'])
    expect(sections.flatMap((s) => s.rows.map((r) => r.label))).not.toContain('Not answered')
  })

  it('writes Label: answer markdown with files and help requests, without private notes', () => {
    const md = toMarkdown(input)
    expect(md).toContain('# Website information request: Yasin & Co')
    expect(md).toContain('Business name: Yasin & Co')
    expect(md).toContain('Do you have a logo?: Yes')
    expect(md).toContain('- https://a.example (menu)')
    expect(md).toContain('Domain login: Service: GoDaddy; Login held by: Sam')
    expect(md).toContain('Tagline: Client needs help (Not sure what to say)')
    expect(md).toContain('- File: logo.svg')
    expect(md).toContain('## Uploaded files')
    expect(md).not.toContain('never export me')
    expect(md).not.toMatch(/[\u2013\u2014]/)
  })

  it('says so when there is nothing yet', () => {
    expect(toMarkdown({ ...input, responses: [], files: [] })).toContain('No answers yet.')
  })
})
