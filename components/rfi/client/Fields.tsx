'use client'

import { useId, useState } from 'react'
import {
  emailLooksOdd,
  isHexColour,
  phoneLooksOdd,
  postcodeLooksOdd,
  urlLooksOdd,
} from '@/lib/rfi/logic'
import type {
  AccessValue,
  AddressValue,
  ChoiceValue,
  ColoursValue,
  ContactValue,
  DateValue,
  ListValue,
  MultiChoiceValue,
  RfiItemOptions,
  RfiItemType,
  RfiValue,
} from '@/lib/rfi/types'

/**
 * One input per item type, built for a thumb on a phone: 18px type, 48px
 * targets, the right keyboard for each field, and warnings that never block.
 *
 * `onChange(value, commit)`: commit false while typing (saved after a second
 * idle), true for taps and blur (saved at once).
 */
export type FieldChange = (value: RfiValue, commit: boolean) => void

const INPUT =
  'block w-full min-h-12 rounded-xl border-2 border-slate-300 bg-white px-4 py-3 text-[18px] text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none focus:ring-4 focus:ring-sky-200'
const SMALL_LABEL = 'mb-1 block text-[16px] font-semibold text-slate-700'

function Warn({ show, children }: { show: boolean; children: React.ReactNode }) {
  if (!show) return null
  return <p className="mt-2 text-[16px] text-amber-800">{children}</p>
}

function TextLike({
  type,
  value,
  onChange,
  labelledBy,
}: {
  type: 'text' | 'longtext' | 'email' | 'phone' | 'url'
  value: string
  onChange: FieldChange
  labelledBy: string
}) {
  const [touched, setTouched] = useState(false)
  if (type === 'longtext') {
    return (
      <textarea
        aria-labelledby={labelledBy}
        className={`${INPUT} min-h-36 leading-normal`}
        value={value}
        rows={5}
        onChange={(e) => onChange(e.target.value, false)}
        onBlur={() => onChange(value, true)}
      />
    )
  }
  const attrs = {
    text: { type: 'text', inputMode: 'text' as const, autoComplete: 'off' },
    email: { type: 'email', inputMode: 'email' as const, autoComplete: 'email' },
    phone: { type: 'tel', inputMode: 'tel' as const, autoComplete: 'tel' },
    url: { type: 'url', inputMode: 'url' as const, autoComplete: 'url' },
  }[type]
  const odd =
    touched &&
    ((type === 'email' && emailLooksOdd(value)) || (type === 'phone' && phoneLooksOdd(value)) || (type === 'url' && urlLooksOdd(value)))
  return (
    <>
      <input
        aria-labelledby={labelledBy}
        className={INPUT}
        {...attrs}
        value={value}
        onChange={(e) => onChange(e.target.value, false)}
        onBlur={() => {
          setTouched(true)
          onChange(value, true)
        }}
      />
      <Warn show={odd}>
        {type === 'email'
          ? 'That email address looks unusual. Check it, but it will still save.'
          : type === 'phone'
            ? 'That number looks unusual. Check it, but it will still save.'
            : 'That web address looks unusual. Check it, but it will still save.'}
      </Warn>
    </>
  )
}

function OptionCard({
  checked,
  multi,
  label,
  onSelect,
}: {
  checked: boolean
  multi: boolean
  label: string
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={checked}
      onClick={onSelect}
      className={`flex min-h-14 w-full items-center gap-3 rounded-xl border-2 px-4 py-3 text-left text-[18px] transition-colors motion-reduce:transition-none focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300 ${
        checked ? 'border-sky-700 bg-sky-50 font-semibold text-slate-900' : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400'
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex h-6 w-6 shrink-0 items-center justify-center border-2 ${multi ? 'rounded-md' : 'rounded-full'} ${
          checked ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-400 bg-white'
        }`}
      >
        {checked ? '✓' : ''}
      </span>
      <span>{label}</span>
    </button>
  )
}

function detailWanted(options: RfiItemOptions | null, picked: string[]): boolean {
  const on = new Set([...(options?.detail_on ?? []), 'Other'])
  return picked.some((p) => on.has(p))
}

