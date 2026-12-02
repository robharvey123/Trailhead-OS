import type { PublicRfi, PublicRfiItem, PublicRfiSection } from '@/lib/rfi/public'
import type { BuilderItem } from '@/lib/rfi/types'

/**
 * "Preview as client": the public shape built from builder state in the
 * browser, so Rob sees exactly what is switched on before anything is sent.
 * Type-only imports from public.ts, so this stays client-safe.
 */
export interface PreviewMeta {
  title: string
  intro_message: string | null
  from_name: string
  from_phone: string
  from_email: string
  recipient_name: string | null
  due_date: string | null
  strict_required: boolean
}

export function previewFromBuilder(meta: PreviewMeta, items: readonly BuilderItem[]): PublicRfi {
  const enabled = [...items].filter((i) => i.enabled).sort((a, b) => a.sort_order - b.sort_order)
  const sections: PublicRfiSection[] = []
  for (const item of enabled) {
    if (!sections.some((s) => s.key === item.section_key)) sections.push({ key: item.section_key, title: item.section_title })
  }
  const first = (name: string | null) => name?.trim().split(/\s+/)[0] || null
  return {
    title: meta.title,
    intro_message: meta.intro_message,
    from: { name: meta.from_name, first_name: first(meta.from_name) ?? 'Rob', phone: meta.from_phone, email: meta.from_email },
    recipient_first_name: first(meta.recipient_name),
    due_date: meta.due_date,
    status: 'open',
    strict_required: meta.strict_required,
    sections,
    returning: false,
    items: enabled.map(
      (item, index): PublicRfiItem => ({
        id: item.id ?? `preview-${index}-${item.key}`,
        key: item.key,
        section_key: item.section_key,
        label: item.label,
        help_text: item.help_text,
        example_text: item.example_text,
        type: item.type,
        options: item.options,
        show_if: item.show_if,
        is_sensitive: item.is_sensitive,
        required: item.required,
        rework_note: null,
        review_status: 'pending',
        value: null,
        state: 'empty',
        help_note: null,
        files: [],
      })
    ),
  }
}
