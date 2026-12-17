'use client'

import Link from 'next/link'
import DriveFilesPanel from '@/components/os/DriveFilesPanel'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import AccountForm from './AccountForm'
import ActivityFeed from './crm/ActivityFeed'
import {
  Avatar,
  BackgroundNotes,
  CompactRow,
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
  RailSection,
  StatusText,
  panelClass,
  type StatusTone,
} from './crm/RecordParts'
import AccountMoneyPanel from './crm/AccountMoneyPanel'
import type { AccountMoney } from '@/lib/crm/account-money'
import type { ListStage } from '@/lib/invoices/list'
import LinkedTasks from '@/components/tasks/LinkedTasks'
import { RemindMeButton } from './crm/Reminders'
import ComposeModal from './inbox/ComposeModal'
import StartCallButton from '@/components/os/calls/StartCallButton'
import LinkedRfis from '@/components/rfi/admin/LinkedRfis'
import { buildFeed, relativeAgo } from '@/lib/crm/activity'
import { isOpen } from '@/lib/tasks/grouping'
import { formatCurrency } from '@/lib/format'
import type {
  Activity,
  EmailThread,
  ProjectListItem,
  Tag,
  TimeEntry,
  WhatsAppConversationWithMessages,
  Workstream,
} from '@/lib/types'
import type { AccountDetail } from '@/lib/db/accounts'
import type { MeetingNoteWithRelations } from '@/lib/db/meeting-notes'
import type { MeetingWithRelations } from '@/lib/db/meetings'

const STATUS_LABEL: Record<string, string> = {
  prospect: 'Prospect', contacted: 'Contacted', active: 'Active', listed: 'Listed',
  declined: 'Declined', on_hold: 'On hold', inactive: 'Inactive', archived: 'Archived',
}

const ENG_TONE: Record<string, StatusTone> = {
  Active: 'green', Draft: 'grey', Paused: 'amber', Completed: 'blue', Terminated: 'red',
}
const PROJECT_TONE: Record<string, StatusTone> = {
  planning: 'blue', active: 'green', on_hold: 'amber', completed: 'grey', cancelled: 'grey',
}
const QUOTE_TONE: Record<string, StatusTone> = {
  draft: 'grey', review: 'amber', sent: 'blue', accepted: 'green', converted: 'green',
  rejected: 'red', declined: 'red', expired: 'amber',
}
const INVOICE_TONE: Record<ListStage, StatusTone> = {
  draft: 'grey', awaiting: 'blue', overdue: 'red', paid: 'green', cancelled: 'grey',
}
const cap = (s: string) => {
  const t = s.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
function fmtShortDate(value: string) {
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })
}

type Tab = 'activity' | 'people' | 'tasks' | 'work' | 'files' | 'details'

