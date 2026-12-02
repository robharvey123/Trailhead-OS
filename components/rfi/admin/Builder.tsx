'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import Modal from '@/components/ui/Modal'
import { Chip, OnOffSwitch, rfiFetch } from '@/components/rfi/admin/shared'
import { dependencyIsOff, keyFromLabel } from '@/lib/rfi/logic'
import type { BuilderItem, RfiItemType, RfiPreset, RfiShowIf, ShowIfOp } from '@/lib/rfi/types'
import { ITEM_TYPE_LABEL, RFI_ITEM_TYPES } from '@/lib/rfi/types'

/**
 * The checklist builder, shared by /rfi/new and the tracker's Builder tab.
 * Pure state in, state out: the parent owns saving (autosave or create).
 */

export type BuilderSaveState = 'idle' | 'saving' | 'saved' | 'error'

interface SectionInfo {
  key: string
  title: string
}

const OP_LABEL: Record<ShowIfOp, string> = {
  eq: 'is',
  neq: 'is not',
  in: 'is one of',
  not_in: 'is none of',
  includes: 'includes',
  includes_any: 'includes any of',
}

function describeCondition(cond: RfiShowIf, items: readonly BuilderItem[]): string {
  const dep = items.find((i) => i.key === cond.item)
  const value = Array.isArray(cond.value) ? cond.value.join(' or ') : typeof cond.value === 'boolean' ? (cond.value ? 'Yes' : 'No') : cond.value
  return `Shows when "${dep?.label ?? cond.item}" ${OP_LABEL[cond.op]} ${value}`
}

