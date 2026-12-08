'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import EntityCombobox from '@/components/os/EntityCombobox'
import Builder from '@/components/rfi/admin/Builder'
import PreviewOverlay from '@/components/rfi/admin/PreviewOverlay'
import { copyText, rfiAction, rfiFetch, sendViaWhatsApp } from '@/components/rfi/admin/shared'
import { DEFAULT_FROM, defaultIntro } from '@/lib/rfi/defaults'
import { previewFromBuilder } from '@/lib/rfi/preview'
import type { PublicRfi } from '@/lib/rfi/public'
import type { BuilderItem, RfiPreset, RfiRequest } from '@/lib/rfi/types'

interface Linked {
  id: string
  name: string
}

const STEPS = ['Who', 'Checklist', 'Message and send'] as const

export default function NewRfiClient({
  presets,
  initialPresetKey,
  initialItems,
  account: initialAccount,
  engagement: initialEngagement,
  project: initialProject,
}: {
  presets: RfiPreset[]
  initialPresetKey: string | null
  initialItems: BuilderItem[]
  account: Linked | null
  engagement: Linked | null
  project: Linked | null
}) {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [account, setAccount] = useState<Linked | null>(initialAccount)
  const [engagement, setEngagement] = useState<Linked | null>(initialEngagement)
  const [project, setProject] = useState<Linked | null>(initialProject)
  const [title, setTitle] = useState('')
  const [clientName, setClientName] = useState('')
  const [recipientName, setRecipientName] = useState('')
  const [recipientEmail, setRecipientEmail] = useState('')
  const [recipientPhone, setRecipientPhone] = useState('')
  const whatsappFirst = Boolean(recipientPhone.trim()) && !recipientEmail.trim()
  const [approverName, setApproverName] = useState('')
  const [approverEmail, setApproverEmail] = useState('')
  const [dueDate, setDueDate] = useState('')

  const [presetKey, setPresetKey] = useState<string | null>(initialPresetKey)
  const [items, setItems] = useState<BuilderItem[]>(initialItems)
  const [loadingPreset, setLoadingPreset] = useState(false)

  const [fromName, setFromName] = useState<string>(DEFAULT_FROM.name)
  const [fromEmail, setFromEmail] = useState<string>(DEFAULT_FROM.email)
  const [fromPhone, setFromPhone] = useState<string>(DEFAULT_FROM.phone)
  const [intro, setIntro] = useState<string | null>(null)
  const [reminders, setReminders] = useState(true)
  const [reminderDays, setReminderDays] = useState(3)
  const [strict, setStrict] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<PublicRfi | null>(null)

  const who = account?.name ?? (clientName.trim() || recipientName.trim())
  const effectiveTitle = title.trim() || (who ? `Website information request: ${who}` : 'Website information request')
  const hasWho = Boolean(account || clientName.trim() || recipientName.trim())
  const WHO_MESSAGE = 'Pick or create an account, or type the business or client name.'
  const effectiveIntro = intro ?? defaultIntro(recipientName)

  const counts = useMemo(() => ({ on: items.filter((i) => i.enabled).length, required: items.filter((i) => i.enabled && i.required).length }), [items])

  async function loadPreset(key: string) {
    if (!key) return
    if (items.some((i) => i.is_custom) && !window.confirm('Loading a preset removes your custom items and resets every switch. Carry on?')) return
    setLoadingPreset(true)
    try {
      const data = await rfiFetch<{ builder_items: BuilderItem[] }>(`/api/rfi/library?preset=${encodeURIComponent(key)}`)
      setItems(data.builder_items)
      setPresetKey(key)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load that preset.')
    } finally {
      setLoadingPreset(false)
    }
  }

  function openPreview() {
    setPreview(
      previewFromBuilder(
        {
          title: effectiveTitle,
          intro_message: effectiveIntro,
          from_name: fromName,
          from_phone: fromPhone,
          from_email: fromEmail,
          recipient_name: recipientName || null,
          due_date: dueDate || null,
          strict_required: strict,
        },
        items
      )
    )
  }

  function next() {
    if (step === 0 && !hasWho) {
      toast.error(WHO_MESSAGE)
      return
    }
    if (step === 1 && counts.on === 0) {
      toast.error('Switch on at least one item.')
      return
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1))
  }

  async function create(mode: 'draft' | 'link' | 'email' | 'whatsapp') {
    if (!hasWho) {
      setStep(0)
      toast.error(WHO_MESSAGE)
      return
    }
    if (mode === 'email' && !recipientEmail.trim()) {
      toast.error('Add the recipient email address on the first step.')
      return
    }
    setBusy(mode)
    // Opened inside the click so the browser does not block it as a pop-up.
    const waWindow = mode === 'whatsapp' ? window.open('', '_blank') : undefined
    try {
      const { request } = await rfiFetch<{ request: RfiRequest }>('/api/rfi', {
        method: 'POST',
        json: {
          account_id: account?.id ?? null,
          client_name: account ? null : clientName.trim() || null,
          engagement_id: engagement?.id ?? null,
          project_id: project?.id ?? null,
          title: effectiveTitle,
          preset_key: presetKey ?? undefined,
          recipient_name: recipientName.trim() || null,
          recipient_email: recipientEmail.trim() || null,
          recipient_phone: recipientPhone.trim() || null,
          approver_name: approverName.trim() || null,
          approver_email: approverEmail.trim() || null,
          intro_message: effectiveIntro,
          due_date: dueDate || null,
          reminders_enabled: reminders,
          reminder_after_days: reminderDays,
          strict_required: strict,
          from_name: fromName.trim(),
          from_email: fromEmail.trim(),
          from_phone: fromPhone.trim(),
          items,
        },
      })
      if (mode === 'link') {
        const { link } = await rfiAction<{ link: { url: string } }>(request.id, 'create_link')
        await copyText(link.url, 'Link created and copied')
      } else if (mode === 'email') {
        const result = await rfiAction<{ sent: boolean; mailto: string | null; error?: string }>(request.id, 'send_email')
        if (result.sent) toast.success(`Emailed to ${recipientEmail.trim()}`)
        else if (result.mailto) {
          window.location.href = result.mailto
          toast.message('Email is not set up here, so your mail app has opened with the message ready.')
        }
      } else if (mode === 'whatsapp') {
        await sendViaWhatsApp(request.id, waWindow ?? null)
        toast.success('WhatsApp opened with the message ready. Press send there.')
      } else {
        toast.success('Saved as a draft')
      }
      router.push(`/rfi/${request.id}`)
      router.refresh()
    } catch (error) {
      waWindow?.close()
      toast.error(error instanceof Error ? error.message : 'Could not create the request.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button
              type="button"
              onClick={() => (i <= step || hasWho ? setStep(i) : undefined)}
              aria-current={step === i ? 'step' : undefined}
              className={`rounded-pill border px-4 py-2 text-sm ${
                step === i
                  ? 'border-[color:var(--accent)] bg-[var(--accent-dim)] font-semibold text-[color:var(--accent-strong)]'
                  : 'border-[color:var(--border)] text-[color:var(--text-2)]'
              }`}
            >
              {i + 1}. {label}
            </button>
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <div className="os-card grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <EntityCombobox
              label="Account (optional)"
              entity="account"
              value={account?.id ?? ''}
              selectedLabel={account?.name}
              placeholder="Search, or type a new name to create it"
              clearable
              onChange={(o) => {
                setAccount(o.id ? { id: o.id, name: o.label } : null)
                setEngagement(null)
                setProject(null)
              }}
            />
            {!account ? (
              <label className="flex flex-col">
                <span className="field-label">Or business name, no account yet</span>
                <input
                  className="os-input px-3 py-2 text-sm"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="First contact? Type their business name"
                  autoComplete="off"
                />
                <span className="mt-1 text-xs text-[color:var(--text-3)]">You can link or create the account later from the request.</span>
              </label>
            ) : null}
          </div>
          <label className="flex flex-col">
            <span className="field-label">Title</span>
            <input className="os-input px-3 py-2 text-sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={effectiveTitle} />
          </label>
          <EntityCombobox
            label="Engagement (optional)"
            entity="engagement"
            value={engagement?.id ?? ''}
            selectedLabel={engagement?.name}
            filters={account ? { account_id: account.id } : undefined}
            clearable
            onChange={(o) => setEngagement(o.id ? { id: o.id, name: o.label } : null)}
          />
          <EntityCombobox
            label="Project (optional)"
            entity="project"
            value={project?.id ?? ''}
            selectedLabel={project?.name}
            filters={account ? { account_id: account.id } : undefined}
            clearable
            onChange={(o) => setProject(o.id ? { id: o.id, name: o.label } : null)}
          />
          <label className="flex flex-col">
            <span className="field-label">Client name</span>
            <input className="os-input px-3 py-2 text-sm" value={recipientName} onChange={(e) => setRecipientName(e.target.value)} autoComplete="off" />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Client email</span>
            <input className="os-input px-3 py-2 text-sm" type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} autoComplete="off" />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Client mobile (for WhatsApp)</span>
            <input
              className="os-input px-3 py-2 text-sm"
              type="tel"
              inputMode="tel"
              placeholder="07..."
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Approver name (optional)</span>
            <input className="os-input px-3 py-2 text-sm" value={approverName} onChange={(e) => setApproverName(e.target.value)} />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Approver email (optional)</span>
            <input className="os-input px-3 py-2 text-sm" type="email" value={approverEmail} onChange={(e) => setApproverEmail(e.target.value)} />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Due date (optional)</span>
            <input className="os-input px-3 py-2 text-sm" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </label>
        </div>
      ) : null}

      {step === 1 ? (
        <div aria-busy={loadingPreset}>
          <Builder presets={presets} presetKey={presetKey} items={items} onChange={setItems} onPresetChange={(k) => void loadPreset(k)} onPreview={openPreview} />
        </div>
      ) : null}

      {step === 2 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="os-card flex flex-col gap-3 p-5">
            <label className="flex flex-col">
              <span className="field-label">Message the client sees first</span>
              <textarea className="os-textarea min-h-[200px] px-3 py-2 text-sm" value={effectiveIntro} onChange={(e) => setIntro(e.target.value)} />
            </label>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="flex flex-col">
                <span className="field-label">From name</span>
                <input className="os-input px-3 py-2 text-sm" value={fromName} onChange={(e) => setFromName(e.target.value)} />
              </label>
              <label className="flex flex-col">
                <span className="field-label">From email</span>
                <input className="os-input px-3 py-2 text-sm" type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} />
              </label>
              <label className="flex flex-col">
                <span className="field-label">From phone</span>
                <input className="os-input px-3 py-2 text-sm" value={fromPhone} onChange={(e) => setFromPhone(e.target.value)} />
              </label>
            </div>
          </div>
          <div className="os-card flex flex-col gap-3 p-5 text-sm">
            <p className="text-[color:var(--text-2)]">
              <strong className="text-[color:var(--text)]">{counts.on}</strong> items on, <strong className="text-[color:var(--text)]">{counts.required}</strong> required.
            </p>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={reminders} onChange={(e) => setReminders(e.target.checked)} />
              Send reminders (up to 3)
            </label>
            {reminders ? (
              <label className="flex items-center gap-2">
                After
                <input
                  className="os-input w-16 px-2 py-1 text-sm"
                  type="number"
                  min={1}
                  max={60}
                  value={reminderDays}
                  onChange={(e) => setReminderDays(Math.max(1, Math.min(60, Number(e.target.value) || 3)))}
                />
                quiet days
              </label>
            ) : null}
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
              <span>Strict: the client cannot send until every required item is answered or marked as not available.</span>
            </label>
            <button type="button" className="btn btn-ghost" onClick={openPreview}>
              Preview as client
            </button>
            <div className="mt-2 flex flex-col gap-2">
              <button
                type="button"
                className={`btn ${whatsappFirst ? 'btn-ghost' : 'btn-primary'}`}
                disabled={busy !== null}
                onClick={() => void create('email')}
              >
                {busy === 'email' ? 'Sending' : 'Create and email the client'}
              </button>
              <button
                type="button"
                className={`btn ${whatsappFirst ? 'btn-primary' : 'btn-ghost'}`}
                disabled={busy !== null}
                onClick={() => void create('whatsapp')}
              >
                {busy === 'whatsapp' ? 'Opening WhatsApp' : 'Create and send on WhatsApp'}
              </button>
              <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void create('link')}>
                {busy === 'link' ? 'Creating' : 'Create and copy link'}
              </button>
              <button type="button" className="btn btn-text" disabled={busy !== null} onClick={() => void create('draft')}>
                {busy === 'draft' ? 'Saving' : 'Save as draft'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex justify-between">
        <button type="button" className="btn btn-ghost" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
          Back
        </button>
        {step < STEPS.length - 1 ? (
          <button type="button" className="btn btn-primary" onClick={next}>
            Next
          </button>
        ) : null}
      </div>

      <PreviewOverlay rfi={preview} onClose={() => setPreview(null)} />
    </div>
  )
}