function Choice({ options, value, onChange, labelledBy }: { options: RfiItemOptions | null; value: ChoiceValue | null; onChange: FieldChange; labelledBy: string }) {
  const choice = value?.choice ?? null
  const detail = value?.detail ?? ''
  const showDetail = choice ? detailWanted(options, [choice]) : false
  return (
    <div>
      <div role="radiogroup" aria-labelledby={labelledBy} className="grid gap-2">
        {(options?.choices ?? []).map((c) => (
          <OptionCard key={c} checked={choice === c} multi={false} label={c} onSelect={() => onChange({ choice: c, detail }, true)} />
        ))}
      </div>
      {showDetail ? (
        <div className="mt-3">
          <label className={SMALL_LABEL}>{choice === 'Other' ? 'Tell us more' : options?.detail_label ?? 'Tell us more'}</label>
          <input
            className={INPUT}
            value={detail}
            onChange={(e) => onChange({ choice, detail: e.target.value }, false)}
            onBlur={() => onChange({ choice, detail }, true)}
          />
        </div>
      ) : null}
    </div>
  )
}

function MultiChoice({ options, value, onChange, labelledBy }: { options: RfiItemOptions | null; value: MultiChoiceValue | null; onChange: FieldChange; labelledBy: string }) {
  const picked = value?.choices ?? []
  const detail = value?.detail ?? ''
  const toggle = (c: string) => {
    const next = picked.includes(c) ? picked.filter((p) => p !== c) : [...picked, c]
    onChange({ choices: next, detail }, true)
  }
  return (
    <div>
      <div role="group" aria-labelledby={labelledBy} className="grid gap-2 sm:grid-cols-2">
        {(options?.choices ?? []).map((c) => (
          <OptionCard key={c} checked={picked.includes(c)} multi label={c} onSelect={() => toggle(c)} />
        ))}
      </div>
      {detailWanted(options, picked) ? (
        <div className="mt-3">
          <label className={SMALL_LABEL}>Tell us more</label>
          <input
            className={INPUT}
            value={detail}
            onChange={(e) => onChange({ choices: picked, detail: e.target.value }, false)}
            onBlur={() => onChange({ choices: picked, detail }, true)}
          />
        </div>
      ) : null}
    </div>
  )
}

function YesNo({ value, onChange, labelledBy }: { value: boolean | null; onChange: FieldChange; labelledBy: string }) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid grid-cols-2 gap-3">
      {[
        { v: true, label: 'Yes' },
        { v: false, label: 'No' },
      ].map((o) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v, true)}
          className={`min-h-14 rounded-xl border-2 text-[20px] font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-sky-300 ${
            value === o.v ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 bg-white text-slate-900 hover:border-slate-400'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function DateField({ options, value, onChange, labelledBy }: { options: RfiItemOptions | null; value: DateValue | null; onChange: FieldChange; labelledBy: string }) {
  const date = value?.date ?? null
  const none = Boolean(value?.no_fixed_date)
  const id = useId()
  return (
    <div className="space-y-3">
      <input
        aria-labelledby={labelledBy}
        type="date"
        className={INPUT}
        value={date ?? ''}
        disabled={none}
        onChange={(e) => onChange({ date: e.target.value || null, no_fixed_date: false }, true)}
      />
      {options?.allow_no_date !== false ? (
        <label htmlFor={id} className="flex min-h-12 cursor-pointer items-center gap-3 text-[18px]">
          <input
            id={id}
            type="checkbox"
            className="h-6 w-6 accent-sky-700"
            checked={none}
            onChange={(e) => onChange({ date: e.target.checked ? null : date, no_fixed_date: e.target.checked }, true)}
          />
          No fixed date
        </label>
      ) : null}
    </div>
  )
}

function Colours({ value, onChange }: { value: ColoursValue | null; onChange: FieldChange }) {
  const colours = value?.colours ?? []
  const notSure = Boolean(value?.not_sure)
  const set = (next: string[], commit: boolean, ns = notSure) => onChange({ colours: next, not_sure: ns }, commit)
  return (
    <div className="space-y-3">
      {colours.map((c, i) => (
        <div key={i} className="flex items-center gap-3">
          <input
            type="color"
            aria-label={`Colour ${i + 1}`}
            className="h-12 w-16 shrink-0 cursor-pointer rounded-lg border-2 border-slate-300 bg-white"
            value={isHexColour(c) && c.length === 7 ? c : '#000000'}
            onChange={(e) => set(colours.map((x, j) => (j === i ? e.target.value : x)), true)}
          />
          <input
            aria-label={`Colour ${i + 1} code`}
            className={INPUT}
            value={c}
            placeholder="#1A73E8"
            onChange={(e) => set(colours.map((x, j) => (j === i ? e.target.value : x)), false)}
            onBlur={() => set(colours, true)}
          />
          <button
            type="button"
            onClick={() => set(colours.filter((_, j) => j !== i), true)}
            className="min-h-12 shrink-0 rounded-xl border-2 border-slate-300 px-3 text-[16px] font-semibold text-slate-700"
            aria-label={`Remove colour ${i + 1}`}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-3">
        {colours.length < 6 ? (
          <button
            type="button"
            onClick={() => set([...colours, '#0EA5E9'], true, false)}
            className="min-h-12 rounded-xl border-2 border-sky-700 px-4 text-[18px] font-semibold text-sky-800"
          >
            Add a colour
          </button>
        ) : null}
        <button
          type="button"
          aria-pressed={notSure}
          onClick={() => set(colours, true, !notSure)}
          className={`min-h-12 rounded-xl border-2 px-4 text-[18px] font-semibold ${notSure ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300 text-slate-800'}`}
        >
          Not sure
        </button>
      </div>
    </div>
  )
}

