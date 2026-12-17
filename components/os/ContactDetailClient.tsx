'use client'

import Link from 'next/link'
import DriveFilesPanel from '@/components/os/DriveFilesPanel'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import ComposeModal from './inbox/ComposeModal'
import EntityCombobox from './EntityCombobox'
import StatusBadge from './StatusBadge'
import WorkstreamBadge from './WorkstreamBadge'
import ActivityFeed from './crm/ActivityFeed'
import {
  Avatar,
  BackgroundNotes,
  FactChip,
  FactRow,
  Icons,
  MobileTabs,
  MoreMenu,
  ACTION_ROW,
  ACTION_BTN,
  focusPanel,
  RailCard,
  RailLabel,
  RailRow,
  panelClass,
} from './crm/RecordParts'
import StartCallButton from '@/components/os/calls/StartCallButton'
import PhoneCallButton from '@/components/calls/PhoneCallButton'
import { usePhoneCalls } from '@/components/calls/PhoneCallProvider'
import { whatsAppHref } from '@/lib/phone'
import { blockedCallCopy, type PhoneCallPolicy } from '@/lib/calls/phone-policy'
import type { MeetingNoteWithRelations } from '@/lib/db/meeting-notes'
import type { FeedMeeting } from '@/lib/crm/activity'
import LinkedTasks from '@/components/tasks/LinkedTasks'
import { RemindMeButton } from './crm/Reminders'
import CallInviteDialog from './calls/CallInviteDialog'
import WhatsAppSendDialog from './crm/WhatsAppSendDialog'
import type { CallInviteDraft } from '@/app/(os)/calls/actions'
import { buildFeed, relativeAgo } from '@/lib/crm/activity'
import { isOpen } from '@/lib/tasks/grouping'
import { calculateTotals } from '@/lib/types'
import type {
  Account,
  Contact,
  ContactStatus,
  EmailThread,
  ProjectListItem,
  QuoteListItem,
  EngagementTaskWithRelations,
  Touchpoint,
  WhatsAppConversationWithMessages,
  Workstream,
} from '@/lib/types'

const CONTACT_STATUSES: ContactStatus[] = ['lead', 'active', 'inactive', 'archived']

const ENG_STATUS_CLASS: Record<string, string> = {
  Active: 'status-active', Draft: 'status-on_hold', Paused: 'status-contacted',
  Completed: 'status-listed', Terminated: 'status-declined',
}

type Tab = 'activity' | 'tasks' | 'work' | 'files' | 'details'

type ContactWithRelations = Contact & {
  workstream?: Workstream | null
  account?: Account | null
}

function formFrom(c: ContactWithRelations) {
  return {
    name: c.name,
    company: c.company ?? '',
    email: c.email ?? '',
    phone: c.phone ?? '',
    role: c.role ?? '',
    channel: c.channel ?? '',
    website: c.website ?? '',
    address_line1: c.address_line1 ?? '',
    address_line2: c.address_line2 ?? '',
    city: c.city ?? '',
    postcode: c.postcode ?? '',
    country: c.country ?? 'UK',
    workstream_id: c.workstream_id ?? '',
    account_id: c.account_id ?? '',
    status: c.status,
  }
}

function webHref(url: string) {
  return url.startsWith('http') ? url : `https://${url}`
}

/**
 * Contact page. One header with who they are and the ways to reach them, one
 * activity feed for everything that has happened, and a side rail for what is
 * next (tasks), the work linked to them and their details. On a phone the
 * rail becomes tabs.
 */
