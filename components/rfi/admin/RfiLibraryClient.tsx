'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Chip, OnOffSwitch, rfiFetch } from '@/components/rfi/admin/shared'
import { keyFromLabel } from '@/lib/rfi/logic'
import type { RfiItemType, RfiLibraryItem, RfiPreset, RfiPresetItem, RfiSection } from '@/lib/rfi/types'
import { ITEM_TYPE_LABEL, RFI_ITEM_TYPES } from '@/lib/rfi/types'

interface Library {
  sections: RfiSection[]
  items: RfiLibraryItem[]
  presets: RfiPreset[]
  presetItems: RfiPresetItem[]
}

/** Settings > RFI library: questions, wording, and which template switches each one on. */
export default function RfiLibraryClient({ initial }: { initial: Library }) {
  const router = useRouter()
  const [lib, setLib] = useState<Library>(initial)
  const [presetId, setPresetId] = useState<string>(initial.presets.find((p) => p.is_default)?.id ?? initial.presets[0]?.id ?? '')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const preset = lib.presets.find((p) => p.id === presetId) ?? null

  const switches = useMemo(() => {
    const m = new Map<string, RfiPresetItem>()
    for (const pi of lib.presetItems) if (pi.preset_id === presetId) m.set(pi.library_item_id, pi)
    return m
  }, [lib.presetItems, presetId])

  async function setSwitch(item: RfiLibraryItem, enabled: boolean, required: boolean) {
    const next = { preset_id: presetId, library_item_id: item.id, enabled, required: enabled && required }
    const before = lib.presetItems
    setLib((l) => ({ ...l, presetItems: [...l.presetItems.filter((p) => !(p.preset_id === presetId && p.library_item_id === item.id)), next] }))
    try {
      await rfiFetch(`/api/rfi/presets/${presetId}`, { method: 'PATCH', json: { items: [{ library_item_id: item.id, enabled, required: enabled && required }] } })
    } catch (error) {
      setLib((l) => ({ ...l, presetItems: before }))
      toast.error(error instanceof Error ? error.message : 'Could not save.')
    }
  }

  async function patchItem(item: RfiLibraryItem, patch: Partial<RfiLibraryItem>) {
    try {
      const { item: saved } = await rfiFetch<{ item: RfiLibraryItem }>(`/api/rfi/library/items/${item.id}`, { method: 'PATCH', json: patch })
      setLib((l) => ({ ...l, items: l.items.map((i) => (i.id === saved.id ? saved : i)) }))
      toast.success('Saved')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save.')
    }
  }

  async function patchPreset(patch: { name?: string; description?: string | null; is_default?: true }) {
    if (!preset) return
    try {
      await rfiFetch(`/api/rfi/presets/${preset.id}`, { method: 'PATCH', json: patch })
      setLib((l) => ({
        ...l,
        presets: l.presets.map((p) =>
          p.id === preset.id ? { ...p, ...patch, is_default: patch.is_default ? true : p.is_default } : patch.is_default ? { ...p, is_default: false } : p
        ),
      }))
      toast.success('Template saved')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the template.')
    }
  }

  async function deletePreset() {
    if (!preset || !window.confirm(`Delete the "${preset.name}" template? Requests made from it are not affected.`)) return
    try {
      await rfiFetch(`/api/rfi/presets/${preset.id}`, { method: 'DELETE' })
      const rest = lib.presets.filter((p) => p.id !== preset.id)
      setLib((l) => ({ ...l, presets: rest }))
      setPresetId(rest.find((p) => p.is_default)?.id ?? rest[0]?.id ?? '')
      toast.success('Template deleted')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete the template.')
    }
  }

  async function addItem(section: RfiSection, draft: { label: string; type: RfiItemType; help: string; choices: string[] }) {
    const taken = new Set(lib.items.map((i) => i.key))
    try {
      const { item } = await rfiFetch<{ item: RfiLibraryItem }>('/api/rfi/library', {
        method: 'POST',
        json: {
          section_id: section.id,
          key: keyFromLabel(draft.label, taken),
          label: draft.label.trim(),
          type: draft.type,
          help_text: draft.help.trim() || null,
          options: draft.choices.length ? { choices: draft.choices } : null,
        },
      })
      setLib((l) => ({ ...l, items: [...l.items, item] }))
      toast.success('Item added. Switch it on in the templates that need it.')
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the item.')
    }
  }

  const term = search.trim().toLowerCase()
  const onCount = lib.items.filter((i) => i.active && switches.get(i.id)?.enabled).length

  return (
    <div className="space-y-4">
      <div className="os-card flex flex-col gap-3 p-5">
        <p className="os-label">Templates</p>
        <div className="flex flex-wrap gap-2">
          {lib.presets.map((p) => (
            <Chip key={p.id} active={p.id === presetId} onClick={() => setPresetId(p.id)}>
              {p.name}
              {p.is_default ? ' (default)' : ''}
            </Chip>
          ))}
        </div>
        {preset ? <PresetEditor key={preset.id} preset={preset} onCount={onCount} onSave={patchPreset} onDelete={deletePreset} /> : null}
        <p className="text-xs text-[color:var(--text-3)]">New templates come from &quot;Save as template&quot; in the request builder.</p>
      </div>

      <input
        type="search"
        className="os-input w-full px-3 py-2 text-sm sm:w-80"
        placeholder="Search questions"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search questions"
      />

      {lib.sections.map((section) => {
        const items = lib.items
          .filter((i) => i.section_id === section.id)
          .filter((i) => !term || i.label.toLowerCase().includes(term) || i.key.includes(term))
          .sort((a, b) => a.sort_order - b.sort_order)
        if (term && items.length === 0) return null
        const isOpen = term ? true : Boolean(open[section.id])
        return (
          <section key={section.id} className="os-card overflow-hidden">
            <button
              type="button"
              aria-expanded={isOpen}
              className="flex w-full items-center gap-2 px-4 py-3 text-left"
              onClick={() => setOpen((o) => ({ ...o, [section.id]: !isOpen }))}
            >
              <span aria-hidden="true" className={`inline-block transition ${isOpen ? 'rotate-90' : ''}`}>
                ›
              </span>
              <span className="font-semibold text-[color:var(--text)]">{section.title}</span>
              <span className="text-xs text-[color:var(--text-3)]">{items.length} questions</span>
            </button>
            {isOpen ? (
              <ul className="border-t border-[color:var(--border)]">
                {items.map((item) => (
                  <LibraryRow
                    key={item.id}
                    item={item}
                    presetName={preset?.name ?? ''}
                    sw={switches.get(item.id) ?? null}
                    onSwitch={(enabled, required) => void setSwitch(item, enabled, required)}
                    onPatch={(patch) => void patchItem(item, patch)}
                  />
                ))}
                <li className="px-4 py-3">
                  <AddItem onAdd={(draft) => void addItem(section, draft)} />
                </li>
              </ul>
            ) : null}
          </section>
        )
      })}
    </div>
  )
}

