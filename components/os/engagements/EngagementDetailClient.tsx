'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { apiFetch } from '@/lib/api-fetch'
import { formatMoney } from '@/lib/money'
import { formatDate } from '@/lib/documents/format'
import { daysLeftInPeriod, formatBillingPeriod } from '@/lib/engagements/periods'
import {
  ENGAGEMENT_STATUS_TONE,
  attentionFor,
  fmtHours,
  resolveEngagementTab,
  shortDate,
  sumByCurrency,
  termState,
  type EngagementPageTab,
} from '@/lib/engagements/view'
import { STAGE_PILL } from '@/components/os/invoices/stage'
import type { InvoiceRow } from '@/lib/invoices/list'
import type { RetainerLinkRow } from '@/lib/retainers/link-list'
import RetainerLinkList from '@/components/os/RetainerLinkList'
import DocumentPreviewDrawer from '@/components/os/engagements/DocumentPreviewDrawer'
import DriveFilesPanel from '@/components/os/DriveFilesPanel'
import { HoursBar, TONE_TEXT } from '@/components/os/engagements/EngagementsClient'
import type { EngagementDetail, EngagementLinkCounts } from '@/lib/db/engagements'
import type { EngagementTouchpoint } from '@/lib/db/touchpoints'
import PageHeader from '@/components/ui/PageHeader'
import ConfirmDialog from '@/components/os/ConfirmDialog'
import TouchpointTimeline from '@/components/os/TouchpointTimeline'
import TimeLedger from '@/components/time/TimeLedger'
import StartTimerButton from '@/components/time/StartTimerButton'
import LogTimeButton from '@/components/time/LogTimeButton'
import WhatsAppTimeline from '@/components/os/WhatsAppTimeline'
import LinkedRfis from '@/components/rfi/admin/LinkedRfis'
import EngagementTasksClient from '@/app/(os)/engagements/[id]/tasks/EngagementTasksClient'
import { ReportPresetMenu } from '@/components/os/engagements/ReportPresetButtons'
import type { ReportPreset } from '@/lib/reports/generate'
import {
  APPROVAL_TYPE_LABELS,
  ENGAGEMENT_STATUSES,
  ENGAGEMENT_TYPE_LABELS,
  type ApprovalRequestWithRelations,
  type ApprovalType,
  type EngagementContributorWithPerson,
  type EngagementStatus,
  type EngagementTaskWithRelations,
  type Person,
  type Tier1MilestoneWithAccount,
  type TimeEntryLedgerRow,
  type WhatsAppConversationWithMessages,
} from '@/lib/types'

type Named = { id: string; name: string }
type EngagementDoc = { id: string; type: string; title: string | null; week_start: string | null; created_at: string; file_path: string | null; file_name: string | null; mime_type: string | null; size_bytes: number | null; drive_file_id?: string | null }
export type EngagementProjectRow = {
  id: string
  name: string
  status: string
  end: string | null
  tasks: number
  done: number
  /** Hours logged against the project, all time. */
  hours: number
  next: { title: string; date: string } | null
}

const APPROVAL_TONE: Record<string, string> = { Open: 'amber', Approved: 'green', Declined: 'red', Withdrawn: 'grey' }
const PROJECT_TONE: Record<string, string> = { planning: 'grey', active: 'green', on_hold: 'amber', completed: 'accent', cancelled: 'grey' }
const PROJECT_LABEL: Record<string, string> = { planning: 'Planning', active: 'Active', on_hold: 'On hold', completed: 'Completed', cancelled: 'Cancelled' }
const DOC_TYPE_LABEL: Record<string, string> = { weekly_update: 'Weekly update', monthly_report: 'Monthly report', upload: 'Upload', contract: 'Contract' }
const GATES = [
  ['range_review_decided_at', 'Range review'],
  ['go_live_confirmed_at', 'Go-live'],
  ['first_po_received_at', 'First PO'],
] as const