function fmtMinutes(min: number) {
  const h = Math.floor(min / 60)
  const m = min % 60
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}
function fmtDate(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
function webHref(url: string) {
  return url.startsWith('http') ? url : `https://${url}`
}

/**
 * Account page, same shape as the contact page: header with the key facts and
 * actions, one activity feed across every contact at the account, and a rail
 * for people, next tasks, the work and the details. Tabs on a phone.
 */
export default function AccountDetailClient({
  initialAccount,
  workstreams,
  projects,
  initialActivities = [],
  timeEntries,
  tags,
  emailThreads = [],
  meetingNotes = [],
  meetings = [],
  whatsappConversations = [],
  engagements = [],
  driveEnabled = false,
  selfEmail = '',
  signature = '',
  whatsAppLive = false,
  money = null,
}: {
  initialAccount: AccountDetail
  workstreams: Workstream[]
  projects: ProjectListItem[]
  initialActivities?: Activity[]
  timeEntries: TimeEntry[]
  tags: Tag[]
  emailThreads?: EmailThread[]
  meetingNotes?: MeetingNoteWithRelations[]
  meetings?: MeetingWithRelations[]
  whatsappConversations?: WhatsAppConversationWithMessages[]
  engagements?: Array<{ id: string; name: string; status: string; code: string | null }>
  /** Google Drive storage is set up: show the account's Documents. */
  driveEnabled?: boolean
  selfEmail?: string
  signature?: string
  /** Owner with the live WhatsApp bridge connected: Sync now also catches up WhatsApp. */
  whatsAppLive?: boolean
  /** Invoices, income, costs and profit for the account. Null when it could not load. */
  money?: AccountMoney | null
}) {
  const router = useRouter()
  const [account, setAccount] = useState(initialAccount)
  const [tab, setTab] = useState<Tab>('activity')
  const [editing, setEditing] = useState(false)
  const [composeOpen, setComposeOpen] = useState(false)
  const [showTime, setShowTime] = useState(false)
  const [showRfis, setShowRfis] = useState(false)

  const contacts = account.contacts ?? []
  const feed = useMemo(
    () => buildFeed({
      touchpoints: initialAccount.touchpoints,
      activities: initialActivities,
      meetings,
      meetingNotes,
      emailThreads,
      whatsapp: whatsappConversations,
    }),
    [initialAccount.touchpoints, initialActivities, meetings, meetingNotes, emailThreads, whatsappConversations],
  )
  const lastTouch = relativeAgo(feed[0]?.at)
  const openTasks = account.recent_tasks.filter(isOpen).length
  const quotes = account.recent_quotes ?? []
  const invoices = money?.invoices ?? []
  const workCount = engagements.length + projects.length + quotes.length + invoices.length

  const timeTotals = useMemo(() => {
    let minutes = 0
    let amount = 0
    for (const e of timeEntries) {
      minutes += e.duration_minutes
      if (e.billable) amount += (e.duration_minutes / 60) * e.rate_snapshot
    }
    return { minutes, amount }
  }, [timeEntries])
  // Most client work is fixed price, so hourly rates are often nil. What the
  // hours actually earned is the better number: net income over hours logged.
  const earnedPerHour = money && money.income > 0 && timeTotals.minutes >= 60 ? money.income / (timeTotals.minutes / 60) : null

  async function saveNotes(notes: string) {
    const res = await fetch(`/api/accounts/${account.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Failed to save notes')
    setAccount((c) => ({ ...c, notes }))
  }

  const accountsContact = contacts.find((c) => c.id === account.accounts_contact_id) ?? null
  const [savingAccountsContact, setSavingAccountsContact] = useState(false)

  async function saveAccountsContact(contactId: string) {
    setSavingAccountsContact(true)
    try {
      const res = await fetch(`/api/accounts/${account.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accounts_contact_id: contactId || null }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Could not save the accounts contact')
      setAccount((c) => ({ ...c, accounts_contact_id: contactId || null }))
      const picked = contacts.find((c) => c.id === contactId)
      const drafts = Number(data.draftsUpdated) || 0
      toast.success(
        picked
          ? `Invoices now go to ${picked.name}${drafts ? `, ${drafts} draft${drafts === 1 ? '' : 's'} updated` : ''}`
          : 'Accounts contact cleared'
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the accounts contact')
    } finally {
      setSavingAccountsContact(false)
    }
  }

  const sub = [account.industry, account.city].filter(Boolean).join(' · ')
  const address =
    account.hq_address ||
    [account.address_line1, account.address_line2, account.city, account.postcode, account.country].filter(Boolean).join(', ')

  return (
    <div className="@container space-y-4">
      <Link href="/crm/accounts" className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-3)] no-underline hover:text-[var(--accent-strong)]">
        <span aria-hidden="true">‹</span> Accounts
      </Link>

      <header className="os-card p-4 sm:p-5">
        <div className="flex flex-col gap-4 @min-[700px]:flex-row @min-[700px]:items-start @min-[700px]:justify-between">
          <div className="flex min-w-0 items-start gap-3 sm:gap-4">
            <Avatar name={account.name} square />
            <div className="min-w-0">
              <h1 className="os-page-title break-words">{account.name}</h1>
              {sub ? <p className="mt-0.5 text-sm text-[color:var(--text-2)]">{sub}</p> : null}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className={`status-badge status-${account.status}`}>{STATUS_LABEL[account.status] ?? account.status}</span>
                {account.channel ? <span className="channel-tag">{account.channel}</span> : null}
                {tags.map((t) => (<span key={t.id} className={`tag-chip ${t.color}`}>{t.name}</span>))}
                <span className="text-xs text-[color:var(--text-3)]">
                  {lastTouch ? `Last contact ${lastTouch}` : 'No contact logged yet'}
                </span>
              </div>
            </div>
          </div>

          <div className={`${ACTION_ROW} @min-[700px]:shrink-0`}>
            <StartCallButton input={{ accountId: account.id }} label="Video" icon={Icons.video} className={`${ACTION_BTN} btn-primary`} />
            <button type="button" className={`${ACTION_BTN} btn-secondary`} onClick={() => setComposeOpen(true)}>
              {Icons.mail}<span className="truncate">Email</span>
            </button>
            <button type="button" className={`${ACTION_BTN} btn-secondary`} title="Add a task for this account" onClick={() => { setTab('tasks'); focusPanel('account-next-up') }}>
              {Icons.task}<span className="truncate">Task</span>
            </button>
            <Link href={`/crm/contacts/new?account_id=${account.id}`} className={`${ACTION_BTN} btn-secondary`} title="Add a contact">
              {Icons.person}<span className="truncate">Contact</span>
            </Link>
            <Link href={`/quotes/new?account_id=${account.id}`} className={`${ACTION_BTN} btn-secondary`} title="New quote">
              {Icons.quote}<span className="truncate">Quote</span>
            </Link>
            <Link href={`/projects/new?account_id=${account.id}`} className={`${ACTION_BTN} btn-secondary`} title="New project">
              {Icons.folder}<span className="truncate">Project</span>
            </Link>
            <button type="button" className={`${ACTION_BTN} btn-secondary`} title="Edit details" onClick={() => setEditing(true)}>
              {Icons.edit}<span className="truncate">Edit</span>
            </button>
            <MoreMenu
              compact
              items={[
                { label: 'New information request', href: `/rfi/new?account_id=${account.id}` },
              ]}
            />
          </div>
        </div>

        {account.email_contact || account.website || account.linkedin_url ? (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--border)] pt-3">
            {account.email_contact ? <FactChip href={`mailto:${account.email_contact}`} icon={Icons.mail}>{account.email_contact}</FactChip> : null}
            {account.website ? <FactChip href={webHref(account.website)} external icon={Icons.web}>{account.website.replace(/^https?:\/\/(www\.)?/, '')}</FactChip> : null}
            {account.linkedin_url ? <FactChip href={account.linkedin_url} external icon={Icons.linkedin}>LinkedIn</FactChip> : null}
          </div>
        ) : null}
      </header>

      {editing ? (
        <section className="os-card p-4 sm:p-6">
          <AccountForm
            workstreams={workstreams}
            initialAccount={account}
            onSaved={(updated) => {
              setAccount((c) => ({ ...c, ...updated }))
              setEditing(false)
              router.refresh()
            }}
            onCancel={() => setEditing(false)}
          />
        </section>
      ) : (
        <>
          <MobileTabs
            tabs={[
              { id: 'activity', label: 'Activity', count: feed.length },
              { id: 'people', label: 'People', count: contacts.length },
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
                accountId={account.id}
                whatsAppSync={whatsAppLive}
                followUpTitle={`Follow up with ${account.name}`}
                mail={{
                  selfEmails: selfEmail ? [selfEmail] : [],
                  signature,
                  contacts: contacts.map((c) => ({ id: c.id, name: c.name, email: c.email ?? null, account_id: account.id })),
                  accounts: [{ id: account.id, name: account.name }],
                }}
              />
            </div>

            <aside className="grid min-w-0 grid-cols-1 gap-4">
              <div className={panelClass(tab === 'people')}>
                <RailCard
                  title="People"
                  count={contacts.length}
                  action={<Link href={`/crm/contacts/new?account_id=${account.id}`} className="btn btn-ghost btn-sm">Add</Link>}
                >
                  {contacts.length ? (
                    <ul className="m-0 list-none p-0">
                      {contacts.map((c) => (
                        <li key={c.id}>
                          <Link href={`/crm/contacts/${c.id}`} className="-mx-2 flex items-center gap-3 rounded-control px-2 py-2 no-underline transition hover:bg-[var(--surface)]">
                            <Avatar name={c.name} size="sm" />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-[color:var(--text)]">{c.name}</span>
                                {c.id === account.accounts_contact_id ? <span className="channel-tag shrink-0">Accounts</span> : null}
                              </span>
                              <span className="block truncate text-xs text-[color:var(--text-3)]">{[c.role, c.email].filter(Boolean).join(' · ') || 'No role'}</span>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-[color:var(--text-3)]">No one linked yet.</p>
                  )}
                  {contacts.length ? (
                    <label className="mt-3 block border-t border-[color:var(--border)] pt-3">
                      <span className="block text-xs font-semibold text-[color:var(--text-3)]">Invoices go to</span>
                      <select
                        className="os-input mt-1 w-full px-3 py-2 text-sm"
                        value={account.accounts_contact_id ?? ''}
                        disabled={savingAccountsContact}
                        onChange={(e) => void saveAccountsContact(e.target.value)}
                      >
                        <option value="">{account.billing_email ? `Billing email (${account.billing_email})` : 'Not set, uses the invoice contact'}</option>
                        {contacts.map((c) => (
                          <option key={c.id} value={c.id} disabled={!c.email}>
                            {c.name}{c.email ? ` · ${c.email}` : ' (no email)'}
                          </option>
                        ))}
                      </select>
                      {accountsContact && !accountsContact.email ? (
                        <span className="mt-1 block text-xs text-[color:var(--amber-strong)]">{accountsContact.name} has no email, so invoices fall back to the invoice contact.</span>
                      ) : null}
                    </label>
                  ) : null}
                </RailCard>
              </div>

              <div id="account-next-up" className={panelClass(tab === 'tasks')}>
                <RailCard title="Next up" count={openTasks} action={<RemindMeButton accountId={account.id} defaultTitle={`Follow up with ${account.name}`} />}>
                  <LinkedTasks tasks={account.recent_tasks} accountId={account.id} placeholder="Add a task, e.g. Chase reply fri !high" />
                </RailCard>
              </div>

              <div className={panelClass(tab === 'work')}>
                <RailCard
                  title="Work"
                  count={workCount}
                  action={<Link href={`/projects/new?account_id=${account.id}`} className="btn btn-ghost btn-sm">New project</Link>}
                >
                  {workCount === 0 ? <p className="text-sm text-[color:var(--text-3)]">No engagements, projects, quotes or invoices yet.</p> : null}

                  {money ? <AccountMoneyPanel money={money} /> : null}

                  <RailSection
                    label="Invoices"
                    action={<Link href={`/invoicing/new?account_id=${account.id}`} className="text-xs font-semibold text-[color:var(--accent-strong)] no-underline">+ New</Link>}
                    allHref={`/invoicing?account=${account.id}`}
                    allLabel="Open in Invoicing"
                    rows={invoices.map((inv) => (
                      <CompactRow
                        key={inv.id}
                        href={`/invoicing/${inv.id}`}
                        title={inv.number}
                        sub={fmtShortDate(inv.issueDate)}
                        amount={formatCurrency(inv.total, inv.currency)}
                        status={<StatusText tone={INVOICE_TONE[inv.stage]}>{inv.statusLabel}</StatusText>}
                      />
                    ))}
                  />

                  <RailSection
                    label="Engagements"
                    rows={engagements.map((e) => (
                      <CompactRow
                        key={e.id}
                        href={`/engagements/${e.id}`}
                        title={e.name}
                        sub={e.code ?? undefined}
                        status={<StatusText tone={ENG_TONE[e.status] ?? 'grey'}>{e.status}</StatusText>}
                      />
                    ))}
                  />

                  <RailSection
                    label="Projects"
                    rows={projects.map((p) => (
                      <CompactRow
                        key={p.id}
                        href={`/projects/records/${p.id}`}
                        title={p.name}
                        status={<StatusText tone={PROJECT_TONE[p.status] ?? 'grey'}>{cap(p.status)}</StatusText>}
                      />
                    ))}
                  />

                  <RailSection
                    label="Quotes"
                    action={<Link href={`/quotes/new?account_id=${account.id}`} className="text-xs font-semibold text-[color:var(--accent-strong)] no-underline">+ New</Link>}
                    rows={quotes.map((q) => (
                      <CompactRow
                        key={q.id}
                        href={`/quotes/${q.id}`}
                        title={q.title || q.quote_number}
                        sub={q.title ? q.quote_number : undefined}
                        amount={formatCurrency(q.totals.total, 'GBP')}
                        status={<StatusText tone={QUOTE_TONE[q.status] ?? 'grey'}>{cap(q.status)}</StatusText>}
                      />
                    ))}
                  />

                  <RailLabel>Time</RailLabel>
                  {timeEntries.length ? (
                    <>
                      <button type="button" className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-control px-2 py-1 text-left transition hover:bg-[var(--surface)]" aria-expanded={showTime} onClick={() => setShowTime((v) => !v)}>
                        <span className="text-[13px] text-[color:var(--text)]">
                          <span className="font-semibold tabular-nums">{fmtMinutes(timeTotals.minutes)}</span>
                          <span className="text-[color:var(--text-3)]"> logged</span>
                          {timeTotals.amount > 0 ? (
                            <>
                              <span className="text-[color:var(--text-3)]"> · </span>
                              <span className="font-semibold tabular-nums">{formatCurrency(Math.round(timeTotals.amount), 'GBP')}</span>
                              <span className="text-[color:var(--text-3)]"> at hourly rates</span>
                            </>
                          ) : null}
                          {earnedPerHour != null ? (
                            <>
                              <span className="text-[color:var(--text-3)]"> · </span>
                              <span className="font-semibold tabular-nums">{formatCurrency(Math.round(earnedPerHour), 'GBP')}/h</span>
                              <span className="text-[color:var(--text-3)]"> earned</span>
                            </>
                          ) : null}
                        </span>
                        <span className="text-xs text-[color:var(--text-3)]">{showTime ? 'Hide' : 'Entries'}</span>
                      </button>
                      {showTime ? (
                        <ul className="m-0 mt-1 list-none divide-y divide-[var(--border)] p-0">
                          {timeEntries.slice(0, 30).map((e) => (
                            <li key={e.id} className="flex items-baseline justify-between gap-3 py-1.5 text-xs">
                              <span className="min-w-0 truncate text-[color:var(--text-2)]">
                                <span className="text-[color:var(--text-3)]">{fmtDate(e.entry_date)} · </span>
                                {e.description ?? '—'}
                              </span>
                              <span className="shrink-0 tabular-nums text-[color:var(--text)]">{fmtMinutes(e.duration_minutes)}</span>
                            </li>
                          ))}
                          {timeEntries.length > 30 ? (
                            <li className="py-1.5 text-xs">
                              <Link href="/timesheet" className="text-[color:var(--accent-strong)]">All {timeEntries.length} entries on Timesheet</Link>
                            </li>
                          ) : null}
                        </ul>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-sm text-[color:var(--text-3)]">No time logged yet.</p>
                  )}

                  <RailLabel
                    action={
                      <button type="button" className="text-xs font-semibold text-[color:var(--accent-strong)]" onClick={() => setShowRfis((v) => !v)}>
                        {showRfis ? 'Hide' : 'Show'}
                      </button>
                    }
                  >
                    Information requests
                  </RailLabel>
                  {showRfis ? <LinkedRfis scope="account" id={account.id} /> : null}
                </RailCard>
              </div>

              {driveEnabled ? (
                <div className={panelClass(tab === 'files')}>
                  <DriveFilesPanel
                    target="account"
                    id={account.id}
                    title="Documents"
                    compact
                    ownLabel={account.name}
                    description="Saved in the client's Drive folder. Engagement, project and people folders sit inside it."
                    related={[
                      ...engagements.map((e) => ({ target: 'engagement' as const, id: e.id, label: e.code ? `${e.code} ${e.name}` : e.name, kind: 'Engagement' })),
                      ...projects.map((p) => ({ target: 'project' as const, id: p.id, label: p.name, kind: 'Project' })),
                    ]}
                  />
                </div>
              ) : null}

              <div className={panelClass(tab === 'details')}>
                <RailCard title="Details" action={<button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>}>
                  <FactRow label="Channel">{account.channel || '—'}</FactRow>
                  <FactRow label="Industry">{account.industry || '—'}</FactRow>
                  <FactRow label="Size">{account.size || '—'}</FactRow>
                  <FactRow label="Source">{account.source || '—'}</FactRow>
                  <FactRow label="Email">{account.email_contact || '—'}</FactRow>
                  <FactRow label="Invoices to">
                    {accountsContact?.email
                      ? `${accountsContact.name} · ${accountsContact.email}`
                      : account.billing_email || 'Invoice contact'}
                  </FactRow>
                  {address ? <FactRow label="Address">{address}</FactRow> : null}
                  {account.workstream ? <FactRow label="Workstream">{account.workstream.label}</FactRow> : null}

                  <RailLabel>Background</RailLabel>
                  <BackgroundNotes initial={account.notes ?? ''} onSave={saveNotes} placeholder="What they do, how you work with them, anything to remember" />
                </RailCard>
              </div>
            </aside>
          </div>
        </>
      )}

      {composeOpen ? (
        <ComposeModal
          contacts={contacts.map((c) => ({ id: c.id, name: c.name, email: c.email ?? null, account_id: account.id }))}
          accounts={[{ id: account.id, name: account.name }]}
          initialTo={contacts.filter((c) => c.email).slice(0, 1).map((c) => c.email!) as string[]}
          initialCc={selfEmail ? [selfEmail] : []}
          signature={signature}
          onClose={() => setComposeOpen(false)}
          onSent={() => router.refresh()}
        />
      ) : null}
    </div>
  )
}