export default function ContactDetailClient({
  initialContact,
  workstreams,
  accounts,
  linkedTasks,
  linkedQuotes,
  sourceEnquiryId,
  initialTouchpoints,
  meetingNotes,
  meetings = [],
  whatsappConversations = [],
  emailThreads = [],
  selfEmail = '',
  signature = '',
  projects,
  linkedProjectIds = [],
  engagements = [],
  driveEnabled = false,
  phonePolicy = { salesScope: false, callable: true, reason: null },
  canWhatsApp = false,
  chatSync = false,
}: {
  initialContact: ContactWithRelations
  workstreams: Workstream[]
  accounts: Account[]
  linkedTasks: EngagementTaskWithRelations[]
  linkedQuotes: QuoteListItem[]
  sourceEnquiryId: string | null
  initialTouchpoints: Touchpoint[]
  meetingNotes: MeetingNoteWithRelations[]
  meetings?: FeedMeeting[]
  whatsappConversations?: WhatsAppConversationWithMessages[]
  emailThreads?: EmailThread[]
  selfEmail?: string
  signature?: string
  projects: ProjectListItem[]
  linkedProjectIds?: string[]
  engagements?: Array<{ id: string; name: string; status: string; code: string | null; end_client_name: string | null }>
  /** Google Drive storage is set up: show the contact's Documents. */
  driveEnabled?: boolean
  phonePolicy?: PhoneCallPolicy
  /** Owner with the live WhatsApp bridge connected. */
  canWhatsApp?: boolean
  /** Sync now also catches up WhatsApp/LinkedIn chats (owner with a bridge live). */
  chatSync?: boolean
}) {
  const router = useRouter()
  const [contact, setContact] = useState(initialContact)
  const canPhone = phonePolicy.callable
  const phoneCalls = usePhoneCalls()
  const [tab, setTab] = useState<Tab>('activity')
  const [editing, setEditing] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [whatsAppOpen, setWhatsAppOpen] = useState(false)
  const [inviteDraft, setInviteDraft] = useState<CallInviteDraft | null>(null)
  const [projBusy, setProjBusy] = useState(false)
  const [linkingProject, setLinkingProject] = useState(false)
  const [linkingAccount, setLinkingAccount] = useState(false)
  const [form, setForm] = useState(() => formFrom(initialContact))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const feed = useMemo(
    () => buildFeed({ touchpoints: initialTouchpoints, meetings, meetingNotes, emailThreads, whatsapp: whatsappConversations }),
    [initialTouchpoints, meetings, meetingNotes, emailThreads, whatsappConversations],
  )
  const lastTouch = relativeAgo(feed[0]?.at)
  const openTasks = linkedTasks.filter(isOpen).length
  const workCount = engagements.length + projects.length + linkedQuotes.length
  const linkedIds = new Set(linkedProjectIds)

  async function linkProject(projectId: string) {
    if (!projectId) return
    setProjBusy(true)
    try {
      await fetch(`/api/contacts/${contact.id}/projects`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project_id: projectId }),
      })
      setLinkingProject(false)
      router.refresh()
    } finally { setProjBusy(false) }
  }
  async function unlinkProject(projectId: string) {
    setProjBusy(true)
    try {
      await fetch(`/api/contacts/${contact.id}/projects?project_id=${projectId}`, { method: 'DELETE' })
      router.refresh()
    } finally { setProjBusy(false) }
  }

  async function saveChanges() {
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/contacts/${contact.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          workstream_id: form.workstream_id || null,
          account_id: form.account_id || null,
        }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Failed to save contact')
      const updatedContact = data.contact as Contact
      setContact({
        ...updatedContact,
        workstream: workstreams.find((item) => item.id === updatedContact.workstream_id) ?? null,
        account: accounts.find((item) => item.id === updatedContact.account_id) ?? null,
      })
      setEditing(false)
      setLinkingAccount(false)
      router.refresh()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Failed to save contact')
    } finally {
      setSaving(false)
    }
  }

  async function saveNotes(notes: string) {
    const response = await fetch(`/api/contacts/${contact.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Failed to save notes')
    setContact((current) => ({ ...current, notes: data.contact.notes }))
  }

  function cancelEdit() {
    setEditing(false)
    setLinkingAccount(false)
    setForm(formFrom(contact))
    setError(null)
  }

  const subtitle = [
    contact.role,
    contact.account ? null : contact.company,
  ].filter(Boolean).join(' · ')
  const address = [contact.address_line1, contact.address_line2, contact.city, contact.postcode, contact.country].filter(Boolean).join(', ')
  const phoneHere = canPhone && contact.phone
  const whatsAppCall = canPhone ? whatsAppHref(contact.phone) : null
  const firstName = contact.name.split(/\s+/)[0] || contact.name

  return (
    <div className="@container space-y-4">
      <Link href="/crm/contacts" className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-3)] no-underline hover:text-[var(--accent-strong)]">
        <span aria-hidden="true">‹</span> Contacts
      </Link>

      {/* Identity and the ways to reach them */}
      <header className="os-card p-4 sm:p-5">
        <div className="flex flex-col gap-4 @min-[700px]:flex-row @min-[700px]:items-start @min-[700px]:justify-between">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <Avatar name={contact.name} />
            <div className="min-w-0">
              <h1 className="os-page-title break-words">{contact.name}</h1>
              <p className="mt-0.5 text-sm text-[color:var(--text-2)]">
                {subtitle}
                {contact.account ? (
                  <>
                    {subtitle ? ' at ' : ''}
                    <Link href={`/crm/accounts/${contact.account.id}`} className="font-medium text-[color:var(--accent-strong)] no-underline hover:underline">
                      {contact.account.name}
                    </Link>
                  </>
                ) : null}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StatusBadge status={contact.status} kind="contact" />
                {contact.workstream ? (
                  <WorkstreamBadge label={contact.workstream.label} slug={contact.workstream.slug} colour={contact.workstream.colour} />
                ) : null}
                <span className="text-xs text-[color:var(--text-3)]">
                  {lastTouch ? `Last contact ${lastTouch}` : 'No contact logged yet'}
                </span>
              </div>
            </div>
          </div>

          <div className={`${ACTION_ROW} @min-[700px]:shrink-0`}>
            {phoneHere ? (
              <PhoneCallButton phone={contact.phone!} label={contact.name} contactId={contact.id} salesScope={phonePolicy.salesScope} className={`${ACTION_BTN} btn-primary`}>
                {Icons.phone}<span className="truncate">Phone</span>
              </PhoneCallButton>
            ) : null}
            {canWhatsApp ? (
              <button
                type="button"
                className={`${ACTION_BTN} btn-secondary`}
                disabled={!contact.phone}
                title={contact.phone ? 'Send a WhatsApp message from your number' : 'Add a mobile number first'}
                onClick={() => setWhatsAppOpen(true)}
              >
                {Icons.whatsapp}<span className="truncate">WhatsApp</span>
              </button>
            ) : null}
            <StartCallButton
              input={{ contactId: contact.id, accountId: contact.account_id ?? null }}
              label="Video"
              icon={Icons.video}
              className={`${ACTION_BTN} ${phoneHere ? 'btn-secondary' : 'btn-primary'}`}
            />
            <button
              type="button"
              className={`${ACTION_BTN} btn-secondary`}
              disabled={!contact.email}
              title={contact.email ? undefined : 'Add an email address first'}
              onClick={() => setComposeOpen(true)}
            >
              {Icons.mail}<span className="truncate">Email</span>
            </button>
            <button
              type="button"
              className={`${ACTION_BTN} btn-secondary`}
              title="Add a task for this contact"
              onClick={() => { setTab('tasks'); focusPanel('contact-next-up') }}
            >
              {Icons.task}<span className="truncate">Task</span>
            </button>
            <Link href={contact.account_id ? `/quotes/new?account_id=${contact.account_id}` : '/quotes/new'} className={`${ACTION_BTN} btn-secondary`} title="New quote">
              {Icons.quote}<span className="truncate">Quote</span>
            </Link>
            <button type="button" className={`${ACTION_BTN} btn-secondary`} title="Edit details" onClick={() => setEditing(true)}>
              {Icons.edit}<span className="truncate">Edit</span>
            </button>
            <MoreMenu
              compact
              items={[
                whatsAppCall
                  ? {
                      label: 'WhatsApp call',
                      title: 'Open WhatsApp on this contact\'s chat, then press call',
                      onClick: () => {
                        phoneCalls?.begin({ phone: contact.phone!, label: contact.name, contactId: contact.id, salesScope: phonePolicy.salesScope, via: 'whatsapp' })
                        window.location.href = whatsAppCall
                      },
                    }
                  : null,
                { label: 'Send a call invite', onClick: () => setInviteOpen(true), disabled: !contact.email, title: contact.email ? 'Email a video call link, now or for a set time' : 'Add an email address first' },
                { label: 'Link a project', onClick: () => { setTab('work'); setLinkingProject(true); focusPanel('contact-work') } },
                sourceEnquiryId ? { label: 'View source enquiry', href: `/enquiries/${sourceEnquiryId}` } : null,
              ]}
            />
          </div>
        </div>

        {contact.email || contact.phone || contact.linkedin_url || contact.website || contact.city ? (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-3">
            {contact.email ? <FactChip href={`mailto:${contact.email}`} icon={Icons.mail}>{contact.email}</FactChip> : null}
            {contact.phone ? (
              phoneHere ? (
                <PhoneCallButton phone={contact.phone} label={contact.name} contactId={contact.id} salesScope={phonePolicy.salesScope} className="inline-flex max-w-full items-center gap-1.5 rounded-chip border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs font-medium text-[color:var(--text-2)] transition hover:border-[var(--accent)] hover:text-[color:var(--accent-strong)]">
                  <span className="text-[color:var(--text-3)]">{Icons.phone}</span>
                  {contact.phone}
                </PhoneCallButton>
              ) : (
                <FactChip icon={Icons.phone} title={blockedCallCopy(phonePolicy.reason)}>{contact.phone}</FactChip>
              )
            ) : null}
            {whatsAppCall ? (
              <PhoneCallButton phone={contact.phone!} label={contact.name} contactId={contact.id} salesScope={phonePolicy.salesScope} via="whatsapp" className="inline-flex max-w-full items-center gap-1.5 rounded-chip border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-xs font-medium text-[color:var(--text-2)] transition hover:border-[var(--accent)] hover:text-[color:var(--accent-strong)]">
                <span className="text-[color:var(--text-3)]">{Icons.whatsapp}</span>
                WhatsApp call
              </PhoneCallButton>
            ) : null}
            {contact.linkedin_url ? <FactChip href={contact.linkedin_url} external icon={Icons.linkedin}>LinkedIn</FactChip> : null}
            {contact.website ? <FactChip href={webHref(contact.website)} external icon={Icons.web}>{contact.website.replace(/^https?:\/\/(www\.)?/, '')}</FactChip> : null}
            {contact.city ? <FactChip icon={Icons.pin}>{contact.city}</FactChip> : null}
          </div>
        ) : null}
        {contact.phone && !canPhone ? (
          <p className="mt-2 text-xs text-[color:var(--amber-strong)]">{blockedCallCopy(phonePolicy.reason)}</p>
        ) : null}
      </header>

      {editing ? (
        <section className="os-card p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-[color:var(--text)]">Edit details</h2>
            <div className="flex gap-2">
              <button type="button" onClick={cancelEdit} className="btn btn-ghost btn-sm">Cancel</button>
              <button type="button" onClick={saveChanges} disabled={saving} className="btn btn-primary btn-sm">{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
          {error ? <p className="mt-3 text-sm text-[color:var(--red-strong)]">{error}</p> : null}
          <div className="mt-4 grid grid-cols-1 gap-4 @min-[640px]:grid-cols-2">
              <label className="block">
                <span className="field-label block">Name</span>
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Company</span>
                <input
                  value={form.company}
                  onChange={(event) => setForm({ ...form, company: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Email</span>
                <input
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Phone</span>
                <input
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Role</span>
                <input
                  value={form.role}
                  onChange={(event) => setForm({ ...form, role: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Channel</span>
                <input
                  value={form.channel}
                  onChange={(event) => setForm({ ...form, channel: event.target.value })}
                  placeholder="e.g. Online Pouch Retailers"
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Website</span>
                <input
                  value={form.website}
                  onChange={(event) => setForm({ ...form, website: event.target.value })}
                  placeholder="e.g. example.com"
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block @min-[640px]:col-span-2">
                <span className="field-label block">Address line 1</span>
                <input
                  value={form.address_line1}
                  onChange={(event) => setForm({ ...form, address_line1: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block @min-[640px]:col-span-2">
                <span className="field-label block">Address line 2</span>
                <input
                  value={form.address_line2}
                  onChange={(event) => setForm({ ...form, address_line2: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">City</span>
                <input
                  value={form.city}
                  onChange={(event) => setForm({ ...form, city: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Postcode</span>
                <input
                  value={form.postcode}
                  onChange={(event) => setForm({ ...form, postcode: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block @min-[640px]:col-span-2">
                <span className="field-label block">Country</span>
                <input
                  value={form.country}
                  onChange={(event) => setForm({ ...form, country: event.target.value })}
                  className="os-input w-full rounded-control px-4 py-3 text-sm"
                />
              </label>
              <label className="block">
                <span className="field-label block">Workstream</span>
                <select
                  value={form.workstream_id}
                  onChange={(event) => setForm({ ...form, workstream_id: event.target.value })}
                  className="os-select w-full rounded-control px-4 py-3 text-sm"
                >
                  <option value="">None</option>
                  {workstreams.map((workstream) => (
                    <option key={workstream.id} value={workstream.id}>
                      {workstream.label}
                    </option>
                  ))}
                </select>
              </label>
              <EntityCombobox
                label="Account"
                entity="account"
                value={form.account_id}
                selectedLabel={accounts.find((a) => a.id === form.account_id)?.name}
                onChange={(opt) => setForm({ ...form, account_id: opt.id })}
                clearable
              />
              <label className="block @min-[640px]:col-span-2">
                <span className="field-label block">Status</span>
                <select
                  value={form.status}
                  onChange={(event) => setForm({ ...form, status: event.target.value as ContactStatus })}
                  className="os-select w-full rounded-control px-4 py-3 text-sm"
                >
                  {CONTACT_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </label>
          </div>
        </section>
      ) : (
        <>
          <MobileTabs
            tabs={[
              { id: 'activity', label: 'Activity', count: feed.length },
              { id: 'tasks', label: 'Tasks', count: openTasks },
              { id: 'work', label: 'Work', count: workCount },
              ...(driveEnabled ? [{ id: 'files' as const, label: 'Files' }] : []),
              { id: 'details', label: 'Details' },
            ]}
            value={tab}
            onChange={setTab}
          />

          <div className="grid grid-cols-1 items-start gap-4 @min-[900px]:grid-cols-[minmax(0,1fr)_340px]">
            <div className={panelClass(tab === 'activity')}>
              <ActivityFeed
                items={feed}
                contactId={contact.id}
                whatsAppSync={chatSync}
                accountId={contact.account_id}
                emailLabel={firstName || 'Email'}
                followUpTitle={`Follow up with ${firstName || contact.name}`}
                mail={{
                  selfEmails: selfEmail ? [selfEmail] : [],
                  signature,
                  contacts: [{ id: contact.id, name: contact.name, email: contact.email ?? null, account_id: contact.account_id }],
                  accounts: contact.account ? [{ id: contact.account.id, name: contact.account.name }] : [],
                }}
              />
            </div>

            <aside className="grid min-w-0 grid-cols-1 gap-4">
              <div id="contact-next-up" className={panelClass(tab === 'tasks')}>
                <RailCard title="Next up" count={openTasks} action={<RemindMeButton contactId={contact.id} accountId={contact.account_id} defaultTitle={`Follow up with ${firstName}`} />}>
                  <LinkedTasks tasks={linkedTasks} contactId={contact.id} placeholder="Add a task, e.g. Call back fri" />
                </RailCard>
              </div>

              <div id="contact-work" className={panelClass(tab === 'work')}>
                <RailCard
                  title="Work"
                  count={workCount}
                  action={
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLinkingProject((v) => !v)}>
                      {linkingProject ? 'Close' : 'Link project'}
                    </button>
                  }
                >
                  {linkingProject ? (
                    <div className="mb-3">
                      <EntityCombobox
                        label=""
                        entity="project"
                        value=""
                        disabled={projBusy}
                        placeholder="Find a project…"
                        onChange={(opt) => { if (opt.id) void linkProject(opt.id) }}
                      />
                    </div>
                  ) : null}

                  {workCount === 0 ? (
                    <p className="text-sm text-[color:var(--text-3)]">
                      No engagements, projects or quotes yet.{' '}
                      <Link href={contact.account_id ? `/quotes/new?account_id=${contact.account_id}` : '/quotes/new'} className="font-medium text-[color:var(--accent-strong)]">New quote</Link>
                    </p>
                  ) : null}

                  {engagements.length ? (
                    <>
                      <RailLabel>Engagements</RailLabel>
                      {engagements.map((e) => (
                        <RailRow
                          key={e.id}
                          href={`/engagements/${e.id}`}
                          title={e.name}
                          sub={e.code ?? undefined}
                          right={<span className={`status-badge ${ENG_STATUS_CLASS[e.status] ?? 'status-on_hold'}`}>{e.status}</span>}
                        />
                      ))}
                    </>
                  ) : null}

                  {projects.length ? (
                    <>
                      <RailLabel>Projects</RailLabel>
                      {projects.map((p) => {
                        const direct = linkedIds.has(p.id)
                        return (
                          <div key={p.id} className="group flex items-center gap-1">
                            <div className="min-w-0 flex-1">
                              <RailRow
                                href={`/projects/records/${p.id}`}
                                title={p.name}
                                sub={direct ? 'Linked to this contact' : 'Via account'}
                                right={<span className="text-xs capitalize text-[color:var(--text-3)]">{p.status.replace(/_/g, ' ')}</span>}
                              />
                            </div>
                            {direct ? (
                              <button
                                type="button"
                                className="shrink-0 rounded-control px-1.5 py-1 text-xs text-[color:var(--text-3)] hover:text-[color:var(--red-strong)]"
                                disabled={projBusy}
                                onClick={() => void unlinkProject(p.id)}
                                aria-label={`Unlink ${p.name}`}
                                title="Unlink"
                              >
                                ✕
                              </button>
                            ) : null}
                          </div>
                        )
                      })}
                    </>
                  ) : null}

                  {linkedQuotes.length ? (
                    <>
                      <RailLabel
                        action={
                          <Link href={contact.account_id ? `/quotes/new?account_id=${contact.account_id}` : '/quotes/new'} className="text-xs font-semibold text-[color:var(--accent-strong)] no-underline">
                            + New
                          </Link>
                        }
                      >
                        Quotes
                      </RailLabel>
                      {linkedQuotes.map((q) => (
                        <RailRow
                          key={q.id}
                          href={`/quotes/${q.id}`}
                          title={q.title || q.quote_number}
                          sub={q.quote_number}
                          right={
                            <>
                              <span className="text-sm font-medium tabular-nums text-[color:var(--text)]">£{calculateTotals(q.line_items, q.vat_rate).total.toLocaleString('en-GB', { maximumFractionDigits: 0 })}</span>
                              <StatusBadge status={q.status} kind="quote" />
                            </>
                          }
                        />
                      ))}
                    </>
                  ) : null}
                </RailCard>
              </div>

              {driveEnabled ? (
                <div className={panelClass(tab === 'files')}>
                  <DriveFilesPanel
                    target="contact"
                    id={contact.id}
                    title="Documents"
                    compact
                    ownLabel={contact.name}
                    description={
                      contact.account
                        ? `Saved in ${contact.account.name}'s Drive folder, under People. Switch to see the account's and its work's files.`
                        : 'Saved in their own client folder in Drive. Projects for them are filed inside it.'
                    }
                    related={[
                      ...(contact.account ? [{ target: 'account' as const, id: contact.account.id, label: contact.account.name, kind: 'Account' }] : []),
                      ...engagements.map((e) => ({ target: 'engagement' as const, id: e.id, label: e.code ? `${e.code} ${e.name}` : e.name, kind: 'Engagement' })),
                      ...projects.map((p) => ({ target: 'project' as const, id: p.id, label: p.name, kind: 'Project' })),
                    ]}
                  />
                </div>
              ) : null}

              <div className={panelClass(tab === 'details')}>
                <RailCard
                  title="Details"
                  action={<button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>}
                >
                  <FactRow label="Account">
                    {contact.account ? (
                      <Link href={`/crm/accounts/${contact.account.id}`} className="text-[color:var(--accent-strong)] no-underline hover:underline">{contact.account.name}</Link>
                    ) : linkingAccount ? (
                      <span className="block w-56 max-w-full text-left">
                        <EntityCombobox
                          label=""
                          entity="account"
                          value={form.account_id}
                          selectedLabel={accounts.find((a) => a.id === form.account_id)?.name}
                          onChange={(opt) => setForm({ ...form, account_id: opt.id })}
                          clearable
                        />
                        <button type="button" onClick={saveChanges} disabled={saving || !form.account_id} className="btn btn-primary btn-sm mt-2">
                          Link account
                        </button>
                      </span>
                    ) : (
                      <button type="button" className="font-medium text-[color:var(--accent-strong)] hover:underline" onClick={() => setLinkingAccount(true)}>
                        Link to an account
                      </button>
                    )}
                  </FactRow>
                  {!contact.account && contact.company ? <FactRow label="Company">{contact.company}</FactRow> : null}
                  <FactRow label="Role">{contact.role || '—'}</FactRow>
                  <FactRow label="Email">{contact.email || '—'}</FactRow>
                  <FactRow label="Phone">{contact.phone || '—'}</FactRow>
                  <FactRow label="Channel">{contact.channel || '—'}</FactRow>
                  {address ? <FactRow label="Address">{address}</FactRow> : null}
                  {sourceEnquiryId ? (
                    <FactRow label="Source">
                      <Link href={`/enquiries/${sourceEnquiryId}`} className="text-[color:var(--accent-strong)] no-underline hover:underline">Discovery enquiry</Link>
                    </FactRow>
                  ) : null}
                  {error && !editing ? <p className="mt-2 text-sm text-[color:var(--red-strong)]">{error}</p> : null}

                  <RailLabel>Background</RailLabel>
                  <BackgroundNotes
                    initial={contact.notes ?? ''}
                    onSave={saveNotes}
                    placeholder="Who they are, how you met, what matters to them"
                  />
                </RailCard>
              </div>
            </aside>
          </div>
        </>
      )}

      {composeOpen ? (
        <ComposeModal
          contacts={[{ id: contact.id, name: contact.name, email: contact.email ?? null, account_id: contact.account_id }]}
          accounts={contact.account ? [{ id: contact.account.id, name: contact.account.name }] : []}
          initialTo={contact.email ? [contact.email] : []}
          initialCc={selfEmail ? [selfEmail] : []}
          signature={signature}
          onClose={() => setComposeOpen(false)}
          onSent={() => router.refresh()}
        />
      ) : null}

      {whatsAppOpen ? (
        <WhatsAppSendDialog
          contactId={contact.id}
          contactName={contact.name}
          phone={contact.phone ?? ''}
          onClose={() => setWhatsAppOpen(false)}
          onSent={() => {
            setWhatsAppOpen(false)
            router.refresh()
          }}
        />
      ) : null}

      {inviteOpen ? (
        <CallInviteDialog
          defaultTitle={`Call with ${contact.name}`}
          contactId={contact.id}
          accountId={contact.account_id ?? null}
          greetingName={contact.name.trim().split(/\s+/)[0] || null}
          onClose={() => setInviteOpen(false)}
          onDraft={(draft) => {
            setInviteOpen(false)
            setInviteDraft(draft)
          }}
        />
      ) : null}

      {inviteDraft ? (
        <ComposeModal
          title="Call invite"
          contacts={[{ id: contact.id, name: contact.name, email: contact.email ?? null, account_id: contact.account_id }]}
          accounts={contact.account ? [{ id: contact.account.id, name: contact.account.name }] : []}
          initialTo={contact.email ? [contact.email] : []}
          initialSubject={inviteDraft.subject}
          initialBody={inviteDraft.bodyHtml}
          initialAttachments={inviteDraft.attachments}
          accountId={contact.account_id ?? null}
          signature={signature}
          onClose={() => setInviteDraft(null)}
          onSent={() => { setInviteDraft(null); router.refresh() }}
        />
      ) : null}
    </div>
  )
}