function fmtBytes(n: number | null) {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function Card({ title, action, children, flush = false }: { title: ReactNode; action?: ReactNode; children: ReactNode; flush?: boolean }) {
  return (
    <section className="os-card overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 className="text-sm font-semibold text-[color:var(--text)]">{title}</h2>
        {action}
      </header>
      <div className={flush ? 'mt-3' : 'px-5 pb-5 pt-3'}>{children}</div>
    </section>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-[color:var(--border)] py-2 text-sm first:border-t-0 first:pt-0">
      <span className="text-[color:var(--text-3)]">{label}</span>
      <span className="text-right text-[color:var(--text)]">{children}</span>
    </div>
  )
}

function Stat({ label, children, sub, href, onClick }: { label: string; children: ReactNode; sub?: ReactNode; href?: string; onClick?: () => void }) {
  const body = (
    <>
      <p className="text-xs font-medium text-[color:var(--text-3)]">{label}</p>
      <div className="mt-1.5">{children}</div>
      {sub ? <div className="mt-1 text-xs text-[color:var(--text-3)]">{sub}</div> : null}
    </>
  )
  const cls = 'os-card block px-4 py-3.5 text-left transition sm:px-5 sm:py-4 hover:bg-[var(--surface-2)]'
  if (href) return <Link href={href} className={cls}>{body}</Link>
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{body}</button>
  return <div className="os-card px-4 py-3.5 sm:px-5 sm:py-4">{body}</div>
}

const big = 'text-xl sm:text-2xl font-semibold tabular-nums tracking-tight text-[color:var(--text)]'

export default function EngagementDetailClient({
  detail,
  today,
  timeEntries,
  projects,
  accounts,
  documents = [],
  driveEnabled = false,
  approvals: initialApprovals = [],
  linkCounts,
  contributors: initialContributors = [],
  people = [],
  touchpoints = [],
  whatsappConversations = [],
  tasks = [],
  minutesByTask = {},
  invoices = [],
  retainers = [],
  detailsPanel,
  meetingsPanel = null,
  meetingCount = 0,
  reportPresets = [],
}: {
  detail: EngagementDetail
  today: string
  timeEntries: TimeEntryLedgerRow[]
  projects: EngagementProjectRow[]
  accounts: Named[]
  documents?: EngagementDoc[]
  /** Google Drive storage is set up: uploads go to the engagement's Drive folder. */
  driveEnabled?: boolean
  approvals?: ApprovalRequestWithRelations[]
  linkCounts: EngagementLinkCounts
  contributors?: EngagementContributorWithPerson[]
  people?: Person[]
  touchpoints?: EngagementTouchpoint[]
  whatsappConversations?: WhatsAppConversationWithMessages[]
  tasks?: EngagementTaskWithRelations[]
  minutesByTask?: Record<string, number>
  invoices?: InvoiceRow[]
  /** Retainers billing for this engagement, and proposals that will become one. */
  retainers?: RetainerLinkRow[]
  detailsPanel: ReactNode
  /** Server-rendered list of meetings filed on this engagement or its projects. */
  meetingsPanel?: ReactNode
  meetingCount?: number
  /** One-click client report periods; empty for non-admins. */
  reportPresets?: ReportPreset[]
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const e = detail.engagement
  // ?tab=time&period=2026-08-15 deep-links a billing month (the hours report links here).
  // Old tab names (Timeline, Weekly Updates, ...) still resolve.
  const initialPeriod = searchParams.get('period')
  const [tab, setTabState] = useState<EngagementPageTab>(resolveEngagementTab(searchParams.get('tab')))
  const [milestones, setMilestones] = useState<Tier1MilestoneWithAccount[]>(detail.tier1)
  const [error, setError] = useState('')
  const [addAccountId, setAddAccountId] = useState('')
  const [approvals, setApprovals] = useState<ApprovalRequestWithRelations[]>(initialApprovals)
  const [requestOpen, setRequestOpen] = useState(false)
  const [reqType, setReqType] = useState<ApprovalType>('hours_overage')
  const [reqAmount, setReqAmount] = useState('')
  const [reqDesc, setReqDesc] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [terminateOpen, setTerminateOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [previewDoc, setPreviewDoc] = useState<EngagementDoc | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  function setTab(next: EngagementPageTab) {
    setTabState(next)
    setError('')
    const p = new URLSearchParams(window.location.search)
    if (next === 'overview') p.delete('tab')
    else p.set('tab', next)
    if (next !== 'time') p.delete('period')
    const qs = p.toString()
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname)
  }

  useEffect(() => {
    if (!menuOpen) return
    const close = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  // ── Documents ────────────────────────────────────────────────
  async function uploadDoc(file: File) {
    setError('')
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch(`/api/engagements/${e.id}/documents`, { method: 'POST', body: fd })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Upload failed')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function deleteDoc(docId: string) {
    setError('')
    try {
      const res = await fetch(`/api/engagements/${e.id}/documents/${docId}`, { method: 'DELETE' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Delete failed')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed')
    }
  }

  // ── Contributors ─────────────────────────────────────────────
  const [contributors, setContributors] = useState<EngagementContributorWithPerson[]>(initialContributors)
  const [showAddContributor, setShowAddContributor] = useState(false)
  const [personPick, setPersonPick] = useState('')
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [cRole, setCRole] = useState('')
  const [cRate, setCRate] = useState('')
  const [savingContributor, setSavingContributor] = useState(false)

  const contributorPersonIds = new Set(contributors.map((c) => c.person_id))
  const availablePeople = people.filter((p) => !contributorPersonIds.has(p.id))

  function resetContributorForm() {
    setPersonPick('')
    setNewName('')
    setNewEmail('')
    setCRole('')
    setCRate('')
  }

  async function submitContributor() {
    if (!personPick) {
      setError('Choose a person or create a new one.')
      return
    }
    if (personPick === '__new__' && !newName.trim()) {
      setError('New person needs a name.')
      return
    }
    setSavingContributor(true)
    setError('')
    try {
      let personId = personPick
      if (personPick === '__new__') {
        const { person } = await apiFetch<{ person: Person }>('/api/people', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ full_name: newName.trim(), email: newEmail.trim() || null, default_hourly_rate_gbp: cRate ? Number(cRate) : null }),
        })
        personId = person.id
      }
      const { contributor } = await apiFetch<{ contributor: EngagementContributorWithPerson }>(`/api/engagements/${e.id}/contributors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ person_id: personId, role: cRole.trim() || null, hourly_rate_gbp: cRate ? Number(cRate) : 0 }),
      })
      setContributors((cs) => [...cs, contributor])
      setShowAddContributor(false)
      resetContributorForm()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add contributor')
    } finally {
      setSavingContributor(false)
    }
  }

  async function patchContributor(id: string, patch: Record<string, unknown>) {
    try {
      const { contributor } = await apiFetch<{ contributor: EngagementContributorWithPerson }>(`/api/contributors/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      setContributors((cs) => cs.map((c) => (c.id === id ? { ...c, ...contributor, person: c.person } : c)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update contributor')
    }
  }

  // ── Status ───────────────────────────────────────────────────
  async function terminate() {
    setBusy(true)
    setError('')
    try {
      await apiFetch(`/api/engagements/${e.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'terminate', end_date: today }),
      })
      setTerminateOpen(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to terminate engagement')
    } finally {
      setBusy(false)
    }
  }

  // Pause/resume go through the dedicated actions; Terminated has its own dialog (it needs an end date).
  async function changeStatus(next: EngagementStatus) {
    setBusy(true)
    setError('')
    try {
      const body = next === 'Paused' ? { action: 'pause' } : next === 'Active' ? { action: 'resume' } : { status: next }
      await apiFetch(`/api/engagements/${e.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change status')
    } finally {
      setBusy(false)
    }
  }

  async function doDelete() {
    setBusy(true)
    setError('')
    try {
      await apiFetch(`/api/engagements/${e.id}`, { method: 'DELETE' })
      router.push('/engagements')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete engagement')
      setBusy(false)
    }
  }

  const deleteItems = [
    `${linkCounts.projects} project${linkCounts.projects === 1 ? '' : 's'}: unlinked, kept`,
    `${linkCounts.timeEntries} time ${linkCounts.timeEntries === 1 ? 'entry' : 'entries'}: unlinked, kept`,
    `${linkCounts.milestones} Tier 1 milestone${linkCounts.milestones === 1 ? '' : 's'}: deleted`,
    `${linkCounts.approvals} approval request${linkCounts.approvals === 1 ? '' : 's'}: deleted`,
    `${linkCounts.documents} document${linkCounts.documents === 1 ? '' : 's'}: deleted`,
  ]

  // ── Approvals ────────────────────────────────────────────────
  async function createApprovalReq() {
    try {
      const { approval } = await apiFetch<{ approval: ApprovalRequestWithRelations }>('/api/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engagement_id: e.id, type: reqType, amount: reqAmount ? Number(reqAmount) : null, description: reqDesc || null }),
      })
      setApprovals((a) => [approval, ...a])
      setReqAmount('')
      setReqDesc('')
      setRequestOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create approval')
    }
  }
  async function decideApprovalReq(id: string, action: 'approve' | 'decline' | 'withdraw') {
    try {
      const { approval } = await apiFetch<{ approval: ApprovalRequestWithRelations }>(`/api/approvals/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      setApprovals((a) => a.map((x) => (x.id === id ? { ...x, ...approval, approver: x.approver } : x)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update approval')
    }
  }
  const [emailed, setEmailed] = useState<string | null>(null)
  async function emailApprovalReq(id: string) {
    try {
      await apiFetch(`/api/approvals/${id}/send`, { method: 'POST' })
      setError('')
      setEmailed(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to email approval')
    }
  }
  function requestOverage() {
    setReqType('hours_overage')
    setReqAmount(hours.over > 0 ? hours.over.toFixed(1) : '')
    setReqDesc(`Hours overage: ${hours.over.toFixed(1)}h over the ${e.included_hours_monthly ?? '-'}h monthly allowance (${formatBillingPeriod(hours.period, { year: true })}).`)
    setRequestOpen(true)
    setTab('team')
  }

  // ── Tier 1 ───────────────────────────────────────────────────
  const tier1 = useMemo(() => {
    const completed = milestones.filter((m) => m.is_complete).length
    const due = milestones.filter((m) => m.is_complete && !m.fee_invoice_id)
    const uninvoiced = due.reduce((s, m) => s + (m.performance_fee ?? 0), 0)
    return { tracked: milestones.length, completed, due: due.length, uninvoiced }
  }, [milestones])

  async function setGate(m: Tier1MilestoneWithAccount, field: string, value: string) {
    try {
      const { milestone } = await apiFetch<{ milestone: Tier1MilestoneWithAccount }>(`/api/milestones/${m.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: value || null }),
      })
      setMilestones((ms) => ms.map((x) => (x.id === milestone.id ? { ...x, ...milestone, account: x.account } : x)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update milestone')
    }
  }

  async function raiseInvoice(m: Tier1MilestoneWithAccount) {
    try {
      const { invoice } = await apiFetch<{ invoice: { id: string } }>(`/api/milestones/${m.id}/invoice`, { method: 'POST' })
      setMilestones((ms) => ms.map((x) => (x.id === m.id ? { ...x, fee_invoice_id: invoice.id } : x)))
      router.push(`/invoicing/${invoice.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to raise invoice')
    }
  }

  async function addTier1() {
    if (!addAccountId) return
    try {
      const { milestones: ms } = await apiFetch<{ milestones: Tier1MilestoneWithAccount[] }>(`/api/engagements/${e.id}/tier1`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: addAccountId, performance_fee: e.performance_fee_default }),
      })
      setMilestones(ms)
      setAddAccountId('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add account')
    }
  }

  const [removeTier1Row, setRemoveTier1Row] = useState<Tier1MilestoneWithAccount | null>(null)
  async function removeTier1(accountId: string) {
    try {
      await apiFetch(`/api/engagements/${e.id}/tier1?account_id=${accountId}`, { method: 'DELETE' })
      setMilestones((ms) => ms.filter((m) => m.account_id !== accountId))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove account')
    } finally {
      setRemoveTier1Row(null)
    }
  }

  // ── Derived ──────────────────────────────────────────────────
  const hours = detail.hoursThisMonth
  const ended = e.status === 'Completed' || e.status === 'Terminated'
  const internal = e.engagement_type.startsWith('internal')
  const term = termState(e, today)
  const openApprovals = approvals.filter((a) => a.status === 'Open').length
  const outstanding = sumByCurrency(invoices.filter((r) => r.stage === 'awaiting' || r.stage === 'overdue').map((r) => ({ amount: r.balance, currency: r.currency })))
  const overdueInvoices = invoices.filter((r) => r.stage === 'overdue').length
  const lastPaid = invoices.filter((r) => r.stage === 'paid').sort((a, b) => b.sortKey.localeCompare(a.sortKey))[0]
  const openTasks = tasks.filter((t) => t.status !== 'done' && t.status !== 'cancelled').length
  const showTier1 = milestones.length > 0 || e.performance_fee_default != null
  // Files kept in Drive are listed by the Drive panel (straight from the folder).
  const localDocs = driveEnabled ? documents.filter((d) => !d.drive_file_id) : documents
  const attention = attentionFor(
    {
      status: e.status,
      end_date: e.end_date,
      notice_date: e.notice_date,
      auto_renews: e.auto_renews,
      renewal_term_months: e.renewal_term_months,
      hoursUsed: hours.used,
      hoursIncluded: hours.included,
      overageThreshold: e.approval_thresholds?.hours_overage_hours ?? null,
      feesToInvoice: tier1.due,
      feesToInvoiceLabel: tier1.due ? formatMoney(tier1.uninvoiced, e.currency) : undefined,
      openApprovals,
      overdueInvoices,
    },
    today
  )

  const tabs: Array<{ value: EngagementPageTab; label: string; count?: number; hidden?: boolean }> = [
    { value: 'overview', label: 'Overview' },
    { value: 'time', label: 'Time' },
    { value: 'tasks', label: 'Tasks', count: openTasks },
    { value: 'tier1', label: 'Tier 1', count: milestones.length, hidden: !showTier1 },
    { value: 'documents', label: 'Documents', count: documents.length },
    { value: 'activity', label: 'Activity', count: touchpoints.length + meetingCount || undefined },
    { value: 'team', label: 'Team & approvals', count: openApprovals || undefined },
    { value: 'details', label: 'Details' },
  ]

  const menuItem = 'block w-full cursor-pointer rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[13px] enabled:hover:bg-[var(--surface-2)]'
  const tier1AccountIds = new Set(milestones.map((m) => m.account_id))

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/engagements', label: 'Engagements' }}
        title={e.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`status-badge status-${ENGAGEMENT_STATUS_TONE[e.status] ?? 'grey'}`}>{e.status}</span>
            {e.code ? <span className="os-mono text-xs text-[color:var(--text-2)]">{e.code}</span> : null}
            <span className="text-[color:var(--text-3)]" aria-hidden>
              ·
            </span>
            <span>{internal ? ENGAGEMENT_TYPE_LABELS[e.engagement_type] : e.end_client?.name ?? 'No client'}</span>
            {e.billed_via && e.billed_via.id !== e.end_client_account_id ? <span className="text-[color:var(--text-3)]">billed via {e.billed_via.name}</span> : null}
          </span>
        }
        actions={
          <>
            {!ended ? <StartTimerButton engagementId={e.id} accountId={e.end_client_account_id} label="Start timer" /> : null}
            <LogTimeButton engagementId={e.id} label="Log time" />
            {reportPresets.length ? <ReportPresetMenu engagementId={e.id} presets={reportPresets} /> : null}
            <div className="relative" ref={menuRef}>
              <button className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={menuOpen} aria-label="More actions" onClick={() => setMenuOpen((v) => !v)}>
                ⋯
              </button>
              {menuOpen ? (
                <div role="menu" className="absolute right-0 top-[calc(100%+4px)] z-[41] min-w-[220px] overflow-hidden rounded-control border border-[var(--border)] bg-[var(--bg)] p-1 shadow-[var(--shadow-lg)]">
                  <button role="menuitem" className={`${menuItem} text-[var(--text)]`} onClick={() => { setMenuOpen(false); setTab('details') }}>
                    Edit details
                  </button>
                  <Link role="menuitem" className={`${menuItem} text-[var(--text)] no-underline`} href={`/engagements/${e.id}/reports`}>
                    Reports
                  </Link>
                  <Link role="menuitem" className={`${menuItem} text-[var(--text)] no-underline`} href={`/invoicing/new?engagement_id=${e.id}`}>
                    New invoice
                  </Link>
                  <div className="my-1 h-px bg-[var(--border)]" />
                  <div className="os-label px-2.5 pb-1 pt-1.5">Set status</div>
                  {ENGAGEMENT_STATUSES.filter((s) => s !== e.status && s !== 'Terminated').map((s) => (
                    <button key={s} role="menuitem" disabled={busy} onClick={() => { setMenuOpen(false); void changeStatus(s) }} className={`${menuItem} text-[var(--text)]`}>
                      {s}
                    </button>
                  ))}
                  <div className="my-1 h-px bg-[var(--border)]" />
                  {e.status !== 'Terminated' ? (
                    <button role="menuitem" onClick={() => { setMenuOpen(false); setTerminateOpen(true) }} className={`${menuItem} text-[var(--text)]`}>
                      Terminate engagement
                    </button>
                  ) : null}
                  <button role="menuitem" onClick={() => { setMenuOpen(false); setDeleteOpen(true) }} className={`${menuItem} text-[var(--red-strong)]`}>
                    Delete engagement
                  </button>
                </div>
              ) : null}
            </div>
          </>
        }
      />

      {/* Summary strip: the four numbers worth a glance. Each opens the tab behind it. */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat
          label={`Hours · ${formatBillingPeriod(hours.period)}`}
          onClick={() => setTab('time')}
          sub={ended ? null : `${daysLeftInPeriod(hours.period, today)} days left in the billing month`}
        >
          <HoursBar used={hours.used} included={hours.included} />
        </Stat>
        <Stat
          label="Retainer"
          onClick={() => setTab('details')}
          sub={[e.day_rate != null ? `${formatMoney(e.day_rate, e.currency)}/day` : null, e.performance_fee_default != null ? `${formatMoney(e.performance_fee_default, e.currency)} per listing` : null].filter(Boolean).join(' · ') || 'No rates set'}
        >
          <span className={big}>
            {e.retainer_amount_monthly != null ? formatMoney(e.retainer_amount_monthly, e.currency) : '-'}
            {e.retainer_amount_monthly != null ? <span className="text-sm font-normal text-[color:var(--text-3)]">/mo</span> : null}
          </span>
        </Stat>
        <Stat label="Term" onClick={() => setTab('details')} sub={term.note ? <span className={TONE_TEXT[term.tone]}>{term.note}</span> : `Started ${shortDate(e.start_date)}`}>
          <span className="text-lg font-semibold text-[color:var(--text)]">{term.label}</span>
        </Stat>
        <Stat
          label="Outstanding"
          onClick={() => setTab('overview')}
          sub={
            overdueInvoices > 0 ? (
              <span className="text-[color:var(--red-strong)]">
                {overdueInvoices} overdue
              </span>
            ) : lastPaid ? (
              `Last paid ${lastPaid.number}`
            ) : invoices.length ? (
              `${invoices.length} invoice${invoices.length === 1 ? '' : 's'} raised`
            ) : (
              'No invoices yet'
            )
          }
        >
          <span className={`${big} ${overdueInvoices ? 'text-[color:var(--red-strong)]!' : ''}`}>
            {outstanding.length ? outstanding.map((o) => formatMoney(o.amount, o.currency)).join(' + ') : formatMoney(0, e.currency)}
          </span>
        </Stat>
      </div>

      <div className="os-card overflow-hidden">
        <nav className="flex gap-1 overflow-x-auto border-b border-[color:var(--border)] px-4 pt-2" aria-label="Engagement sections">
          {tabs
            .filter((t) => !t.hidden)
            .map((t) => {
              const active = tab === t.value
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTab(t.value)}
                  className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition ${
                    active ? 'border-[color:var(--text)] text-[color:var(--text)]' : 'border-transparent text-[color:var(--text-3)] hover:text-[color:var(--text)]'
                  }`}
                >
                  {t.label}
                  {t.count ? <span className="rounded-chip bg-[var(--surface-2)] px-2 py-0.5 text-[11px] tabular-nums text-[color:var(--text-2)]">{t.count}</span> : null}
                </button>
              )
            })}
        </nav>

        {error ? <p className="border-b border-[color:var(--border)] bg-[var(--red-dim)] px-5 py-2 text-xs text-[color:var(--red-strong)]">{error}</p> : null}

        <div className={tab === 'details' ? 'bg-[var(--surface)] p-4 sm:p-6' : 'p-4 sm:p-6'}>
          {/* OVERVIEW */}
          {tab === 'overview' ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="min-w-0 space-y-5">
                <Card title="Needs attention">
                  {attention.length === 0 ? (
                    <p className="text-sm text-[color:var(--text-3)]">{ended ? 'This engagement has ended.' : 'Nothing needs you right now.'}</p>
                  ) : (
                    <ul className="-my-1 divide-y divide-[color:var(--border)]">
                      {attention.map((a) => (
                        <li key={a.key} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                          <span className="flex items-center gap-2.5 text-sm">
                            <span className={`h-2 w-2 shrink-0 rounded-pill ${a.tone === 'late' ? 'bg-[var(--red)]' : 'bg-[var(--amber)]'}`} aria-hidden />
                            <span className="text-[color:var(--text)]">{a.text}</span>
                          </span>
                          {a.action?.href ? (
                            <Link href={a.action.href} className="btn btn-ghost btn-sm">
                              {a.action.label}
                            </Link>
                          ) : a.action ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => (a.key === 'hours' && a.action?.tab === 'team' ? requestOverage() : setTab(resolveEngagementTab(a.action?.tab)))}
                            >
                              {a.action.label}
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>

                {retainers.length > 0 || e.retainer_amount_monthly != null ? (
                  <Card
                    title="Retainers"
                    flush
                    action={
                      <span className="flex gap-1">
                        <Link href={`/quotes/new?engagement_id=${e.id}`} className="btn btn-ghost btn-sm" title="A proposal with monthly lines: the client accepts and sets up Direct Debit">
                          New proposal
                        </Link>
                        <Link href={`/retainers/new?engagement_id=${e.id}`} className="btn btn-ghost btn-sm" title="Starts billing straight away">
                          New retainer
                        </Link>
                      </span>
                    }
                  >
                    <RetainerLinkList
                      rows={retainers}
                      empty="No retainer bills this engagement yet. Add a monthly line to a proposal on this engagement, or set one up by hand."
                    />
                  </Card>
                ) : null}

                <Card
                  title="Invoices"
                  flush
                  action={
                    <Link href={`/invoicing/new?engagement_id=${e.id}`} className="btn btn-ghost btn-sm">
                      New invoice
                    </Link>
                  }
                >
                  {invoices.length === 0 ? (
                    <p className="px-5 pb-5 text-sm text-[color:var(--text-3)]">No invoices raised against this engagement yet.</p>
                  ) : (
                    <ul className="divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
                      {invoices.slice(0, 6).map((r) => (
                        <li key={r.id}>
                          <Link href={`/invoicing/${r.id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-[var(--surface-2)]">
                            <span className="min-w-0 flex-1">
                              <span className="os-mono block text-[13px] text-[color:var(--text)]">{r.number}</span>
                              <span className="block text-xs text-[color:var(--text-3)]">
                                {r.issueLabel}
                                {r.dueNote ? <span className={r.dueTone === 'late' ? ' text-[color:var(--red-strong)]' : ''}> · {r.dueNote}</span> : null}
                              </span>
                            </span>
                            <span className="text-right text-sm font-semibold tabular-nums text-[color:var(--text)]">{formatMoney(r.stage === 'paid' || r.stage === 'cancelled' ? r.total : r.balance, r.currency)}</span>
                            <span className={`inline-flex w-[6.5rem] justify-center rounded-chip px-2 py-0.5 text-[11px] font-semibold ${STAGE_PILL[r.stage]}`}>{r.statusLabel}</span>
                          </Link>
                        </li>
                      ))}
                      {invoices.length > 6 ? (
                        <li className="px-5 py-2.5 text-xs text-[color:var(--text-3)]">
                          <Link href="/invoicing" className="text-[color:var(--accent-strong)]">
                            {invoices.length - 6} more on the invoices page
                          </Link>
                        </li>
                      ) : null}
                    </ul>
                  )}
                </Card>

                <Card
                  title="Projects"
                  flush
                  action={
                    <Link href={`/projects/new?engagement_id=${e.id}`} className="btn btn-ghost btn-sm">
                      New project
                    </Link>
                  }
                >
                  {projects.length === 0 ? (
                    <p className="px-5 pb-5 text-sm text-[color:var(--text-3)]">No projects yet. The engagement holds the commercials; projects hold the delivery plan: phases, milestones and a task board.</p>
                  ) : (
                    <ul className="divide-y divide-[color:var(--border)] border-t border-[color:var(--border)]">
                      {projects.map((p) => {
                        const pct = p.tasks ? Math.round((p.done / p.tasks) * 100) : 0
                        return (
                          <li key={p.id}>
                            <Link href={`/projects/records/${p.id}`} className="flex items-center gap-4 px-5 py-2.5 hover:bg-[var(--surface-2)]">
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-semibold text-[color:var(--text)]">{p.name}</span>
                                <span className="block truncate text-xs text-[color:var(--text-3)]">
                                  {[p.next ? `Next: ${p.next.title}, ${shortDate(p.next.date)}` : p.end ? `Due ${shortDate(p.end)}` : 'No end date', `${fmtHours(p.hours)}h logged`].join(' · ')}
                                </span>
                              </span>
                              <span className="hidden w-32 sm:block">
                                <span className="flex justify-between text-xs tabular-nums text-[color:var(--text-3)]">
                                  <span>
                                    {p.done}/{p.tasks} tasks
                                  </span>
                                  <span>{pct}%</span>
                                </span>
                                <span className="mt-1 block h-1.5 overflow-hidden rounded-pill bg-[var(--surface-3)]">
                                  <span className="block h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                                </span>
                              </span>
                              <span className={`status-badge status-${PROJECT_TONE[p.status] ?? 'grey'}`}>{PROJECT_LABEL[p.status] ?? p.status}</span>
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Card>

                <Card
                  title="Recent activity"
                  action={
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab('activity')}>
                      All activity
                    </button>
                  }
                >
                  {touchpoints.length === 0 ? (
                    <p className="text-sm text-[color:var(--text-3)]">No calls, emails or meetings logged.</p>
                  ) : (
                    <ul className="-my-1 divide-y divide-[color:var(--border)]">
                      {touchpoints.slice(0, 4).map((t) => (
                        <li key={t.id} className="flex items-baseline gap-3 py-2 text-sm">
                          <span className="w-16 shrink-0 text-xs text-[color:var(--text-3)]">{shortDate(t.occurred_at, { year: false })}</span>
                          <span className="min-w-0 flex-1 truncate text-[color:var(--text)]">{t.subject}</span>
                          <span className="shrink-0 text-xs text-[color:var(--text-3)]">{t.type}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              <aside className="min-w-0 space-y-5">
                <Card
                  title="Details"
                  action={
                    <button type="button" className="text-xs font-semibold text-[color:var(--accent-strong)]" onClick={() => setTab('details')}>
                      Edit
                    </button>
                  }
                >
                  <Fact label="Type">{ENGAGEMENT_TYPE_LABELS[e.engagement_type]}</Fact>
                  {!internal ? <Fact label="Client">{e.end_client?.name ?? '-'}</Fact> : null}
                  {!internal ? <Fact label="Billed via">{e.billed_via?.name ?? 'Direct'}</Fact> : null}
                  <Fact label="Allowance">{e.included_hours_monthly != null ? `${fmtHours(e.included_hours_monthly)}h a month` : 'None'}</Fact>
                  <Fact label="Billing month">{(e.billing_month_start_day ?? 1) === 1 ? 'Calendar month' : `From the ${e.billing_month_start_day}th`}</Fact>
                  <Fact label="Started">{shortDate(e.start_date)}</Fact>
                  <Fact label="Notice">{e.notice_period_days ? `${e.notice_period_days} days${e.notice_date ? `, by ${shortDate(e.notice_date)}` : ''}` : 'Not set'}</Fact>
                  <Fact label="Renewal">{e.auto_renews ? `Auto, ${e.renewal_term_months ?? 12} months` : 'Manual'}</Fact>
                  {e.notes ? <p className="mt-3 line-clamp-4 whitespace-pre-line border-t border-[color:var(--border)] pt-3 text-xs text-[color:var(--text-2)]">{e.notes}</p> : null}
                </Card>

                <Card
                  title="Team"
                  action={
                    <button type="button" className="text-xs font-semibold text-[color:var(--accent-strong)]" onClick={() => setTab('team')}>
                      Manage
                    </button>
                  }
                >
                  {contributors.filter((c) => c.is_active).length === 0 ? (
                    <p className="text-sm text-[color:var(--text-3)]">Just you.</p>
                  ) : (
                    <ul className="space-y-2">
                      {contributors
                        .filter((c) => c.is_active)
                        .map((c) => (
                          <li key={c.id} className="flex items-center gap-2.5 text-sm">
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-pill bg-[var(--surface-2)] text-[11px] font-semibold text-[color:var(--text-2)]">
                              {(c.person?.full_name ?? '?')
                                .split(' ')
                                .map((w) => w[0])
                                .slice(0, 2)
                                .join('')}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[color:var(--text)]">{c.person?.full_name ?? '-'}</span>
                              {c.role ? <span className="block text-xs text-[color:var(--text-3)]">{c.role}</span> : null}
                            </span>
                          </li>
                        ))}
                    </ul>
                  )}
                </Card>

                <Card title="Client reports">
                  <p className="text-sm text-[color:var(--text-2)]">
                    Tasks, meetings, calls, emails and every hour logged for a week or month, as a PDF ready to send.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {reportPresets.length ? <ReportPresetMenu engagementId={e.id} presets={reportPresets} label="Create report" /> : null}
                    <Link className="btn btn-text btn-sm" href={`/engagements/${e.id}/reports`}>
                      All reports
                    </Link>
                  </div>
                </Card>
              </aside>
            </div>
          ) : null}

          {/* TIME */}
          {tab === 'time' ? (
            <TimeLedger
              rows={timeEntries}
              scope={{ engagement_id: e.id }}
              engagement={{
                id: e.id,
                code: e.code ?? null,
                name: e.name,
                included_hours_monthly: e.included_hours_monthly,
                end_client_account_id: e.end_client_account_id,
                start_date: e.start_date,
                billing_month_start_day: e.billing_month_start_day ?? 1,
              }}
              hoursThisMonth={detail.hoursThisMonth}
              initialPeriod={initialPeriod}
            />
          ) : null}

          {/* TASKS */}
          {tab === 'tasks' ? (
            <EngagementTasksClient
              engagementId={e.id}
              initialTasks={tasks}
              minutesByTask={minutesByTask}
              people={people.map((p) => ({ id: p.id, name: p.full_name }))}
              backHref={`/engagements/${e.id}?tab=tasks`}
            />
          ) : null}

          {/* TIER 1: the three gates per account, fee and invoice on one row */}
          {tab === 'tier1' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-[color:var(--text-2)]">
                  <strong className="text-[color:var(--text)]">{tier1.completed}</strong> of {tier1.tracked} accounts through all three gates
                  {tier1.due ? (
                    <>
                      {' · '}
                      <strong className="text-[color:var(--amber-strong)]">{formatMoney(tier1.uninvoiced, e.currency)}</strong> to invoice
                    </>
                  ) : null}
                </p>
                <div className="flex items-center gap-2">
                  <select className="os-select text-sm" value={addAccountId} onChange={(ev) => setAddAccountId(ev.target.value)} aria-label="Account to add">
                    <option value="">Add an account…</option>
                    {accounts
                      .filter((a) => !tier1AccountIds.has(a.id))
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                  <button className="btn btn-primary btn-sm" onClick={addTier1} disabled={!addAccountId}>
                    Add
                  </button>
                </div>
              </div>
              {milestones.length === 0 ? (
                <div className="rounded-card border border-dashed border-[color:var(--border)] px-6 py-10 text-center text-sm text-[color:var(--text-3)]">
                  No Tier 1 accounts yet. Add the accounts this engagement is paid on.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-card border border-[color:var(--border)]">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-[color:var(--border)] bg-[var(--surface-2)] text-left">
                        <th className="os-label py-3 pl-4 pr-3">Account</th>
                        {GATES.map(([, lbl]) => (
                          <th key={lbl} className="os-label px-3 py-3">
                            {lbl}
                          </th>
                        ))}
                        <th className="os-label px-3 py-3 text-right">Fee</th>
                        <th className="os-label py-3 pl-3 pr-4 text-right">Invoice</th>
                      </tr>
                    </thead>
                    <tbody>
                      {milestones.map((m) => (
                        <tr key={m.id} className="group border-b border-[color:var(--border)] last:border-b-0">
                          <td className="py-3 pl-4 pr-3">
                            <span className="font-semibold text-[color:var(--text)]">{m.account?.name ?? '-'}</span>
                            <span className="flex items-center gap-2 text-xs text-[color:var(--text-3)]">
                              {m.account?.channel ?? 'No channel'}
                              <button type="button" className="hidden text-[color:var(--red-strong)] group-hover:inline" onClick={() => setRemoveTier1Row(m)}>
                                Remove
                              </button>
                            </span>
                          </td>
                          {GATES.map(([field, lbl]) => {
                            const v = (m[field] as string | null) ?? ''
                            return (
                              <td key={field} className="px-3 py-3">
                                <label className={`flex items-center gap-2 rounded-control border px-2 py-1 ${v ? 'border-[color:var(--green)] bg-[var(--green-dim)]' : 'border-[color:var(--border)]'}`}>
                                  <span className={`h-2 w-2 shrink-0 rounded-pill ${v ? 'bg-[var(--green)]' : 'bg-[var(--surface-3)]'}`} aria-hidden />
                                  <input
                                    type="date"
                                    value={v}
                                    aria-label={`${lbl} for ${m.account?.name ?? 'account'}`}
                                    onChange={(ev) => setGate(m, field, ev.target.value)}
                                    className="w-[8.5rem] bg-transparent text-xs text-[color:var(--text)] outline-none"
                                  />
                                </label>
                              </td>
                            )
                          })}
                          <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{m.performance_fee != null ? formatMoney(m.performance_fee, e.currency) : '-'}</td>
                          <td className="whitespace-nowrap py-3 pl-3 pr-4 text-right">
                            {m.fee_invoice_id ? (
                              <Link className="btn btn-ghost btn-sm" href={`/invoicing/${m.fee_invoice_id}`}>
                                View invoice
                              </Link>
                            ) : m.is_complete ? (
                              <button className="btn btn-primary btn-sm" onClick={() => raiseInvoice(m)}>
                                Raise invoice
                              </button>
                            ) : (
                              <span className="text-xs text-[color:var(--text-3)]">{GATES.filter(([f]) => m[f]).length}/3 gates</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}

          {/* DOCUMENTS: uploads, generated reports and information requests */}
          {tab === 'documents' ? (
            <div className="space-y-6">
              {driveEnabled ? (
                <DriveFilesPanel
                  target="engagement"
                  id={e.id}
                  ownLabel="This engagement"
                  related={[
                    ...(e.end_client ? [{ target: 'account' as const, id: e.end_client.id, label: e.end_client.name, kind: 'Client' }] : []),
                    ...(e.billed_via && e.billed_via.id !== e.end_client?.id ? [{ target: 'account' as const, id: e.billed_via.id, label: e.billed_via.name, kind: 'Billed via' }] : []),
                  ]}
                  description="Contracts, annexes, decks and anything else for this engagement, saved in the Trailhead Shared Drive. Files added in Drive show up here too."
                  onChange={() => router.refresh()}
                />
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-[color:var(--text-3)]">
                  {driveEnabled ? 'Reports and older uploads kept in Trailhead OS.' : 'Contracts, annexes, weekly updates and anything else for this engagement. Up to 25 MB.'}
                </p>
                <div className="flex gap-2">
                  <Link className="btn btn-ghost btn-sm" href={`/engagements/${e.id}/reports`}>
                    Generate report
                  </Link>
                  {driveEnabled ? null : (
                  <label className={`btn btn-primary btn-sm ${uploading ? 'cursor-default! opacity-60' : ''}`}>
                    {uploading ? 'Uploading…' : 'Upload'}
                    <input
                      type="file"
                      className="hidden"
                      disabled={uploading}
                      onChange={(ev) => {
                        const file = ev.target.files?.[0]
                        if (file) uploadDoc(file)
                        ev.target.value = ''
                      }}
                    />
                  </label>
                  )}
                </div>
              </div>

              {localDocs.length === 0 ? (
                <div className="rounded-card border border-dashed border-[color:var(--border)] px-6 py-10 text-center text-sm text-[color:var(--text-3)]">{driveEnabled ? 'No reports yet.' : 'No documents yet.'}</div>
              ) : (
                <ul className="divide-y divide-[color:var(--border)] overflow-hidden rounded-card border border-[color:var(--border)]">
                  {localDocs.map((d) => (
                    <li key={d.id} className="group flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--surface-2)]">
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left disabled:cursor-default"
                        disabled={!d.file_path}
                        onClick={() => setPreviewDoc(d)}
                        title={d.file_path ? 'Preview' : undefined}
                      >
                        <span className="block truncate text-sm font-semibold text-[color:var(--text)]">{d.title ?? d.file_name ?? 'Untitled'}</span>
                        <span className="block text-xs text-[color:var(--text-3)]">
                          {DOC_TYPE_LABEL[d.type] ?? d.type}
                          {d.week_start ? ` · week of ${shortDate(d.week_start, { year: false })}` : ''} · {formatDate(d.created_at)}
                          {d.size_bytes ? ` · ${fmtBytes(d.size_bytes)}` : ''}
                        </span>
                      </button>
                      <span className="flex shrink-0 gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                        {d.file_path ? (
                          <a href={`/api/engagements/${e.id}/documents/${d.id}`} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
                            Download
                          </a>
                        ) : null}
                        <button className="btn btn-danger btn-sm" onClick={() => deleteDoc(d.id)}>
                          Delete
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <div>
                <h3 className="mb-2 text-sm font-semibold text-[color:var(--text)]">Information requests</h3>
                <LinkedRfis scope="engagement" id={e.id} />
              </div>
            </div>
          ) : null}

          {/* ACTIVITY */}
          {tab === 'activity' ? (
            <div className="flex flex-col gap-5">
              {meetingsPanel}
              <TouchpointTimeline initialTouchpoints={touchpoints} engagementId={e.id} title="Interactions" description="Calls, emails and meetings on this engagement." />
              <WhatsAppTimeline conversations={whatsappConversations} engagementId={e.id} accountId={e.end_client_account_id} />
            </div>
          ) : null}

          {/* TEAM & APPROVALS */}
          {tab === 'team' ? (
            <div className="space-y-6">
              <section>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[color:var(--text)]">Contributors</h3>
                    <p className="text-xs text-[color:var(--text-3)]">Rates are fixed per engagement. Changing someone’s default rate later won’t change these.</p>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => { resetContributorForm(); setError(''); setShowAddContributor(true) }}>
                    Add contributor
                  </button>
                </div>
                {contributors.length === 0 ? (
                  <div className="rounded-card border border-dashed border-[color:var(--border)] px-6 py-8 text-center text-sm text-[color:var(--text-3)]">No contributors yet.</div>
                ) : (
                  <div className="overflow-x-auto rounded-card border border-[color:var(--border)]">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="border-b border-[color:var(--border)] bg-[var(--surface-2)] text-left">
                          <th className="os-label py-3 pl-4 pr-3">Person</th>
                          <th className="os-label px-3 py-3">Role</th>
                          <th className="os-label px-3 py-3 text-right">Rate £/h</th>
                          <th className="os-label py-3 pl-3 pr-4">Active</th>
                        </tr>
                      </thead>
                      <tbody>
                        {contributors.map((c) => (
                          <tr key={c.id} className={`border-b border-[color:var(--border)] last:border-b-0 ${c.is_active ? '' : 'opacity-50'}`}>
                            <td className="py-2.5 pl-4 pr-3">
                              <span className="font-semibold text-[color:var(--text)]">{c.person?.full_name ?? '-'}</span>
                              {c.person?.email ? <span className="block text-xs text-[color:var(--text-3)]">{c.person.email}</span> : null}
                            </td>
                            <td className="px-3 py-2.5">
                              <input
                                className="os-input w-full px-2 py-1 text-sm"
                                defaultValue={c.role ?? ''}
                                placeholder="Role"
                                onBlur={(ev) => {
                                  const v = ev.target.value.trim()
                                  if (v !== (c.role ?? '')) patchContributor(c.id, { role: v || null })
                                }}
                              />
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <input
                                type="number"
                                className="os-input w-[90px] px-2 py-1 text-right text-sm"
                                defaultValue={c.hourly_rate_gbp}
                                onBlur={(ev) => {
                                  const v = Number(ev.target.value)
                                  if (!Number.isNaN(v) && v !== c.hourly_rate_gbp) patchContributor(c.id, { hourly_rate_gbp: v })
                                }}
                              />
                            </td>
                            <td className="py-2.5 pl-3 pr-4">
                              <input type="checkbox" className="h-4 w-4 accent-[var(--accent-strong)]" checked={c.is_active} onChange={(ev) => patchContributor(c.id, { is_active: ev.target.checked })} aria-label="Active" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[color:var(--text)]">Approval requests</h3>
                    <p className="text-xs text-[color:var(--text-3)]">Overage, listing fees, travel and anything else over the thresholds in Details.</p>
                  </div>
                  {!requestOpen ? (
                    <button className="btn btn-ghost btn-sm" onClick={() => setRequestOpen(true)}>
                      New request
                    </button>
                  ) : null}
                </div>

                {requestOpen ? (
                  <div className="mb-4 rounded-card border border-[color:var(--border)]">
                    <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-[12rem_10rem_minmax(0,1fr)]">
                      <label className="block text-sm">
                        <span className="field-label block">Type</span>
                        <select className="os-select mt-1.5 w-full" value={reqType} onChange={(ev) => setReqType(ev.target.value as ApprovalType)}>
                          {(Object.keys(APPROVAL_TYPE_LABELS) as ApprovalType[]).map((t) => (
                            <option key={t} value={t}>
                              {APPROVAL_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block text-sm">
                        <span className="field-label block">Amount ({e.currency})</span>
                        <input type="number" className="os-input mt-1.5 w-full" value={reqAmount} onChange={(ev) => setReqAmount(ev.target.value)} placeholder="Optional" />
                      </label>
                      <label className="block text-sm">
                        <span className="field-label block">What and why</span>
                        <input className="os-input mt-1.5 w-full" value={reqDesc} onChange={(ev) => setReqDesc(ev.target.value)} />
                      </label>
                    </div>
                    <div className="flex justify-end gap-2 border-t border-[color:var(--border)] bg-[var(--surface)] px-4 py-3">
                      <button className="btn btn-ghost btn-sm" onClick={() => setRequestOpen(false)}>
                        Cancel
                      </button>
                      <button className="btn btn-primary btn-sm" onClick={createApprovalReq}>
                        Create request
                      </button>
                    </div>
                  </div>
                ) : null}

                {approvals.length === 0 ? (
                  <div className="rounded-card border border-dashed border-[color:var(--border)] px-6 py-8 text-center text-sm text-[color:var(--text-3)]">No approval requests yet.</div>
                ) : (
                  <ul className="divide-y divide-[color:var(--border)] overflow-hidden rounded-card border border-[color:var(--border)]">
                    {approvals.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-[color:var(--text)]">
                            {APPROVAL_TYPE_LABELS[a.type]}
                            {a.amount != null ? <span className="font-normal text-[color:var(--text-2)]"> · {formatMoney(a.amount, a.currency)}</span> : null}
                          </span>
                          <span className="block text-xs text-[color:var(--text-3)]">
                            {formatDate(a.requested_at)}
                            {a.description ? ` · ${a.description}` : ''}
                            {a.decision_notes ? ` · ${a.decision_notes}` : ''}
                          </span>
                        </span>
                        <span className={`status-badge status-${APPROVAL_TONE[a.status] ?? 'grey'}`}>{a.status}</span>
                        {a.status === 'Open' ? (
                          <span className="flex flex-wrap gap-1">
                            <button className="btn btn-ghost btn-sm" onClick={() => emailApprovalReq(a.id)}>
                              {emailed === a.id ? 'Emailed' : 'Email approver'}
                            </button>
                            <button className="btn btn-ghost btn-sm" onClick={() => decideApprovalReq(a.id, 'approve')}>
                              Approve
                            </button>
                            <button className="btn btn-ghost btn-sm" onClick={() => decideApprovalReq(a.id, 'decline')}>
                              Decline
                            </button>
                            <button className="btn btn-ghost btn-sm" onClick={() => decideApprovalReq(a.id, 'withdraw')}>
                              Withdraw
                            </button>
                          </span>
                        ) : a.gmail_thread_id ? (
                          <Link className="btn btn-ghost btn-sm" href="/inbox">
                            View thread
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          ) : null}

          {/* DETAILS: server-rendered settings cards */}
          {tab === 'details' ? (
            <div className="mx-auto max-w-[880px] space-y-5">
              {detailsPanel}
              <section className="os-card overflow-hidden">
                <header className="px-5 pt-5 sm:px-6">
                  <h2 className="text-base font-semibold text-[color:var(--text)]">End or remove</h2>
                  <p className="mt-1 text-sm text-[color:var(--text-2)]">Terminate keeps everything and stops the clock. Delete is for mistakes and duplicates.</p>
                </header>
                <div className="flex flex-wrap gap-2 px-5 pb-5 pt-4 sm:px-6">
                  {e.status !== 'Terminated' ? (
                    <button className="btn btn-ghost btn-sm" onClick={() => setTerminateOpen(true)}>
                      Terminate engagement
                    </button>
                  ) : null}
                  <button className="btn btn-danger btn-sm" onClick={() => setDeleteOpen(true)}>
                    Delete engagement
                  </button>
                </div>
              </section>
            </div>
          ) : null}
        </div>
      </div>

      {showAddContributor ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[var(--navy)]/45 px-4 py-[60px]"
          onClick={(ev) => {
            if (ev.target === ev.currentTarget) setShowAddContributor(false)
          }}
        >
          <div className="os-card w-full max-w-[460px] overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="text-base font-semibold text-[color:var(--text)]">Add contributor</h2>
            </div>
            <div className="grid gap-3 px-5 pb-5 pt-4">
              <label className="block text-sm">
                <span className="field-label block">Person</span>
                <select className="os-select mt-1.5 w-full" value={personPick} onChange={(ev) => setPersonPick(ev.target.value)}>
                  <option value="">Choose…</option>
                  {availablePeople.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name}
                      {p.email ? ` · ${p.email}` : ''}
                    </option>
                  ))}
                  <option value="__new__">Someone new…</option>
                </select>
              </label>
              {personPick === '__new__' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className="field-label block">Full name</span>
                    <input className="os-input mt-1.5 w-full" value={newName} onChange={(ev) => setNewName(ev.target.value)} />
                  </label>
                  <label className="block text-sm">
                    <span className="field-label block">Email</span>
                    <input className="os-input mt-1.5 w-full" value={newEmail} onChange={(ev) => setNewEmail(ev.target.value)} placeholder="Optional" />
                  </label>
                </div>
              ) : null}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="field-label block">Role</span>
                  <input className="os-input mt-1.5 w-full" value={cRole} onChange={(ev) => setCRole(ev.target.value)} placeholder="e.g. Engineer" />
                </label>
                <label className="block text-sm">
                  <span className="field-label block">Rate £/h</span>
                  <input type="number" className="os-input mt-1.5 w-full" value={cRate} onChange={(ev) => setCRate(ev.target.value)} placeholder="0 for volunteer" />
                </label>
              </div>
              {error ? <p className="m-0 text-xs text-[var(--red-strong)]">{error}</p> : null}
            </div>
            <div className="flex justify-end gap-2 border-t border-[color:var(--border)] bg-[var(--surface)] px-5 py-3">
              <button className="btn btn-ghost btn-sm" onClick={() => setShowAddContributor(false)} disabled={savingContributor}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" onClick={submitContributor} disabled={savingContributor}>
                {savingContributor ? 'Adding…' : 'Add contributor'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={!!removeTier1Row}
        onOpenChange={(o) => {
          if (!o) setRemoveTier1Row(null)
        }}
        title="Remove from Tier 1?"
        description={`${removeTier1Row?.account?.name ?? 'This account'} and its gate dates come off this engagement.`}
        confirmLabel="Remove"
        variant="destructive"
        onConfirm={() => removeTier1Row && void removeTier1(removeTier1Row.account_id)}
      />

      <ConfirmDialog
        open={terminateOpen}
        onOpenChange={setTerminateOpen}
        title="Terminate engagement?"
        description={`This sets ${e.name} to Terminated with an end date of today. Time, milestones, approvals and documents are all kept, and you can still open the engagement.`}
        confirmLabel="Terminate"
        variant="warning"
        loading={busy}
        onConfirm={terminate}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete engagement?"
        description={`Permanently delete ${e.name}. Projects and time entries are unlinked but kept; milestones, approval requests and documents are deleted.`}
        banner={
          <div className="flex gap-2 rounded-control border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-[12.5px] leading-[1.45] text-[var(--text-2)]">
            <span aria-hidden className="shrink-0 font-bold text-[var(--accent-strong)]">
              ⓘ
            </span>
            <span>
              Most of the time, use <strong className="text-[var(--text)]">Terminate</strong> instead. It keeps everything. Delete is for engagements created by mistake.
            </span>
          </div>
        }
        confirmLabel="Delete engagement"
        variant="destructive"
        items={deleteItems}
        itemsLabel="What happens to linked records"
        confirmPhrase={e.name}
        confirmPhraseLabel="Type the engagement name to confirm"
        loading={busy}
        onConfirm={doDelete}
      />

      <DocumentPreviewDrawer engagementId={e.id} doc={previewDoc} onClose={() => setPreviewDoc(null)} />
    </div>
  )
}