export default function Builder({
  presets,
  presetKey,
  items,
  onChange,
  onPresetChange,
  live = false,
  saveState = 'idle',
  onPreview,
}: {
  presets: RfiPreset[]
  presetKey: string | null
  items: BuilderItem[]
  onChange: (items: BuilderItem[]) => void
  /** Load a preset's switches. The parent confirms and fetches. */
  onPresetChange: (key: string) => void
  live?: boolean
  saveState?: BuilderSaveState
  onPreview: () => void
}) {
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [adding, setAdding] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [templateOpen, setTemplateOpen] = useState(false)

  const sections = useMemo(() => {
    const list: SectionInfo[] = []
    for (const item of [...items].sort((a, b) => a.sort_order - b.sort_order)) {
      if (!list.some((s) => s.key === item.section_key)) list.push({ key: item.section_key, title: item.section_title })
    }
    return list
  }, [items])

  const counts = useMemo(() => {
    const on = items.filter((i) => i.enabled)
    return { on: on.length, total: items.length, required: on.filter((i) => i.required).length }
  }, [items])

  const term = search.trim().toLowerCase()
  const matches = (item: BuilderItem) =>
    !term || item.label.toLowerCase().includes(term) || (item.help_text ?? '').toLowerCase().includes(term) || item.key.includes(term)

  function patch(key: string, change: Partial<BuilderItem>) {
    onChange(items.map((i) => (i.key === key ? { ...i, ...change, required: change.enabled === false ? false : (change.required ?? i.required) } : i)))
  }

  function setSection(sectionKey: string, enabled: boolean) {
    onChange(items.map((i) => (i.section_key === sectionKey ? { ...i, enabled, required: enabled ? i.required : false } : i)))
  }

  function setAll(enabled: boolean) {
    onChange(items.map((i) => ({ ...i, enabled, required: enabled ? i.required : false })))
  }

  function move(key: string, dir: -1 | 1) {
    const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order)
    const idx = sorted.findIndex((i) => i.key === key)
    const item = sorted[idx]
    let j = idx + dir
    while (j >= 0 && j < sorted.length && sorted[j].section_key !== item.section_key) j += dir
    if (j < 0 || j >= sorted.length) return
    const other = sorted[j]
    onChange(items.map((i) => (i.key === item.key ? { ...i, sort_order: other.sort_order } : i.key === other.key ? { ...i, sort_order: item.sort_order } : i)))
  }

  function remove(key: string) {
    const item = items.find((i) => i.key === key)
    if (!item) return
    if (item.has_answer) {
      patch(key, { enabled: false })
      toast.message('The client has answered this one, so it has been switched off instead.')
      return
    }
    onChange(items.filter((i) => i.key !== key).map((i) => (i.show_if?.item === key ? { ...i, show_if: null } : i)))
  }

  function addCustom(sectionKey: string, draft: CustomDraft) {
    const section = sections.find((s) => s.key === sectionKey)
    const taken = new Set(items.map((i) => i.key))
    const inSection = items.filter((i) => i.section_key === sectionKey)
    const maxOrder = Math.max(0, ...inSection.map((i) => i.sort_order))
    const next: BuilderItem = {
      id: null,
      library_item_id: null,
      section_key: sectionKey,
      section_title: section?.title ?? sectionKey,
      key: keyFromLabel(draft.label, taken),
      label: draft.label.trim(),
      help_text: draft.help_text.trim() || null,
      example_text: null,
      type: draft.type,
      options: draft.choices.length ? { choices: draft.choices } : draft.type === 'list' ? { item_type: 'text' } : null,
      show_if: draft.show_if,
      is_sensitive: draft.type === 'access',
      enabled: true,
      required: draft.required,
      sort_order: maxOrder + 1,
      is_custom: true,
    }
    // Keep sort orders unique by nudging everything after this section's end.
    const shifted = items.map((i) => (i.section_key !== sectionKey && i.sort_order > maxOrder ? { ...i, sort_order: i.sort_order + 1 } : i))
    onChange([...shifted, next])
    setAdding(null)
    toast.success('Custom item added')
  }

  const logicItems = useMemo(() => items.map((i) => ({ key: i.key, type: i.type, enabled: i.enabled, required: i.required, show_if: i.show_if })), [items])

  return (
    <div className="space-y-4">
      {live ? (
        <p role="status" className="rounded-card border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          This request is live. Changes appear for the client immediately.
        </p>
      ) : null}

      <div className="os-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-[220px] flex-col">
            <span className="field-label">Preset</span>
            <select className="os-select px-3 py-2 text-sm" value={presetKey ?? ''} onChange={(e) => onPresetChange(e.target.value)}>
              {presetKey === null ? <option value="">Custom</option> : null}
              {presets.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                  {p.is_default ? ' (default)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-[200px] flex-1 flex-col">
            <span className="field-label">Search items</span>
            <input className="os-input px-3 py-2 text-sm" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Logo, domain, photos..." />
          </label>
          <div className="flex items-center gap-2 text-sm text-[color:var(--text-2)]" aria-live="polite">
            <span>
              <strong className="text-[color:var(--text)]">{counts.on}</strong> of {counts.total} on, <strong className="text-[color:var(--text)]">{counts.required}</strong> required
            </span>
            <SaveTick state={saveState} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(true)}>
            Turn all on
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(false)}>
            Turn all off
          </button>
          {presetKey ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPresetChange(presetKey)}>
              Reset to preset
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onPreview}>
            Preview as client
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTemplateOpen(true)}>
            Save as template
          </button>
        </div>
      </div>

      {sections.map((section) => {
        const sectionItems = items.filter((i) => i.section_key === section.key).sort((a, b) => a.sort_order - b.sort_order)
        const shown = sectionItems.filter(matches)
        if (term && shown.length === 0) return null
        const onCount = sectionItems.filter((i) => i.enabled).length
        const isOpen = term ? true : Boolean(open[section.key])
        return (
          <section key={section.key} className="os-card overflow-hidden">
            <div className="flex items-center gap-3 px-4 py-3">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                aria-expanded={isOpen}
                onClick={() => setOpen((o) => ({ ...o, [section.key]: !isOpen }))}
              >
                <span aria-hidden="true" className={`inline-block transition ${isOpen ? 'rotate-90' : ''}`}>
                  ›
                </span>
                <span className="truncate font-semibold text-[color:var(--text)]">{section.title}</span>
                <span className="shrink-0 text-xs text-[color:var(--text-3)]">
                  {onCount} of {sectionItems.length} on
                </span>
              </button>
              <OnOffSwitch checked={onCount > 0} onChange={(v) => setSection(section.key, v)} label={`Whole section: ${section.title}`} />
            </div>
            {isOpen ? (
              <ul className="border-t border-[color:var(--border)]">
                {shown.map((item, idx) => {
                  const depOff = dependencyIsOff(logicItems.find((l) => l.key === item.key)!, logicItems)
                  return (
                    <ItemRow
                      key={item.key}
                      item={item}
                      items={items}
                      greyed={item.enabled && depOff}
                      first={idx === 0}
                      last={idx === shown.length - 1}
                      editing={editing === item.key}
                      onEdit={(v) => setEditing(v ? item.key : null)}
                      onPatch={(change) => patch(item.key, change)}
                      onMove={(dir) => move(item.key, dir)}
                      onRemove={() => remove(item.key)}
                    />
                  )
                })}
                <li className="px-4 py-3">
                  <button type="button" className="btn btn-text btn-sm" onClick={() => setAdding(section.key)}>
                    + Add custom item
                  </button>
                </li>
              </ul>
            ) : null}
          </section>
        )
      })}

      <CustomItemModal
        open={adding !== null}
        sectionTitle={sections.find((s) => s.key === adding)?.title ?? ''}
        items={items}
        onClose={() => setAdding(null)}
        onAdd={(draft) => adding && addCustom(adding, draft)}
      />
      <TemplateModal open={templateOpen} items={items} onClose={() => setTemplateOpen(false)} />
    </div>
  )
}