function PresetEditor({
  preset,
  onCount,
  onSave,
  onDelete,
}: {
  preset: RfiPreset
  onCount: number
  onSave: (patch: { name?: string; description?: string | null; is_default?: true }) => void
  onDelete: () => void
}) {
  const [name, setName] = useState(preset.name)
  const [description, setDescription] = useState(preset.description ?? '')
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end">
      <label className="flex flex-col">
        <span className="field-label">Name</span>
        <input className="os-input px-3 py-2 text-sm" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== preset.name && onSave({ name: name.trim() })} />
      </label>
      <label className="flex flex-col">
        <span className="field-label">Description</span>
        <input
          className="os-input px-3 py-2 text-sm"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => description !== (preset.description ?? '') && onSave({ description: description.trim() || null })}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-[color:var(--text-2)]">{onCount} on</span>
        {!preset.is_default ? (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSave({ is_default: true })}>
              Make default
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={onDelete}>
              Delete
            </button>
          </>
        ) : null}
      </div>
    </div>
  )
}

function LibraryRow({
  item,
  presetName,
  sw,
  onSwitch,
  onPatch,
}: {
  item: RfiLibraryItem
  presetName: string
  sw: RfiPresetItem | null
  onSwitch: (enabled: boolean, required: boolean) => void
  onPatch: (patch: Partial<RfiLibraryItem>) => void
}) {
  const [editing, setEditing] = useState(false)
  const [label, setLabel] = useState(item.label)
  const [help, setHelp] = useState(item.help_text ?? '')
  const [example, setExample] = useState(item.example_text ?? '')
  const enabled = Boolean(sw?.enabled)
  const required = Boolean(sw?.required)

  return (
    <li className={`border-b border-[color:var(--border)] px-4 py-2.5 last:border-b-0 ${item.active ? '' : 'bg-[var(--surface-2)]'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <OnOffSwitch checked={enabled} onChange={(v) => onSwitch(v, required)} label={`${item.label} in ${presetName}`} size="sm" disabled={!item.active} />
        <div className={`min-w-0 flex-1 ${item.active ? '' : 'opacity-60'}`}>
          <button type="button" className="block max-w-full truncate text-left text-sm text-[color:var(--text)] hover:underline" onClick={() => setEditing((e) => !e)}>
            {item.label}
          </button>
          <p className="text-xs text-[color:var(--text-3)]">
            {ITEM_TYPE_LABEL[item.type]}, key {item.key}
            {item.show_if ? `, shows when ${item.show_if.item} ${item.show_if.op} ${Array.isArray(item.show_if.value) ? item.show_if.value.join(' or ') : String(item.show_if.value)}` : ''}
            {item.active ? '' : ', retired'}
          </p>
        </div>
        <label className={`flex items-center gap-1.5 text-xs text-[color:var(--text-2)] ${enabled ? '' : 'opacity-50'}`}>
          <input type="checkbox" checked={required} disabled={!enabled} onChange={(e) => onSwitch(true, e.target.checked)} />
          Required
        </label>
      </div>
      {editing ? (
        <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="flex flex-col md:col-span-2">
            <span className="field-label">Question</span>
            <input className="os-input px-3 py-2 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Help text</span>
            <textarea className="os-textarea min-h-[70px] px-3 py-2 text-sm" value={help} onChange={(e) => setHelp(e.target.value)} />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Example</span>
            <textarea className="os-textarea min-h-[70px] px-3 py-2 text-sm" value={example} onChange={(e) => setExample(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!label.trim()}
              onClick={() => {
                onPatch({ label: label.trim(), help_text: help.trim() || null, example_text: example.trim() || null })
                setEditing(false)
              }}
            >
              Save
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPatch({ active: !item.active })}>
              {item.active ? 'Retire this question' : 'Bring it back'}
            </button>
            <button type="button" className="btn btn-text btn-sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </li>
  )
}

function AddItem({ onAdd }: { onAdd: (draft: { label: string; type: RfiItemType; help: string; choices: string[] }) => void }) {
  const [open, setOpen] = useState(false)
  const [label, setLabel] = useState('')
  const [type, setType] = useState<RfiItemType>('text')
  const [help, setHelp] = useState('')
  const [choices, setChoices] = useState('')
  const needsChoices = type === 'choice' || type === 'multichoice'

  if (!open)
    return (
      <button type="button" className="btn btn-text btn-sm" onClick={() => setOpen(true)}>
        + Add a question
      </button>
    )

  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
      <label className="flex flex-col">
        <span className="field-label">Question</span>
        <input className="os-input px-3 py-2 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} />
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
      <label className="flex flex-col">
        <span className="field-label">Help text</span>
        <input className="os-input px-3 py-2 text-sm" value={help} onChange={(e) => setHelp(e.target.value)} />
      </label>
      {needsChoices ? (
        <label className="flex flex-col">
          <span className="field-label">Choices, one per line</span>
          <textarea className="os-textarea min-h-[70px] px-3 py-2 text-sm" value={choices} onChange={(e) => setChoices(e.target.value)} />
        </label>
      ) : null}
      <div className="flex gap-2 md:col-span-2">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!label.trim()}
          onClick={() => {
            const list = needsChoices
              ? choices
                  .split(/\n|,/)
                  .map((c) => c.trim())
                  .filter(Boolean)
              : []
            if (needsChoices && list.length < 2) {
              toast.error('Add at least two choices.')
              return
            }
            onAdd({ label, type, help, choices: list })
            setLabel('')
            setHelp('')
            setChoices('')
            setOpen(false)
          }}
        >
          Add question
        </button>
        <button type="button" className="btn btn-text btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  )
}