function Group<T extends object>({
  fields,
  value,
  onChange,
}: {
  fields: Array<{ key: keyof T & string; label: string; type?: string; inputMode?: 'text' | 'email' | 'tel'; autoComplete?: string; warn?: (v: string) => string | null }>
  value: T
  onChange: (v: T, commit: boolean) => void
}) {
  const base = useId()
  return (
    <div className="space-y-3">
      {fields.map((f) => {
        const v = String((value as Record<string, unknown>)[f.key] ?? '')
        const warning = f.warn?.(v) ?? null
        return (
          <div key={f.key}>
            <label htmlFor={`${base}-${f.key}`} className={SMALL_LABEL}>
              {f.label}
            </label>
            <input
              id={`${base}-${f.key}`}
              className={INPUT}
              type={f.type ?? 'text'}
              inputMode={f.inputMode}
              autoComplete={f.autoComplete ?? 'off'}
              value={v}
              onChange={(e) => onChange({ ...value, [f.key]: e.target.value }, false)}
              onBlur={() => onChange(value, true)}
            />
            <Warn show={Boolean(warning)}>{warning}</Warn>
          </div>
        )
      })}
    </div>
  )
}

function ListField({ options, value, onChange }: { options: RfiItemOptions | null; value: ListValue | null; onChange: FieldChange }) {
  const rows = value?.rows?.length ? value.rows : [{ text: '' }]
  const isUrl = options?.item_type === 'url'
  const set = (next: ListValue['rows'], commit: boolean) => onChange({ rows: next }, commit)
  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center gap-2">
            <input
              aria-label={`${isUrl ? 'Web address' : 'Line'} ${i + 1}`}
              className={INPUT}
              type={isUrl ? 'url' : 'text'}
              inputMode={isUrl ? 'url' : 'text'}
              placeholder={isUrl ? 'https://' : ''}
              value={row.text}
              onChange={(e) => set(rows.map((r, j) => (j === i ? { ...r, text: e.target.value } : r)), false)}
              onBlur={() => set(rows, true)}
            />
            {rows.length > 1 ? (
              <button
                type="button"
                onClick={() => set(rows.filter((_, j) => j !== i), true)}
                className="min-h-12 shrink-0 rounded-xl border-2 border-slate-300 bg-white px-3 text-[16px] font-semibold text-slate-700"
                aria-label={`Remove line ${i + 1}`}
              >
                Remove
              </button>
            ) : null}
          </div>
          {options?.with_note ? (
            <input
              aria-label={`What you like about it ${i + 1}`}
              className={INPUT}
              placeholder="What do you like about it? (optional)"
              value={row.note ?? ''}
              onChange={(e) => set(rows.map((r, j) => (j === i ? { ...r, note: e.target.value } : r)), false)}
              onBlur={() => set(rows, true)}
            />
          ) : null}
        </div>
      ))}
      {rows.length < 50 ? (
        <button
          type="button"
          onClick={() => set([...rows, { text: '' }], true)}
          className="min-h-12 rounded-xl border-2 border-sky-700 px-4 text-[18px] font-semibold text-sky-800"
        >
          Add another
        </button>
      ) : null}
    </div>
  )
}