function SaveTick({ state }: { state: BuilderSaveState }) {
  if (state === 'saving') return <span className="text-xs text-[color:var(--text-3)]">Saving</span>
  if (state === 'saved')
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
        <span aria-hidden="true">✓</span> Saved
      </span>
    )
  if (state === 'error') return <span className="text-xs font-semibold text-red-700 dark:text-red-300">Not saved</span>
  return null
}

function ItemRow({
  item,
  items,
  greyed,
  first,
  last,
  editing,
  onEdit,
  onPatch,
  onMove,
  onRemove,
}: {
  item: BuilderItem
  items: BuilderItem[]
  greyed: boolean
  first: boolean
  last: boolean
  editing: boolean
  onEdit: (v: boolean) => void
  onPatch: (change: Partial<BuilderItem>) => void
  onMove: (dir: -1 | 1) => void
  onRemove: () => void
}) {
  const [menu, setMenu] = useState(false)
  const [label, setLabel] = useState(item.label)
  const [helpOpen, setHelpOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const reqId = useId()

  useEffect(() => {
    if (!menu) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menu])

  function commitLabel() {
    const next = label.trim()
    if (next && next !== item.label) onPatch({ label: next })
    else setLabel(item.label)
    onEdit(false)
  }

  const dim = !item.enabled || greyed
  return (
    <li className={`flex flex-col gap-1 border-b border-[color:var(--border)] px-4 py-2.5 last:border-b-0 ${dim ? 'bg-[var(--surface-2)]' : ''}`}>
      <div className="flex items-center gap-3">
        <OnOffSwitch checked={item.enabled} onChange={(v) => onPatch({ enabled: v })} label={`${item.label}: on or off`} size="sm" />
        <div className={`min-w-0 flex-1 ${dim ? 'opacity-60' : ''}`}>
          {editing ? (
            <input
              autoFocus
              className="os-input w-full px-2 py-1 text-sm"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onBlur={commitLabel}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitLabel()
                if (e.key === 'Escape') {
                  setLabel(item.label)
                  onEdit(false)
                }
              }}
              aria-label="Question wording"
            />
          ) : (
            <button type="button" className="block max-w-full truncate text-left text-sm text-[color:var(--text)] hover:underline" onClick={() => onEdit(true)} title="Click to edit the wording">
              {item.label}
            </button>
          )}
          <div className="flex flex-wrap gap-x-3 text-xs text-[color:var(--text-3)]">
            <span>{ITEM_TYPE_LABEL[item.type]}</span>
            {item.is_custom ? <span>Custom</span> : null}
            {item.has_answer ? <span className="text-emerald-700 dark:text-emerald-300">Answered</span> : null}
            {item.show_if ? <span>{describeCondition(item.show_if, items)}</span> : null}
          </div>
          {greyed ? <p className="text-xs font-medium text-amber-800 dark:text-amber-300">Hidden from the client: the item it depends on is off.</p> : null}
        </div>
        <label htmlFor={reqId} className={`flex shrink-0 items-center gap-1.5 text-xs text-[color:var(--text-2)] ${item.enabled ? '' : 'opacity-50'}`}>
          <input id={reqId} type="checkbox" checked={item.required} disabled={!item.enabled} onChange={(e) => onPatch({ required: e.target.checked })} />
          Required
        </label>
        <div className="relative" ref={menuRef}>
          <button type="button" aria-haspopup="menu" aria-expanded={menu} aria-label={`More for ${item.label}`} className="btn btn-text btn-sm" onClick={() => setMenu((m) => !m)}>
            ⋮
          </button>
          {menu ? (
            <div role="menu" className="absolute right-0 z-20 mt-1 w-48 rounded-card border border-[color:var(--border)] bg-[var(--bg)] p-1 text-sm shadow-lg">
              {[
                { label: 'Edit wording', run: () => onEdit(true) },
                { label: 'Edit help text', run: () => setHelpOpen(true) },
                ...(first ? [] : [{ label: 'Move up', run: () => onMove(-1) }]),
                ...(last ? [] : [{ label: 'Move down', run: () => onMove(1) }]),
                ...(item.is_custom ? [{ label: item.has_answer ? 'Switch off (answered)' : 'Delete', run: onRemove }] : []),
              ].map((entry) => (
                <button
                  key={entry.label}
                  type="button"
                  role="menuitem"
                  className="block w-full rounded px-3 py-2 text-left hover:bg-[var(--surface-2)]"
                  onClick={() => {
                    setMenu(false)
                    entry.run()
                  }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {helpOpen ? (
        <HelpEditor
          initial={item.help_text ?? ''}
          onCancel={() => setHelpOpen(false)}
          onSave={(text) => {
            onPatch({ help_text: text.trim() || null })
            setHelpOpen(false)
          }}
        />
      ) : null}
    </li>
  )
}

function HelpEditor({ initial, onSave, onCancel }: { initial: string; onSave: (t: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial)
  return (
    <div className="ml-14 flex flex-col gap-2">
      <textarea className="os-textarea min-h-[70px] px-3 py-2 text-sm" value={text} onChange={(e) => setText(e.target.value)} aria-label="Help text the client sees" />
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onSave(text)}>
          Save help text
        </button>
        <button type="button" className="btn btn-text btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Custom item with a show_if builder                                  */
/* ------------------------------------------------------------------ */

interface CustomDraft {
  label: string
  type: RfiItemType
  help_text: string
  required: boolean
  choices: string[]
  show_if: RfiShowIf | null
}

const CHOICE_TYPES = new Set<RfiItemType>(['choice', 'multichoice'])

function CustomItemModal({
  open,
  sectionTitle,
  items,
  onClose,
  onAdd,
}: {
  open: boolean
  sectionTitle: string
  items: BuilderItem[]
  onClose: () => void
  onAdd: (draft: CustomDraft) => void
}) {
  const [label, setLabel] = useState('')
  const [type, setType] = useState<RfiItemType>('text')
  const [help, setHelp] = useState('')
  const [required, setRequired] = useState(false)
  const [choices, setChoices] = useState('')
  const [useCondition, setUseCondition] = useState(false)
  const [depKey, setDepKey] = useState('')
  const [op, setOp] = useState<ShowIfOp>('eq')
  const [condValue, setCondValue] = useState<string[]>([])

  const candidates = items.filter((i) => ['yesno', 'choice', 'multichoice'].includes(i.type))
  const dep = candidates.find((i) => i.key === depKey)
  const depChoices = dep?.type === 'yesno' ? ['Yes', 'No'] : (dep?.options?.choices ?? [])
  const ops: ShowIfOp[] = dep?.type === 'multichoice' ? ['includes', 'includes_any'] : dep?.type === 'yesno' ? ['eq', 'neq'] : ['eq', 'neq', 'in', 'not_in']
  const multiValue = op === 'in' || op === 'not_in' || op === 'includes_any'

  function reset() {
    setLabel('')
    setType('text')
    setHelp('')
    setRequired(false)
    setChoices('')
    setUseCondition(false)
    setDepKey('')
    setOp('eq')
    setCondValue([])
  }

  function submit() {
    if (!label.trim()) {
      toast.error('Add the question wording first.')
      return
    }
    let show_if: RfiShowIf | null = null
    if (useCondition) {
      if (!dep || condValue.length === 0) {
        toast.error('Pick the item and the answer that shows this one.')
        return
      }
      const value: RfiShowIf['value'] =
        dep.type === 'yesno' ? condValue[0] === 'Yes' : multiValue ? condValue : condValue[0]
      show_if = { item: dep.key, op, value }
    }
    const list = CHOICE_TYPES.has(type)
      ? choices
          .split(/\n|,/)
          .map((c) => c.trim())
          .filter(Boolean)
      : []
    if (CHOICE_TYPES.has(type) && list.length < 2) {
      toast.error('Add at least two choices, one per line.')
      return
    }
    onAdd({ label, type, help_text: help, required, choices: list, show_if })
    reset()
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        reset()
        onClose()
      }}
      title={`Add a custom item to ${sectionTitle}`}
      panelClassName="max-w-lg"
    >
      <div className="flex flex-col gap-3 p-1">
        <label className="flex flex-col">
          <span className="field-label">Question</span>
          <input className="os-input px-3 py-2 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="What should we ask?" />
        </label>
        <label className="flex flex-col">
          <span className="field-label">Answer type</span>
          <select className="os-select px-3 py-2 text-sm" value={type} onChange={(e) => setType(e.target.value as RfiItemType)}>
            {RFI_ITEM_TYPES.map((t) => (
              <option key={t} value={t}>
                {ITEM_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        {CHOICE_TYPES.has(type) ? (
          <label className="flex flex-col">
            <span className="field-label">Choices, one per line</span>
            <textarea className="os-textarea min-h-[90px] px-3 py-2 text-sm" value={choices} onChange={(e) => setChoices(e.target.value)} />
          </label>
        ) : null}
        <label className="flex flex-col">
          <span className="field-label">Help text (optional)</span>
          <textarea className="os-textarea min-h-[60px] px-3 py-2 text-sm" value={help} onChange={(e) => setHelp(e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          Required
        </label>

        <fieldset className="rounded-card border border-[color:var(--border)] p-3">
          <legend className="px-1 text-sm font-semibold">Only show this when</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={useCondition} onChange={(e) => setUseCondition(e.target.checked)} />
            Show it only for a certain answer
          </label>
          {useCondition ? (
            <div className="mt-2 flex flex-col gap-2">
              <select
                className="os-select px-3 py-2 text-sm"
                value={depKey}
                onChange={(e) => {
                  setDepKey(e.target.value)
                  setCondValue([])
                  const next = candidates.find((i) => i.key === e.target.value)
                  setOp(next?.type === 'multichoice' ? 'includes' : 'eq')
                }}
                aria-label="The item it depends on"
              >
                <option value="">Pick an item</option>
                {candidates.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </select>
              {dep ? (
                <>
                  <select className="os-select px-3 py-2 text-sm" value={op} onChange={(e) => setOp(e.target.value as ShowIfOp)} aria-label="Condition">
                    {ops.map((o) => (
                      <option key={o} value={o}>
                        {OP_LABEL[o]}
                      </option>
                    ))}
                  </select>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Answer">
                    {depChoices.map((c) => (
                      <Chip
                        key={c}
                        active={condValue.includes(c)}
                        onClick={() => setCondValue((v) => (multiValue ? (v.includes(c) ? v.filter((x) => x !== c) : [...v, c]) : [c]))}
                      >
                        {c}
                      </Chip>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </fieldset>

        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={submit}>
            Add item
          </button>
        </div>
      </div>
    </Modal>
  )
}

function TemplateModal({ open, items, onClose }: { open: boolean; items: BuilderItem[]; onClose: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)

  async function save() {
    if (!name.trim()) {
      toast.error('Give the template a name.')
      return
    }
    setSaving(true)
    try {
      await rfiFetch('/api/rfi/presets', { method: 'POST', json: { name: name.trim(), description: description.trim() || null, items } })
      toast.success('Template saved. It is now in the preset list.')
      setName('')
      setDescription('')
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the template.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Save as template" panelClassName="max-w-md">
      <div className="flex flex-col gap-3 p-1">
        <p className="text-sm text-[color:var(--text-2)]">Saves which items are on and required as a new preset. Custom items join the library.</p>
        <label className="flex flex-col">
          <span className="field-label">Name</span>
          <input className="os-input px-3 py-2 text-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="E-commerce site" />
        </label>
        <label className="flex flex-col">
          <span className="field-label">Description (optional)</span>
          <input className="os-input px-3 py-2 text-sm" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-text" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving' : 'Save template'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