export function AccessBanner() {
  return (
    <p role="note" className="mb-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-[17px] font-medium text-amber-950">
      Please do not type passwords here. Rob will tell you the safest way to share access, usually by adding him as a user.
    </p>
  )
}

export function FieldInput({
  type,
  options,
  value,
  onChange,
  labelledBy,
}: {
  type: RfiItemType
  options: RfiItemOptions | null
  value: RfiValue
  onChange: FieldChange
  labelledBy: string
}) {
  switch (type) {
    case 'text':
    case 'longtext':
    case 'email':
    case 'phone':
    case 'url':
      return <TextLike type={type} value={typeof value === 'string' ? value : ''} onChange={onChange} labelledBy={labelledBy} />
    case 'choice':
      return <Choice options={options} value={(value as ChoiceValue | null) ?? null} onChange={onChange} labelledBy={labelledBy} />
    case 'multichoice':
      return <MultiChoice options={options} value={(value as MultiChoiceValue | null) ?? null} onChange={onChange} labelledBy={labelledBy} />
    case 'yesno':
      return <YesNo value={typeof value === 'boolean' ? value : null} onChange={onChange} labelledBy={labelledBy} />
    case 'date':
      return <DateField options={options} value={(value as DateValue | null) ?? null} onChange={onChange} labelledBy={labelledBy} />
    case 'colours':
      return <Colours value={(value as ColoursValue | null) ?? null} onChange={onChange} />
    case 'contact':
      return (
        <Group<ContactValue>
          value={(value as ContactValue | null) ?? {}}
          onChange={(v, c) => onChange(v, c)}
          fields={[
            { key: 'name', label: 'Name', autoComplete: 'name' },
            { key: 'email', label: 'Email', type: 'email', inputMode: 'email', autoComplete: 'email', warn: (v) => (emailLooksOdd(v) ? 'That email address looks unusual. It will still save.' : null) },
            { key: 'phone', label: 'Phone', type: 'tel', inputMode: 'tel', autoComplete: 'tel', warn: (v) => (phoneLooksOdd(v) ? 'That number looks unusual. It will still save.' : null) },
          ]}
        />
      )
    case 'address':
      return (
        <Group<AddressValue>
          value={(value as AddressValue | null) ?? {}}
          onChange={(v, c) => onChange(v, c)}
          fields={[
            { key: 'line1', label: 'Address line 1', autoComplete: 'address-line1' },
            { key: 'line2', label: 'Address line 2 (optional)', autoComplete: 'address-line2' },
            { key: 'town', label: 'Town or city', autoComplete: 'address-level2' },
            { key: 'postcode', label: 'Postcode', autoComplete: 'postal-code', warn: (v) => (postcodeLooksOdd(v) ? 'That postcode looks unusual. It will still save.' : null) },
          ]}
        />
      )
    case 'list':
      return <ListField options={options} value={(value as ListValue | null) ?? null} onChange={onChange} />
    case 'access':
      return (
        <Group<AccessValue>
          value={(value as AccessValue | null) ?? {}}
          onChange={(v, c) => onChange(v, c)}
          fields={[
            { key: 'service', label: 'Which service? (for example GoDaddy)' },
            { key: 'holder', label: 'Who holds the login? (their name)' },
            { key: 'note', label: 'Anything else we should know? (no passwords)' },
          ]}
        />
      )
    default:
      return null
  }
}
