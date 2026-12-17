'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from 'react'
import Link from 'next/link'
import { useVirtualizer } from '@tanstack/react-virtual'
import { apiFetch } from '@/lib/api-fetch'
import { createClient } from '@/lib/supabase/client'
import type { EmailLog, EmailThread } from '@/lib/types'
import { isUnreadInboxThread, MAIL_UNREAD_EVENT, type MailUnreadEventDetail } from '@/lib/mail/unread-count'
import Modal from '@/components/ui/Modal'
import PageHeader from '@/components/ui/PageHeader'

type LiveStatus = 'connecting' | 'live' | 'offline'
import ComposeModal, { type ComposePayload } from './ComposeModal'
import SafeEmailHtml from '../SafeEmailHtml'
import EmailOpenBadge, { ThreadOpenMark } from '@/components/os/inbox/EmailOpenBadge'
import InviteCard, { looksLikeInvite } from './InviteCard'
import EntityCombobox from '../EntityCombobox'
import CallInviteDialog from '../calls/CallInviteDialog'
import ContactFromEmailDialog, { type SavedContact } from './ContactFromEmailDialog'
import type { CallInviteDraft } from '@/app/(os)/calls/actions'

type Named = { id: string; name: string }
type ContactOpt = { id: string; name: string; email: string | null; account_id: string | null }
type Folder = 'inbox' | 'unread' | 'all' | 'starred' | 'unmatched' | 'sent' | 'archived' | 'trash' | 'drafts' | 'scheduled'
type RemoteThread = EmailThread & { remote?: boolean }
type DraftSummary = { id: string; thread_id?: string; to: string; subject: string; snippet: string }
type ScheduledRow = { id: string; send_at: string; payload: { to?: string; subject?: string } }
type ComposeConfig = {
  title?: string
  to?: string[]
  cc?: string[]
  subject?: string
  body?: string
  attachments?: Array<{ filename: string; contentType: string; dataBase64: string }>
  threadId?: string
  inReplyTo?: string
  accountId?: string | null
  draftId?: string
  signature?: string
}

const FOLDER_GROUPS: Array<{ label: string; folders: Array<{ key: Folder; label: string }> }> = [
  {
    label: 'Mail',
    folders: [
      { key: 'inbox', label: 'Inbox' },
      { key: 'unread', label: 'Unread' },
      { key: 'starred', label: 'Starred' },
      { key: 'sent', label: 'Sent' },
      { key: 'drafts', label: 'Drafts' },
      { key: 'scheduled', label: 'Scheduled' },
    ],
  },
  {
    label: 'CRM',
    folders: [
      { key: 'unmatched', label: 'Needs linking' },
    ],
  },
  {
    label: 'More',
    folders: [
      { key: 'archived', label: 'Archived' },
      { key: 'all', label: 'All mail' },
      { key: 'trash', label: 'Trash' },
    ],
  },
]

/** Inbox and Unread split people from notifications, like Gmail's Primary tab. */
type Tab = 'people' | 'updates'
const TABBED: Folder[] = ['inbox', 'unread']

type SyncStatus = { syncedAt: string | null; error: string | null; needsReconnect: boolean }

function agoLabel(iso: string | null, now: number) {
  if (!iso) return null
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60000))
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 48) return `${hrs} hr ago`
  return `${Math.round(hrs / 24)} days ago`
}

// --- Undo send (client-side 10s delay) --------------------------------------
// The timer lives at MODULE scope so navigating away from /inbox within the app
// doesn't cancel a pending send. A beforeunload warning covers a real tab close.
const UNDO_MS = 10_000
let pendingSend: { payload: ComposePayload; timer: ReturnType<typeof setTimeout> } | null = null
let notifyAfterSend: (() => void) | null = null

function warnUnload(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = '' }

async function firePendingSend(payload: ComposePayload) {
  const json = (b: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
  try {
    if (payload.draftId) {
      // The send call rewrites the draft with the final content (incl.
      // attachments and the open-tracking pixel), then sends it via drafts.send
      // so Gmail cleans up the draft itself.
      await fetch(`/api/gmail/drafts/${payload.draftId}`, json({ send: true, to: payload.to, cc: payload.cc, bcc: payload.bcc, subject: payload.subject, body: payload.body, attachments: payload.attachments, thread_id: payload.thread_id, in_reply_to: payload.in_reply_to, account_id: payload.account_id, contact_id: payload.contact_id, track: payload.track }))
    } else {
      await fetch('/api/gmail/send', json({ to: payload.to, cc: payload.cc, bcc: payload.bcc, subject: payload.subject, body: payload.body, attachments: payload.attachments, reply_to_message_id: payload.thread_id, account_id: payload.account_id, contact_id: payload.contact_id, track: payload.track }))
    }
  } finally {
    pendingSend = null
    if (typeof window !== 'undefined') window.removeEventListener('beforeunload', warnUnload)
    notifyAfterSend?.()
  }
}
function startUndoSend(payload: ComposePayload) {
  if (pendingSend) { clearTimeout(pendingSend.timer); void firePendingSend(pendingSend.payload) }
  window.addEventListener('beforeunload', warnUnload)
  pendingSend = { payload, timer: setTimeout(() => { void firePendingSend(payload) }, UNDO_MS) }
}
function cancelUndoSend(): ComposePayload | null {
  if (!pendingSend) return null
  clearTimeout(pendingSend.timer)
  window.removeEventListener('beforeunload', warnUnload)
  const p = pendingSend.payload
  pendingSend = null
  return p
}

// Bulk actions and their labels for the selection bar.
const BULK_ACTIONS: Array<{ action: string; label: string }> = [
  { action: 'archive', label: '🗄 Archive' },
  { action: 'read', label: 'Mark read' },
  { action: 'unread', label: 'Mark unread' },
  { action: 'star', label: '★ Star' },
  { action: 'trash', label: '🗑 Trash' },
]

const SHORTCUTS: Array<{ keys: string; desc: string }> = [
  { keys: 'j / k', desc: 'Move down / up' },
  { keys: 'Enter / o', desc: 'Open thread' },
  { keys: 'Double click / v', desc: 'Open in full view' },
  { keys: 'e', desc: 'Archive' },
  { keys: 's', desc: 'Star' },
  { keys: 'r or ⌘R', desc: 'Reply' },
  { keys: 'a or ⌘⇧R', desc: 'Reply all' },
  { keys: 'f or ⌘⇧F', desc: 'Forward' },
  { keys: 'Shift + U or ⌘⇧U', desc: 'Mark unread' },
  { keys: '# or Delete', desc: 'Trash' },
  { keys: 'x', desc: 'Select / deselect' },
  { keys: '/', desc: 'Search' },
  { keys: 'c', desc: 'Compose' },
  { keys: 'Esc', desc: 'Leave full view / close / deselect' },
  { keys: '?', desc: 'This help' },
]

function formatSize(bytes: number) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function arrayBufferToBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function timeLabel(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?'
}

export default function InboxClient({
  initialThreads,
  accounts,
  contacts,
  connected,
  selfEmail,
  selfEmails = [],
  signature = '',
  syncStatus = { syncedAt: null, error: null, needsReconnect: false },
  seat = false,
}: {
  initialThreads: EmailThread[]
  accounts: Named[]
  contacts: ContactOpt[]
  connected: boolean
  selfEmail: string
  selfEmails?: string[]
  signature?: string
  syncStatus?: SyncStatus
  /**
   * The Sales Lead / Team member Inbox (/sales/inbox): their own mailbox, no
   * account linking, scheduled send or add-to-CRM (all owner-only areas).
   */
  seat?: boolean
}) {
  const folderGroups = seat
    ? FOLDER_GROUPS.filter((g) => g.label !== 'CRM').map((g) => ({ ...g, folders: g.folders.filter((f) => f.key !== 'scheduled') }))
    : FOLDER_GROUPS
  const settingsHref = seat ? '/sales/settings' : '/calendar/integrations'
  const [composeConfig, setComposeConfig] = useState<ComposeConfig | null>(null)
  const [undoPayload, setUndoPayload] = useState<ComposePayload | null>(null)
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  const [scheduled, setScheduled] = useState<ScheduledRow[]>([])
  const [remoteResults, setRemoteResults] = useState<RemoteThread[]>([])
  const [remoteActive, setRemoteActive] = useState<RemoteThread | null>(null)
  const [searchingAll, setSearchingAll] = useState(false)
  const [threads, setThreads] = useState(initialThreads)
  const [folder, setFolder] = useState<Folder>('inbox')
  const [tab, setTab] = useState<Tab>('people')
  const [sync, setSync] = useState<SyncStatus>(syncStatus)
  const [syncNote, setSyncNote] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [kbdNav, setKbdNav] = useState(false)
  const [expandedMsgs, setExpandedMsgs] = useState<Set<string>>(new Set())
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  const [search, setSearch] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<EmailLog[]>([])
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('connecting')
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [cursorIndex, setCursorIndex] = useState(0)
  const [showHelp, setShowHelp] = useState(false)
  const [replyAllMode, setReplyAllMode] = useState(false)
  // Narrow screens: folders live in a drawer, and the message replaces the list.
  const [foldersOpen, setFoldersOpen] = useState(false)
  const [readerMenuOpen, setReaderMenuOpen] = useState(false)
  // Full view: the open conversation takes the whole mail panel (folders and
  // list hidden). Entered by double-clicking a row, left by Back or Esc.
  const [fullView, setFullView] = useState(false)
  // Call invite: who it's for. `null` = closed.
  const [invite, setInvite] = useState<{ to: string[]; title: string; greetingName: string | null; contactId: string | null; accountId: string | null } | null>(null)
  // Add to CRM from the open thread: the thread id while the form is open.
  const [addToCrm, setAddToCrm] = useState<string | null>(null)
  const [crmNote, setCrmNote] = useState<{ threadId: string; contactId: string; text: string } | null>(null)
  const listScrollRef = useRef(0)
  const inboxRef = useRef<HTMLDivElement>(null)
  const supabase = useMemo(() => createClient(), [])
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replyRef = useRef<HTMLTextAreaElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const visibleRef = useRef<EmailThread[]>([])
  const cursorIndexRef = useRef(0)
  useEffect(() => { cursorIndexRef.current = cursorIndex }, [cursorIndex])
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})

  // Mirror of `threads`/`activeId` for reading current values inside async
  // callbacks without stale closures.
  const threadsRef = useRef(threads)
  useEffect(() => { threadsRef.current = threads }, [threads])
  const activeIdRef = useRef<string | null>(null)
  useEffect(() => { activeIdRef.current = activeId }, [activeId])
  useEffect(() => { setExpandedMsgs(new Set()) }, [activeId])

  // Optimistic field overrides not yet confirmed by the server, keyed by thread.
  // Re-applied on top of any refetch so realtime/sync refreshes never stomp an
  // in-flight optimistic change.
  const pendingRef = useRef<Map<string, Partial<EmailThread>>>(new Map())
  // Fetched thread messages, so reopening a thread is instant.
  const messageCacheRef = useRef<Map<string, EmailLog[]>>(new Map())
  const listRef = useRef<HTMLDivElement>(null)
  // Pull to refresh on phones: drag the list down from the top to sync.
  const pullStartY = useRef<number | null>(null)
  const [pull, setPull] = useState(0)
  const [pullSyncing, setPullSyncing] = useState(false)
  // True on the one-pane phone layout (mail panel under 760px wide).
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const box = inboxRef.current
    if (!box || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setNarrow(box.clientWidth < 760))
    ro.observe(box)
    return () => ro.disconnect()
  }, [])

  function mergePending(id: string, patch: Partial<EmailThread>) {
    pendingRef.current.set(id, { ...(pendingRef.current.get(id) ?? {}), ...patch })
  }
  function clearPending(id: string, patch: Partial<EmailThread>) {
    const cur = pendingRef.current.get(id)
    if (!cur) return
    const next: Record<string, unknown> = { ...cur }
    for (const k of Object.keys(patch)) delete next[k]
    if (Object.keys(next).length === 0) pendingRef.current.delete(id)
    else pendingRef.current.set(id, next as Partial<EmailThread>)
  }
  function applyOverride(id: string, patch: Partial<EmailThread>) {
    setThreads((prev) => prev.map((x) => (x.gmail_thread_id === id ? { ...x, ...patch } : x)))
  }

  /**
   * Apply an optimistic patch to a thread now, fire the PATCH in the background,
   * and on failure restore the exact prior thread (snapshot, not a refetch — a
   * refetch mid-typing would clobber other in-flight optimistic changes).
   */
  async function runOptimistic(id: string, patch: Partial<EmailThread>, action: string, extra?: Record<string, unknown>) {
    const snapshot = threadsRef.current.find((t) => t.gmail_thread_id === id)
    if (!snapshot) return
    mergePending(id, patch)
    applyOverride(id, patch)
    try {
      await apiFetch(`/api/inbox/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }),
      })
      clearPending(id, patch)
    } catch (err) {
      clearPending(id, patch)
      setThreads((prev) => prev.map((x) => (x.gmail_thread_id === id ? snapshot : x)))
      setError(err instanceof Error ? err.message : 'Action failed')
    }
  }

  const counts = useMemo(() => ({
    inbox: threads.filter((t) => t.in_inbox && !t.in_trash).length,
    unread: threads.filter(isUnreadInboxThread).length,
    all: threads.filter((t) => !t.in_trash).length,
    starred: threads.filter((t) => t.is_starred && !t.in_trash).length,
    unmatched: threads.filter((t) => !t.account_id && !t.is_update && !t.in_trash).length,
    sent: threads.filter((t) => t.has_outbound && !t.in_trash).length,
    archived: threads.filter((t) => !t.in_inbox && !t.in_trash).length,
    trash: threads.filter((t) => t.in_trash).length,
    drafts: drafts.length,
    scheduled: scheduled.length,
  }), [threads, drafts.length, scheduled.length])

  // Keep the sidebar Inbox badge in step with this header: same rule, same rows.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent<MailUnreadEventDetail>(MAIL_UNREAD_EVENT, { detail: { count: counts.unread } }))
  }, [counts.unread])

  const tabbed = TABBED.includes(folder)
  const currentFolderLabel = FOLDER_GROUPS.flatMap((g) => g.folders).find((f) => f.key === folder)?.label ?? 'Inbox'
  const tabCounts = useMemo(() => {
    const inFolder = threads.filter((t) =>
      !t.in_trash && t.in_inbox && (folder !== 'unread' || t.is_unread)
    )
    return {
      people: inFolder.filter((t) => !t.is_update).length,
      updates: inFolder.filter((t) => t.is_update).length,
      peopleUnread: inFolder.filter((t) => !t.is_update && t.is_unread).length,
      updatesUnread: inFolder.filter((t) => t.is_update && t.is_unread).length,
    }
  }, [threads, folder])

  const visible = useMemo(() => {
    // Drafts/Scheduled are their own lists (not email_logs threads).
    if (folder === 'drafts' || folder === 'scheduled') return []
    const q = search.trim().toLowerCase()
    return threads.filter((t) => {
      if (folder === 'trash') {
        if (!t.in_trash) return false
      } else {
        if (t.in_trash) return false
        if (folder === 'inbox' && !t.in_inbox) return false
        if (folder === 'archived' && t.in_inbox) return false
        if (folder === 'unread' && !(t.is_unread && t.in_inbox)) return false
        if (folder === 'starred' && !t.is_starred) return false
        if (folder === 'unmatched' && (t.account_id || t.is_update)) return false
        if (TABBED.includes(folder) && Boolean(t.is_update) !== (tab === 'updates')) return false
        if (folder === 'sent' && !t.has_outbound) return false
      }
      if (q && !(`${t.subject} ${t.from_name} ${t.snippet}`.toLowerCase().includes(q))) return false
      return true
    })
  }, [threads, folder, tab, search])
  useEffect(() => { visibleRef.current = visible }, [visible])
  // Reset Gmail-search results whenever the query text changes.
  useEffect(() => { setRemoteResults([]) }, [search])

  const active: RemoteThread | null = threads.find((t) => t.gmail_thread_id === activeId) ?? remoteActive

  const rowVirtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 64,
    overscan: 10,
    getItemKey: (index) => visible[index]?.gmail_thread_id ?? index,
  })

  const refreshThreads = useCallback(async () => {
    const { threads: fresh } = await apiFetch<{ threads: EmailThread[] }>('/api/inbox?folder=all&mine=1')
    // Re-apply in-flight optimistic overrides so a refresh never stomps them.
    setThreads(fresh.map((t) => {
      const o = pendingRef.current.get(t.gmail_thread_id)
      return o ? { ...t, ...o } : t
    }))
  }, [])

  // Debounced server search: the client-side filter over loaded rows responds
  // instantly; a moment later we pull server matches (older threads beyond the
  // 800-row window) and merge them in, deduped by thread id and kept in order.
  useEffect(() => {
    const q = search.trim()
    if (!q) return
    const handle = setTimeout(() => {
      void (async () => {
        try {
          const { threads: found } = await apiFetch<{ threads: EmailThread[] }>(
            `/api/inbox?folder=all&mine=1&search=${encodeURIComponent(q)}`
          )
          setThreads((prev) => {
            const have = new Set(prev.map((t) => t.gmail_thread_id))
            const additions = found.filter((t) => !have.has(t.gmail_thread_id))
            if (additions.length === 0) return prev
            return [...prev, ...additions].sort((a, b) => b.last_at.localeCompare(a.last_at))
          })
        } catch {
          // Search is best-effort; the instant client-side filter still works.
        }
      })()
    }, 300)
    return () => clearTimeout(handle)
  }, [search])

  // Coalesce bursts (a single sync writes many rows) into one refresh.
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => { void refreshThreads() }, 600)
  }, [refreshThreads])

  // Push inbox: live-update the thread list as the gmail-sync cron writes mail.
  // email_logs is RLS-locked to is_admin(), and Realtime evaluates RLS against the
  // socket's JWT — so the realtime client must be authenticated with the user's
  // access token BEFORE we subscribe, or every change event is silently dropped
  // (the channel still reports SUBSCRIBED; only per-row delivery is denied).
  useEffect(() => {
    if (!connected) return
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null

    void (async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (cancelled) return
      if (session?.access_token) supabase.realtime.setAuth(session.access_token)

      channel = supabase
        .channel('inbox:email_logs')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'email_logs' }, scheduleRefresh)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'email_logs' }, scheduleRefresh)
        .subscribe((status) => {
          setLiveStatus(status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED' ? 'offline' : 'connecting')
        })
    })()

    return () => {
      cancelled = true
      if (refreshTimer.current) clearTimeout(refreshTimer.current)
      if (channel) void supabase.removeChannel(channel)
    }
  }, [connected, supabase, scheduleRefresh])

  // Refresh on return to the tab so it's fresh even if a realtime event was missed.
  useEffect(() => {
    if (!connected) return
    function onVisible() { if (document.visibilityState === 'visible') scheduleRefresh() }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [connected, scheduleRefresh])

  function openThread(t: RemoteThread) {
    const id = t.gmail_thread_id
    listScrollRef.current = listRef.current?.scrollTop ?? 0
    setReaderMenuOpen(false)
    // One pane at a time (phone): bring the message to the top of the screen.
    const box = inboxRef.current
    if (box && box.clientWidth < 760) requestAnimationFrame(() => box.scrollIntoView({ block: 'start' }))
    setActiveId(id)
    setReply('')
    // Remote (Gmail-search) results aren't in email_logs — fetch live and keep a
    // synthesized active thread so the reader can render them.
    setRemoteActive(t.remote ? t : null)
    const endpoint = t.remote ? `/api/gmail/thread/${id}` : `/api/inbox/${id}`

    // Render cached messages instantly; only show the skeleton on a cold open.
    const cached = messageCacheRef.current.get(id)
    if (cached) {
      setMessages(cached)
      setLoadingMessages(false)
    } else {
      setMessages([])
      setLoadingMessages(true)
    }

    // Mark read locally the moment it's clicked; fire the read PATCH in the
    // background (with the same optimistic/revert machinery as other actions).
    if (t.is_unread && !t.remote) void runOptimistic(id, { is_unread: false }, 'read')

    // Refetch in the background, update cache + view if still the active thread.
    void (async () => {
      try {
        const { messages: msgs } = await apiFetch<{ messages: EmailLog[] }>(endpoint)
        messageCacheRef.current.set(id, msgs)
        if (activeIdRef.current === id) setMessages(msgs)
      } catch (err) {
        if (!cached && activeIdRef.current === id) setError(err instanceof Error ? err.message : 'Failed to open thread')
      } finally {
        if (activeIdRef.current === id) setLoadingMessages(false)
      }
    })()
  }

  /** Double click on a row: open the conversation across the whole mail panel. */
  function openFullView(t: RemoteThread) {
    // A double click also selects the word under the pointer; drop that.
    window.getSelection()?.removeAllRanges()
    if (activeIdRef.current !== t.gmail_thread_id) openThread(t)
    setFullView(true)
  }

  /** Every message in the open conversation is unfolded. */
  const allExpanded = messages.length <= 1 || messages.slice(0, -1).every((m) => expandedMsgs.has(m.id))
  function toggleExpandAll() {
    setExpandedMsgs((s) => {
      const next = new Set(s)
      for (const m of messages) {
        if (allExpanded) next.delete(m.id)
        else next.add(m.id)
      }
      return next
    })
  }

  // Deep link from a contact or account activity feed: /inbox?thread=<id>.
  const deepLinked = useRef(false)
  useEffect(() => {
    if (deepLinked.current) return
    deepLinked.current = true
    const id = new URLSearchParams(window.location.search).get('thread')
    if (!id) return
    const t = threads.find((x) => x.gmail_thread_id === id)
    if (t) openThread(t)
    // Runs once on mount; openThread and threads are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- Undo send + schedule + drafts + full search --------------------------

  function composePayloadToConfig(p: ComposePayload): ComposeConfig {
    return {
      to: p.to ? p.to.split(',').map((x) => x.trim()).filter(Boolean) : [],
      cc: p.cc ? p.cc.split(',').map((x) => x.trim()).filter(Boolean) : [],
      subject: p.subject,
      body: p.body, // already includes signature; pass signature:'' so it isn't doubled
      attachments: p.attachments,
      threadId: p.thread_id,
      inReplyTo: p.in_reply_to,
      accountId: p.account_id,
      draftId: p.draftId ?? undefined,
      signature: '',
      title: 'Edit before sending',
    }
  }

  // ComposeModal hands us the resolved payload; defer the real send by 10s.
  function handleUndoSend(payload: ComposePayload) {
    startUndoSend(payload)
    setUndoPayload(payload)
  }
  function undoSend() {
    const p = cancelUndoSend()
    setUndoPayload(null)
    if (p) setComposeConfig(composePayloadToConfig(p))
  }
  // Auto-dismiss the toast when the send actually fires (UI only; timer is module-level).
  useEffect(() => {
    if (!undoPayload) return
    const h = setTimeout(() => setUndoPayload(null), UNDO_MS)
    return () => clearTimeout(h)
  }, [undoPayload])
  // Let a module-level send refresh the list while we're mounted.
  useEffect(() => {
    notifyAfterSend = () => { void refreshThreads() }
    return () => { notifyAfterSend = null }
  }, [refreshThreads])

  async function handleSchedule(payload: ComposePayload, sendAtIso: string) {
    try {
      const { error: insErr } = await supabase.from('scheduled_emails').insert({
        payload: {
          to: payload.to, cc: payload.cc, bcc: payload.bcc, subject: payload.subject,
          body_html: payload.body, attachments: payload.attachments,
          in_reply_to: payload.thread_id, account_id: payload.account_id, contact_id: payload.contact_id,
          track: payload.track,
        },
        send_at: sendAtIso,
      })
      if (insErr) throw new Error(insErr.message)
      void loadScheduled()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule')
    }
  }

  const loadDrafts = useCallback(async () => {
    try {
      const { drafts: d } = await apiFetch<{ drafts: DraftSummary[] }>('/api/gmail/drafts')
      setDrafts(d)
    } catch { /* ignore */ }
  }, [])
  const loadScheduled = useCallback(async () => {
    try {
      const { data } = await supabase.from('scheduled_emails').select('id, send_at, payload').eq('status', 'pending').order('send_at', { ascending: true })
      setScheduled((data ?? []) as ScheduledRow[])
    } catch { /* ignore */ }
  }, [supabase])
  useEffect(() => {
    if (folder === 'drafts') void loadDrafts()
    if (folder === 'scheduled') void loadScheduled()
  }, [folder, loadDrafts, loadScheduled])

  async function openDraft(id: string) {
    try {
      const { draft } = await apiFetch<{ draft: { id: string; thread_id?: string; to: string[]; cc: string[]; subject: string; body_html: string | null } }>(`/api/gmail/drafts/${id}`)
      setComposeConfig({
        title: 'Edit draft', to: draft.to, cc: draft.cc, subject: draft.subject,
        body: draft.body_html ?? '', threadId: draft.thread_id, draftId: draft.id, signature: '',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open draft')
    }
  }
  async function cancelScheduled(id: string) {
    setScheduled((prev) => prev.filter((s) => s.id !== id))
    try {
      await supabase.from('scheduled_emails').update({ status: 'cancelled' }).eq('id', id)
    } catch { void loadScheduled() }
  }

  async function searchAllMail() {
    const q = search.trim()
    if (!q) return
    setSearchingAll(true)
    try {
      const { threads: found } = await apiFetch<{ threads: RemoteThread[] }>(`/api/gmail/search?q=${encodeURIComponent(q)}`)
      // Drop any that are already visible locally.
      const localIds = new Set(threadsRef.current.map((t) => t.gmail_thread_id))
      setRemoteResults(found.filter((t) => !localIds.has(t.gmail_thread_id)))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gmail search failed')
    } finally {
      setSearchingAll(false)
    }
  }

  function patchFor(action: string, extra?: Record<string, unknown>): Partial<EmailThread> | null {
    switch (action) {
      case 'star': return { is_starred: true }
      case 'unstar': return { is_starred: false }
      case 'unread': return { is_unread: true }
      case 'read': return { is_unread: false }
      case 'archive': return { in_inbox: false }
      case 'unarchive': return { in_inbox: true }
      case 'trash': return { in_trash: true, in_inbox: false }
      case 'untrash': return { in_trash: false, in_inbox: true }
      case 'link': {
        const p: Partial<EmailThread> = {
          account_id: String(extra?.account_id),
          account_name: (extra?.account_name as string | undefined) ?? accounts.find((a) => a.id === extra?.account_id)?.name ?? null,
          match_method: 'manual',
        }
        // Only touch the contact when the caller specifies one (set or clear).
        if (extra && 'contact_id' in extra) {
          p.contact_id = (extra.contact_id as string | null) ?? null
          p.contact_name = p.contact_id ? ((extra.contact_name as string | undefined) ?? null) : null
        }
        return p
      }
      case 'unlink': return { account_id: null, account_name: null, contact_id: null, contact_name: null, match_method: 'unmatched' }
      default: return null
    }
  }
  function actOnThread(id: string, action: string, extra?: Record<string, unknown>) {
    const patch = patchFor(action, extra)
    if (!patch) return
    void runOptimistic(id, patch, action, extra)
  }
  /** The contact (and account) now exists and the thread is linked server side: show it straight away. */
  function onCrmSaved(threadId: string, saved: SavedContact) {
    setAddToCrm(null)
    const snap = threadsRef.current.find((t) => t.gmail_thread_id === threadId)
    const patch: Partial<EmailThread> = {
      contact_id: saved.contact_id,
      contact_name: saved.contact_name,
      ...(snap?.account_id ? {} : { account_id: saved.account_id, account_name: saved.account_name }),
      ...(snap?.match_method === 'unmatched' || !snap?.match_method ? { match_method: 'manual' as const } : {}),
    }
    applyOverride(threadId, patch)
    setCrmNote({ threadId, contactId: saved.contact_id, text: 'Saved to CRM and linked' })
    setTimeout(() => setCrmNote((n) => (n?.threadId === threadId ? null : n)), 6000)
    void refreshThreads()
  }

  function threadAction(action: string, extra?: Record<string, unknown>) {
    if (!active) return
    actOnThread(active.gmail_thread_id, action, extra)
  }

  /** Bulk-apply an action across the selected threads via /api/inbox/bulk. */
  async function bulkAction(action: string) {
    const ids = Array.from(selected)
    if (ids.length === 0) return
    const patch = patchFor(action)
    if (!patch) return
    const snapshots = new Map<string, EmailThread>()
    for (const id of ids) {
      const snap = threadsRef.current.find((t) => t.gmail_thread_id === id)
      if (snap) { snapshots.set(id, snap); mergePending(id, patch); applyOverride(id, patch) }
    }
    setSelected(new Set())
    function revert(id: string) {
      clearPending(id, patch!)
      const snap = snapshots.get(id)
      if (snap) setThreads((prev) => prev.map((x) => (x.gmail_thread_id === id ? snap : x)))
    }
    try {
      const res = await apiFetch<{ failures?: Array<{ thread_id: string }> }>('/api/inbox/bulk', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread_ids: ids, action }),
      })
      for (const id of ids) clearPending(id, patch)
      const failures = res.failures ?? []
      failures.forEach((f) => revert(f.thread_id))
      if (failures.length) setError(`${failures.length} thread(s) failed`)
    } catch (err) {
      ids.forEach(revert)
      setError(err instanceof Error ? err.message : 'Bulk action failed')
    }
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  function onPullStart(e: TouchEvent<HTMLDivElement>) {
    const list = listRef.current
    // Only on the one-pane phone layout, and only when the list is at the top.
    if (busy || !connected || !list || (inboxRef.current?.clientWidth ?? 9999) >= 760 || list.scrollTop > 0) return
    pullStartY.current = e.touches[0]?.clientY ?? null
  }

  function onPullMove(e: TouchEvent<HTMLDivElement>) {
    if (pullStartY.current === null) return
    const dy = (e.touches[0]?.clientY ?? 0) - pullStartY.current
    if (dy <= 0 || (listRef.current?.scrollTop ?? 0) > 0) { pullStartY.current = null; setPull(0); return }
    setPull(Math.min(PULL_MAX, dy * 0.5))
  }

  function onPullEnd() {
    if (pullStartY.current === null) return
    pullStartY.current = null
    if (pull >= PULL_TRIGGER && !busy) {
      setPullSyncing(true)
      void syncNow(false).finally(() => setPullSyncing(false))
    }
    setPull(0)
  }

  async function syncNow(backfill = false) {
    setBusy(true)
    setError('')
    setSyncNote('')
    try {
      const result = await apiFetch<{ inserted?: number; remaining?: number; reconnectRequired?: boolean }>('/api/gmail/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(backfill ? { backfill: true, sinceDays: 90 } : {}),
      })
      if (result?.reconnectRequired) {
        setSync((s) => ({ ...s, needsReconnect: true }))
        return
      }
      setSync({ syncedAt: result?.remaining ? sync.syncedAt : new Date().toISOString(), error: null, needsReconnect: false })
      if (result?.remaining) setSyncNote(`${result.remaining} older messages still to fetch. Run the backfill again or leave it to the next sync.`)
      else if (backfill) setSyncNote(`Backfill done: ${result?.inserted ?? 0} messages added.`)
      await refreshThreads()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sync failed'
      setSync((s) => ({ ...s, error: message }))
    } finally {
      setBusy(false)
    }
  }

  async function sendReply(replyAll = false) {
    if (!active || !reply.trim() || messages.length === 0) return
    const last = messages[messages.length - 1]
    const primaryTo = last.direction === 'inbound' ? last.from_address : (last.to_addresses?.[0] ?? '')
    if (!primaryTo) { setError('No recipient found for reply'); return }

    // Reply-all: everyone on the latest message (From + To + Cc) minus our own
    // addresses and the primary recipient.
    let cc: string | undefined
    if (replyAll) {
      const self = new Set(selfEmails.map((e) => e.toLowerCase()))
      const everyone = [last.from_address, ...(last.to_addresses ?? []), ...(last.cc_addresses ?? [])]
      const ccList = Array.from(new Set(everyone.map((e) => e.trim().toLowerCase())))
        .filter((e) => e && e !== primaryTo.toLowerCase() && !self.has(e))
      cc = ccList.join(',') || undefined
    }

    setBusy(true)
    setError('')
    try {
      await apiFetch('/api/gmail/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: primaryTo,
          cc,
          subject: active.subject.startsWith('Re:') ? active.subject : `Re: ${active.subject}`,
          body: reply.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') + (signature ? `<br><br>${signature}` : ''),
          reply_to_message_id: active.gmail_thread_id,
          account_id: active.account_id,
        }),
      })
      setReply('')
      const { messages: msgs } = await apiFetch<{ messages: EmailLog[] }>(`/api/inbox/${active.gmail_thread_id}`)
      messageCacheRef.current.set(active.gmail_thread_id, msgs)
      setMessages(msgs)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply')
    } finally {
      setBusy(false)
    }
  }

  /** Open ComposeModal pre-filled to forward the latest message, re-attaching its files. */
  async function startForward() {
    if (!active || messages.length === 0) return
    const last = messages[messages.length - 1]
    const when = last.received_at || last.sent_at || last.created_at
    const quoted = [
      '', '',
      '---------- Forwarded message ----------',
      `From: ${last.from_name || last.from_address} <${last.from_address}>`,
      `Date: ${when ? new Date(when).toLocaleString('en-GB') : ''}`,
      `Subject: ${active.subject}`,
      `To: ${(last.to_addresses ?? []).join(', ')}`,
      '',
      last.body_text || last.snippet || '',
    ].join('\n')
    const subject = active.subject.startsWith('Fwd:') ? active.subject : `Fwd: ${active.subject}`

    setBusy(true)
    setError('')
    try {
      const attachments = await Promise.all(
        (last.attachments ?? []).map(async (a) => {
          const res = await fetch(`/api/gmail/attachments/${last.gmail_message_id}/${a.attachment_id}`)
          if (!res.ok) throw new Error('Failed to fetch attachment')
          const buf = await res.arrayBuffer()
          return { filename: a.filename, contentType: a.mime_type, dataBase64: arrayBufferToBase64(buf) }
        })
      )
      setComposeConfig({ title: 'Forward', subject, body: quoted, attachments, accountId: active.account_id })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to prepare forward')
    } finally {
      setBusy(false)
    }
  }

  /** Pop the plain-text reply out into the rich-text ComposeModal (threading preserved). */
  function popOutReply() {
    if (!active) return
    const last = messages[messages.length - 1]
    const primaryTo = last ? (last.direction === 'inbound' ? last.from_address : (last.to_addresses?.[0] ?? '')) : ''
    setComposeConfig({
      title: 'Reply',
      to: primaryTo ? [primaryTo] : [],
      subject: active.subject.startsWith('Re:') ? active.subject : `Re: ${active.subject}`,
      body: reply,
      threadId: active.gmail_thread_id,
      accountId: active.account_id,
    })
    setReply('')
  }

  /** Back to the list (narrow screens), where the reader had replaced it. */
  function closeThread() {
    setActiveId(null)
    setFullView(false)
    setReaderMenuOpen(false)
    // The list was display:none, which drops its scroll; put it back.
    requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = listScrollRef.current
    })
  }

  function pickFolder(key: Folder) {
    setFolder(key)
    setSelected(new Set())
    setFoldersOpen(false)
    setActiveId(null)
    setFullView(false)
  }

  /** Invite whoever this conversation is with to a video call. */
  function inviteFromThread() {
    if (!active) return
    setReaderMenuOpen(false)
    const last = messages[messages.length - 1]
    const self = new Set(selfEmails.map((e) => e.toLowerCase()))
    const other = last
      ? (last.direction === 'inbound' ? last.from_address : (last.to_addresses ?? []).find((e) => !self.has(e.toLowerCase())) ?? '')
      : ''
    const otherName = last && last.direction === 'inbound' ? last.from_name : null
    const firstName = (otherName || active.contact_name || '').trim().split(/\s+/)[0] || null
    const who = active.contact_name || otherName || active.account_name
    setInvite({
      to: other ? [other] : [],
      title: who ? `Call with ${who}` : 'Video call',
      greetingName: firstName && !firstName.includes('@') ? firstName : null,
      contactId: active.contact_id ?? null,
      accountId: active.account_id ?? null,
    })
  }

  function openInviteDraft(draft: CallInviteDraft) {
    const target = invite
    setInvite(null)
    setComposeConfig({
      title: 'Call invite',
      to: target?.to ?? [],
      subject: draft.subject,
      body: draft.bodyHtml,
      attachments: draft.attachments,
      accountId: target?.accountId ?? null,
    })
  }

  // Latest-ref pattern: the listener is attached once but always runs the freshest
  // closure, so shortcuts see current `active`/`reply`/selection without re-binding.
  keyHandlerRef.current = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    // Apple Mail shortcuts with an open conversation: Cmd+R reply, Cmd+Shift+R
    // reply all, Cmd+Shift+F forward, Cmd+Shift+U read/unread. Anything else
    // with a modifier is left to the browser.
    if ((e.metaKey || e.ctrlKey) && !e.altKey && active && !typing) {
      const k = e.key.toLowerCase()
      if (k === 'r') { e.preventDefault(); setReplyAllMode(e.shiftKey); replyRef.current?.focus(); return }
      if (k === 'f' && e.shiftKey) { e.preventDefault(); void startForward(); return }
      if (k === 'u' && e.shiftKey) { e.preventDefault(); threadAction(active.is_unread ? 'read' : 'unread'); return }
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (typing) {
      if (e.key === 'Escape') el!.blur()
      return
    }
    const list = visibleRef.current
    const cursorThread = list[cursorIndexRef.current] ?? null
    // Actions target the open thread if there is one, else the cursor row.
    const target = active ?? cursorThread

    switch (e.key) {
      case 'j': e.preventDefault(); setKbdNav(true); setCursorIndex((i) => Math.min(list.length - 1, i + 1)); break
      case 'k': e.preventDefault(); setKbdNav(true); setCursorIndex((i) => Math.max(0, i - 1)); break
      case 'o': case 'Enter': if (cursorThread) { e.preventDefault(); openThread(cursorThread) } break
      case 'v':
        if (fullView) { e.preventDefault(); setFullView(false) }
        else if (active) { e.preventDefault(); setFullView(true) }
        else if (cursorThread) { e.preventDefault(); openFullView(cursorThread) }
        break
      case 'e': if (target) { e.preventDefault(); actOnThread(target.gmail_thread_id, target.in_inbox ? 'archive' : 'unarchive') } break
      case 's': if (target) { e.preventDefault(); actOnThread(target.gmail_thread_id, target.is_starred ? 'unstar' : 'star') } break
      case '#': if (target) { e.preventDefault(); actOnThread(target.gmail_thread_id, target.in_trash ? 'untrash' : 'trash') } break
      // Delete / Backspace bins the open conversation, as in Apple Mail.
      case 'Delete': case 'Backspace': if (active && !active.in_trash) { e.preventDefault(); actOnThread(active.gmail_thread_id, 'trash'); closeThread() } break
      case 'U': if (e.shiftKey && target) { e.preventDefault(); actOnThread(target.gmail_thread_id, 'unread') } break
      case 'r': if (active) { e.preventDefault(); setReplyAllMode(false); replyRef.current?.focus() } break
      case 'a': if (active) { e.preventDefault(); setReplyAllMode(true); replyRef.current?.focus() } break
      case 'f': if (active) { e.preventDefault(); void startForward() } break
      case 'x': if (cursorThread) { e.preventDefault(); toggleSelect(cursorThread.gmail_thread_id) } break
      case '/': e.preventDefault(); searchRef.current?.focus(); break
      case 'c': e.preventDefault(); setComposeConfig({}); break
      case '?': e.preventDefault(); setShowHelp((s) => !s); break
      case 'Escape':
        if (showHelp) setShowHelp(false)
        else if (foldersOpen) setFoldersOpen(false)
        else if (readerMenuOpen) setReaderMenuOpen(false)
        else if (fullView && active) setFullView(false)
        else if (active) closeThread()
        else if (selected.size) setSelected(new Set())
        break
      default: break
    }
  }

  useEffect(() => {
    const fn = (e: KeyboardEvent) => keyHandlerRef.current(e)
    window.addEventListener('keydown', fn)
    return () => window.removeEventListener('keydown', fn)
  }, [])

  // Keep the keyboard cursor row scrolled into view (virtualizer, not DOM scroll).
  useEffect(() => {
    if (visible.length > 0) rowVirtualizer.scrollToIndex(Math.min(cursorIndex, visible.length - 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursorIndex])

  // The ⋯ menu. Shown from the page header on wide screens and from the
  // compact phone header under 760px; only one of the two is ever visible.
  const moreMenu = (
    <div role="menu" className="mail-menu" onMouseLeave={() => setMoreOpen(false)}>
      <button role="menuitem" onClick={() => { setMoreOpen(false); void syncNow(true) }} disabled={busy}>
        Backfill last 90 days
      </button>
      {!seat ? (
        <button role="menuitem" onClick={() => { setMoreOpen(false); setInvite({ to: [], title: 'Video call', greetingName: null, contactId: null, accountId: null }) }}>
          Send a call invite
        </button>
      ) : null}
      <button role="menuitem" onClick={() => { setMoreOpen(false); setShowHelp(true) }}>
        Keyboard shortcuts
      </button>
      <Link role="menuitem" href={settingsHref} onClick={() => setMoreOpen(false)}>
        Google connection
      </Link>
    </div>
  )

  return (
    <div className="mail-page">
    <PageHeader
      className="mail-desk-head"
      title="Inbox"
      count={`${counts.unread} unread`}
      actions={
        !connected ? (
          <Link className="btn btn-primary btn-sm" href="/api/auth/google">Connect Gmail</Link>
        ) : (
          <>
            <SyncIndicator sync={sync} live={liveStatus} busy={busy} now={nowTick} />
            <button className="btn btn-ghost btn-sm" onClick={() => syncNow(false)} disabled={busy}>{busy ? 'Syncing…' : 'Sync now'}</button>
            <div className="relative">
              <button
                className="btn btn-ghost btn-sm"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                aria-label="More mail actions"
                onClick={() => setMoreOpen((o) => !o)}
              >
                ⋯
              </button>
              {moreOpen ? moreMenu : null}
            </div>
            <button className="btn btn-primary btn-sm" onClick={() => setComposeConfig({})}>Compose</button>
          </>
        )
      }
    />
    {connected && sync.needsReconnect ? (
      <div className="mail-alert mail-alert-red">
        <span><strong>Google is disconnected.</strong> New mail has stopped syncing. Reconnect and the next sync catches up on everything you missed.</span>
        <Link className="btn btn-primary btn-sm" href="/api/auth/google">Reconnect Google</Link>
      </div>
    ) : connected && sync.error ? (
      <div className="mail-alert mail-alert-amber">
        <span><strong>Last sync had a problem:</strong> {sync.error}</span>
        <button className="btn btn-ghost btn-sm" onClick={() => syncNow(false)} disabled={busy}>Try again</button>
      </div>
    ) : null}
    {syncNote ? <div className="mail-alert mail-alert-grey"><span>{syncNote}</span><button className="btn btn-ghost btn-sm" onClick={() => setSyncNote('')}>Dismiss</button></div> : null}
    <div className="panel mail-panel overflow-hidden">
      {error ? <p className="px-4 py-1.5 text-xs text-[var(--red-strong)]">{error}</p> : null}

      {composeConfig ? (
        <ComposeModal
          contacts={contacts}
          accounts={accounts}
          title={composeConfig.title}
          signature={composeConfig.signature ?? signature}
          initialTo={composeConfig.to}
          initialCc={composeConfig.cc}
          initialSubject={composeConfig.subject}
          initialBody={composeConfig.body}
          initialAttachments={composeConfig.attachments}
          threadId={composeConfig.threadId}
          inReplyTo={composeConfig.inReplyTo}
          accountId={composeConfig.accountId}
          draftId={composeConfig.draftId}
          onSend={handleUndoSend}
          onSchedule={seat ? undefined : handleSchedule}
          offerAddToCrm={!seat}
          onClose={() => { setComposeConfig(null); void refreshThreads() }}
          onSent={() => { setComposeConfig(null); void refreshThreads(); if (folder === 'scheduled') void loadScheduled() }}
        />
      ) : null}

      {invite ? (
        <CallInviteDialog
          defaultTitle={invite.title}
          contactId={invite.contactId}
          accountId={invite.accountId}
          greetingName={invite.greetingName}
          onClose={() => setInvite(null)}
          onDraft={openInviteDraft}
        />
      ) : null}

      {addToCrm ? (
        <ContactFromEmailDialog
          threadId={addToCrm}
          onClose={() => setAddToCrm(null)}
          onSaved={(saved) => onCrmSaved(addToCrm, saved)}
        />
      ) : null}

      {/* `th-dark` remaps the working tokens for the navy undo toast, so its type reads white. */}
      {undoPayload ? (
        <div className="th-dark fixed bottom-5 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-3 rounded-control border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-sm text-[var(--text)] shadow-[var(--shadow-lg)]">
          <span>Sending…</span>
          <button className="font-semibold underline" onClick={undoSend}>Undo</button>
        </div>
      ) : null}

      <Modal
        open={showHelp}
        onClose={() => setShowHelp(false)}
        title="Keyboard shortcuts"
        closeLabel="Close keyboard shortcuts"
        overlayClassName="p-4"
        panelClassName="min-w-[340px] rounded-card border border-[var(--border)] bg-[var(--bg)] p-5 shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--text)]">Keyboard shortcuts</h2>
          <button
            onClick={() => setShowHelp(false)}
            aria-label="Close keyboard shortcuts"
            className="text-[var(--text-3)] hover:text-[var(--text)]"
          >
            ✕
          </button>
        </div>
        <div className="mt-3 space-y-1.5">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="flex items-center justify-between gap-6">
              <span className="text-sm text-[var(--text-2)]">{s.desc}</span>
              <kbd className="meta-chip">{s.keys}</kbd>
            </div>
          ))}
        </div>
      </Modal>

      <div className="inbox-frame">
      <div ref={inboxRef} className={`inbox ${active ? 'has-active' : ''} ${active && fullView ? 'full-view' : ''} ${foldersOpen ? 'folders-open' : ''}`}>
        {/* Narrow screens: tap outside the folder drawer to close it. */}
        <button type="button" className="folders-scrim" aria-label="Close folders" tabIndex={-1} onClick={() => setFoldersOpen(false)} />
        {/* Full view sits over the mail like an Apple Mail message window; click outside to close. */}
        {active && fullView ? <button type="button" className="full-view-scrim" aria-label="Close full view" tabIndex={-1} onClick={() => setFullView(false)} /> : null}
        {/* folders */}
        <nav className="folders" aria-label="Mail folders">
          {folderGroups.map((g) => (
            <div key={g.label} className="folder-group">
              <div className="folder-label">{g.label}</div>
              {g.folders.map((f) => {
                const n = counts[f.key]
                const showCount = f.key === 'unread' || f.key === 'unmatched' || f.key === 'drafts' || f.key === 'scheduled'
                return (
                  <button
                    key={f.key}
                    className={`folder ${folder === f.key ? 'active' : ''}`}
                    aria-current={folder === f.key ? 'page' : undefined}
                    onClick={() => pickFolder(f.key)}
                  >
                    {f.label}
                    {showCount && n > 0 ? <span className={`folder-count ${f.key === 'unmatched' ? 'warn' : ''}`}>{n}</span> : null}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        {/* thread list */}
        <div className="threads">
          {/* Phone header (under 760px): folder name, unread count and the ⋯ menu.
              Sync and Compose live in the toolbar at the bottom, as in Apple Mail. */}
          <div className="mail-mhead">
            <div className="min-w-0">
              <h1 className="mail-mtitle">{currentFolderLabel}</h1>
              {connected && counts.unread > 0 ? <p className="mail-msub">{counts.unread} unread</p> : null}
            </div>
            {!connected ? (
              <Link className="btn btn-primary btn-sm" href="/api/auth/google">Connect Gmail</Link>
            ) : (
              <div className="relative">
                <button
                  type="button"
                  className="mail-icon-btn"
                  aria-haspopup="menu"
                  aria-expanded={moreOpen}
                  aria-label="More mail actions"
                  onClick={() => setMoreOpen((o) => !o)}
                >
                  <MoreIcon />
                </button>
                {moreOpen ? moreMenu : null}
              </div>
            )}
          </div>
          <div className="threads-search">
            <div className="search-wrap">
              <span className="search-icon">⌕</span>
              <input ref={searchRef} className="search-input" placeholder={narrow ? 'Search' : 'Search mail (Enter searches all of Gmail)'} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchAllMail() } }} />
            </div>
          </div>
          <div className="threads-toolbar">
            <button
              type="button"
              className="mail-folders-btn"
              aria-label={`Folders (showing ${currentFolderLabel})`}
              aria-expanded={foldersOpen}
              onClick={() => setFoldersOpen((o) => !o)}
            >
              <span aria-hidden>☰</span>
              {tabbed ? null : currentFolderLabel}
              {counts.unmatched > 0 && !seat ? <span className="folder-count warn">{counts.unmatched}</span> : null}
            </button>
            <input
              type="checkbox"
              aria-label="Select all visible threads"
              checked={visible.length > 0 && visible.every((t) => selected.has(t.gmail_thread_id))}
              onChange={(e) => setSelected(e.target.checked ? new Set(visible.map((t) => t.gmail_thread_id)) : new Set())}
            />
            {selected.size > 0 ? (
              <>
                <span className="threads-toolbar-count">{selected.size} selected</span>
                {BULK_ACTIONS.map((b) => (
                  <button key={b.action} className="btn btn-ghost btn-xs" disabled={busy} onClick={() => bulkAction(b.action)}>{b.label}</button>
                ))}
              </>
            ) : tabbed ? (
              <div className="mail-tabs" role="tablist" aria-label="Inbox view">
                <button role="tab" aria-selected={tab === 'people'} className={`mail-tab ${tab === 'people' ? 'active' : ''}`} onClick={() => setTab('people')}>
                  People {tabCounts.peopleUnread > 0 ? <span className="mail-tab-count">{tabCounts.peopleUnread}</span> : null}
                </button>
                <button role="tab" aria-selected={tab === 'updates'} className={`mail-tab ${tab === 'updates' ? 'active' : ''}`} onClick={() => setTab('updates')}>
                  Updates {tabCounts.updatesUnread > 0 ? <span className="mail-tab-count">{tabCounts.updatesUnread}</span> : null}
                </button>
              </div>
            ) : (
              <span className="threads-toolbar-count">{visible.length} conversation{visible.length === 1 ? '' : 's'}</span>
            )}
          </div>
          <div className={`mail-pull ${busy ? 'busy' : ''}`} style={{ height: busy && pullSyncing ? 40 : pull }} aria-hidden>
            <span className={`mail-pull-icon ${pull >= PULL_TRIGGER || busy ? 'ready' : ''}`}><RefreshIcon /></span>
          </div>
          <div
            className="threads-list"
            ref={listRef}
            onTouchStart={onPullStart}
            onTouchMove={onPullMove}
            onTouchEnd={onPullEnd}
            onTouchCancel={onPullEnd}
          >
            {folder === 'drafts' ? (
              drafts.length === 0 ? (
                <div className="empty">No drafts. They sync from Gmail everywhere.</div>
              ) : (
                drafts.map((d) => (
                  <div key={d.id} className="thread" onClick={() => void openDraft(d.id)}>
                    <div className="thread-row"><div className="thread-from">To: {d.to || '—'}</div></div>
                    <div className="thread-subj">{d.subject || '(no subject)'}</div>
                    <div className="thread-snippet">{d.snippet}</div>
                  </div>
                ))
              )
            ) : folder === 'scheduled' ? (
              scheduled.length === 0 ? (
                <div className="empty">Nothing scheduled.</div>
              ) : (
                scheduled.map((s) => (
                  <div key={s.id} className="thread cursor-default!">
                    <div className="thread-row">
                      <div className="thread-from">To: {s.payload?.to || '—'}</div>
                      <div className="thread-time">{new Date(s.send_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                    </div>
                    <div className="thread-subj">{s.payload?.subject || '(no subject)'}</div>
                    <div className="thread-tags">
                      <button className="btn btn-ghost btn-sm" onClick={() => void cancelScheduled(s.id)}>Cancel</button>
                    </div>
                  </div>
                ))
              )
            ) : visible.length === 0 && remoteResults.length === 0 ? (
              connected && threads.length === 0 && busy ? (
                <ThreadListSkeleton />
              ) : (
                <div className="empty">
                  {!connected ? 'Connect Gmail to load your inbox.' : folder === 'trash' ? 'Trash shows locally trashed mail (Gmail purges it after 30 days).' : 'No threads. Try “Sync now”.'}
                  {connected && search.trim() ? (
                    <div className="mt-3">
                      <button className="btn btn-ghost btn-sm" onClick={() => void searchAllMail()} disabled={searchingAll}>{searchingAll ? 'Searching…' : '🔍 Search all mail'}</button>
                    </div>
                  ) : null}
                </div>
              )
            ) : (
              <>
                <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
                  {rowVirtualizer.getVirtualItems().map((vi) => {
                    const t = visible[vi.index]
                    if (!t) return null
                    return (
                      <div
                        key={vi.key}
                        data-index={vi.index}
                        ref={rowVirtualizer.measureElement}
                        className={`thread absolute left-0 top-0 w-full ${t.gmail_thread_id === activeId ? 'active' : ''} ${t.is_unread ? 'unread' : ''} ${kbdNav && vi.index === cursorIndex ? 'outline-2 -outline-offset-2 outline-[var(--accent-strong)]' : ''}`}
                        onClick={() => openThread(t)}
                        onDoubleClick={() => openFullView(t)}
                        title="Double click to open full view"
                        style={{ transform: `translateY(${vi.start}px)` }}
                      >
                        <input
                          type="checkbox"
                          checked={selected.has(t.gmail_thread_id)}
                          onChange={() => toggleSelect(t.gmail_thread_id)}
                          onClick={(e) => e.stopPropagation()}
                          className={`thread-check ${selected.size > 0 ? 'on' : ''}`}
                          aria-label="Select thread"
                        />
                        <div className="thread-main">
                          <div className="thread-row">
                            <div className="thread-from">{t.from_name}{t.message_count > 1 ? <span className="thread-n">{t.message_count}</span> : null}</div>
                            {t.is_starred ? <span className="thread-star" aria-label="Starred">★</span> : null}
                            {t.has_attachments ? <span className="thread-clip" aria-label="Has attachments">📎</span> : null}
                            <ThreadOpenMark status={t.open_status} lastOpenedAt={t.last_opened_at} />
                            <div className="thread-time">{timeLabel(t.last_at)}</div>
                          </div>
                          <div className="thread-row">
                            {/* The subject is a real button so a thread opens from the keyboard. */}
                            <button
                              type="button"
                              className="thread-subj"
                              aria-current={t.gmail_thread_id === activeId ? 'true' : undefined}
                              onClick={(e) => { e.stopPropagation(); openThread(t) }}
                            >
                              <span className="thread-subj-text">{t.subject}</span>
                              <span className="thread-snippet"><span className="thread-sep"> · </span>{t.snippet}</span>
                            </button>
                            {t.account_id ? <span className="acct-pill matched">{t.account_name ?? 'Linked'}</span> : null}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {/* Full-mailbox Gmail search results (not in email_logs). */}
                {search.trim() ? (
                  <div className="thread cursor-default! text-center" onClick={() => void searchAllMail()}>
                    <button className="btn btn-ghost btn-sm" disabled={searchingAll}>{searchingAll ? 'Searching…' : '🔍 Search all mail'}</button>
                  </div>
                ) : null}
                {remoteResults.length > 0 ? (
                  <div className="folder-label px-3.5! py-2!">From Gmail</div>
                ) : null}
                {remoteResults.map((t) => (
                  <div key={`remote-${t.gmail_thread_id}`} className={`thread ${t.gmail_thread_id === activeId ? 'active' : ''} ${t.is_unread ? 'unread' : ''}`} onClick={() => openThread(t)} onDoubleClick={() => openFullView(t)}>
                    <div className="thread-row">
                      <div className="thread-from">{t.from_name}</div>
                      <div className="thread-time">{t.has_attachments ? '📎 ' : ''}{timeLabel(t.last_at)}</div>
                    </div>
                    <button
                      type="button"
                      className="thread-subj block w-full cursor-pointer text-left"
                      aria-current={t.gmail_thread_id === activeId ? 'true' : undefined}
                      onClick={(e) => { e.stopPropagation(); openThread(t) }}
                    >
                      {t.subject}
                    </button>
                    <div className="thread-snippet">{t.snippet}</div>
                    <div className="thread-tags"><span className="acct-pill outbound">from Gmail</span></div>
                  </div>
                ))}
              </>
            )}
          </div>
          {/* Phone toolbar (under 760px): folders, sync status (tap to sync) and Compose. */}
          {connected ? (
            <div className="mail-mbar">
              <button
                type="button"
                className="mail-icon-btn"
                aria-label={`Folders (showing ${currentFolderLabel})`}
                aria-expanded={foldersOpen}
                onClick={() => setFoldersOpen((o) => !o)}
              >
                <FoldersIcon />
                {counts.unmatched > 0 && !seat ? <span className="mail-mbar-badge">{counts.unmatched}</span> : null}
              </button>
              <button type="button" className={`mail-mbar-status sync-${syncState(sync, busy)}`} onClick={() => { setPullSyncing(false); void syncNow(false) }} disabled={busy} aria-label="Sync now">
                <span className="mail-mbar-line">{syncText(sync, busy, nowTick)}</span>
                <span className="mail-mbar-sub">{counts.unread > 0 ? `${counts.unread} unread` : 'Tap to sync'}</span>
              </button>
              <button type="button" className="mail-icon-btn mail-compose-btn" aria-label="Compose" onClick={() => setComposeConfig({})}>
                <ComposeIcon />
              </button>
            </div>
          ) : null}
        </div>

        {/* reader */}
        <div className="reader">
          {!active ? (
            <div className="empty m-auto">Select a thread to read.</div>
          ) : (
            <>
              <div className="reader-header">
                <div className="reader-top">
                  <button type="button" className="reader-back" onClick={closeThread} aria-label="Back to the list">
                    <span aria-hidden>‹</span> {currentFolderLabel}
                  </button>
                  <div className="reader-actions">
                    <button className="btn btn-ghost btn-sm mail-hide-single" title="Reply (⌘R)" onClick={() => { setReplyAllMode(false); replyRef.current?.focus() }}>↩ Reply</button>
                    <button className="btn btn-ghost btn-sm mail-hide-single" title="Reply all (⌘⇧R)" onClick={() => { setReplyAllMode(true); replyRef.current?.focus() }}>Reply all</button>
                    {fullView ? null : (
                      <button className="btn btn-ghost btn-sm mail-hide-single" title="Open in full view (v or double click)" onClick={() => setFullView(true)}>⤢ Full view</button>
                    )}
                    {active.in_trash ? (
                      <button className="btn btn-ghost btn-sm" onClick={() => threadAction('untrash')}>Restore</button>
                    ) : (
                      <button className="btn btn-ghost btn-sm" title="Archive (e)" onClick={() => { threadAction(active.in_inbox ? 'archive' : 'unarchive'); if (active.in_inbox) closeThread() }}>
                        {active.in_inbox ? 'Archive' : 'Move to inbox'}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm mail-hide-single" title="Mark unread (Shift+U)" onClick={() => threadAction(active.is_unread ? 'read' : 'unread')}>{active.is_unread ? 'Mark read' : 'Mark unread'}</button>
                    <button className={`btn btn-ghost btn-sm ${active.is_starred ? 'text-[var(--amber-strong)]!' : ''}`} title="Star (s)" aria-label={active.is_starred ? 'Unstar' : 'Star'} aria-pressed={active.is_starred} onClick={() => threadAction(active.is_starred ? 'unstar' : 'star')}>★</button>
                    <button className="btn btn-ghost btn-sm mail-hide-single" title="Forward (⌘⇧F)" onClick={startForward} disabled={busy || messages.length === 0}>Forward</button>
                    {!seat ? (
                      <button className="btn btn-ghost btn-sm mail-hide-single" title="Email a video call link" onClick={inviteFromThread}>📹 Call invite</button>
                    ) : null}
                    <button className="btn btn-ghost btn-sm text-[var(--red-strong)]!" title="Trash (#)" aria-label="Trash" onClick={() => { threadAction('trash'); closeThread() }} disabled={active.in_trash}>
                      <span className="mail-hide-single">Trash</span><span className="mail-show-single" aria-hidden>🗑</span>
                    </button>
                    <div className="relative mail-show-single">
                      <button
                        className="btn btn-ghost btn-sm"
                        aria-haspopup="menu"
                        aria-expanded={readerMenuOpen}
                        aria-label="More actions"
                        onClick={() => setReaderMenuOpen((o) => !o)}
                      >
                        ⋯
                      </button>
                      {readerMenuOpen ? (
                        <div role="menu" className="mail-menu">
                          <button role="menuitem" onClick={() => { setReaderMenuOpen(false); threadAction(active.is_unread ? 'read' : 'unread'); if (!active.is_unread) closeThread() }}>
                            {active.is_unread ? 'Mark read' : 'Mark unread'}
                          </button>
                          <button role="menuitem" onClick={() => { setReaderMenuOpen(false); void startForward() }} disabled={busy || messages.length === 0}>
                            Forward
                          </button>
                          {!seat ? (
                            <button role="menuitem" onClick={inviteFromThread}>Send a call invite</button>
                          ) : null}
                          {!seat && !active.contact_id ? (
                            <button role="menuitem" onClick={() => { setReaderMenuOpen(false); setAddToCrm(active.gmail_thread_id) }}>Add to CRM</button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    {fullView ? (
                      <button className="btn btn-ghost btn-sm full-view-close" title="Close (Esc)" aria-label="Close full view" onClick={() => setFullView(false)}>✕</button>
                    ) : null}
                  </div>
                </div>
                <div className="reader-subject">{active.subject}</div>

                {/* CRM link: who this conversation belongs to. Seats see the contact only. */}
                {seat ? (
                  active.contact_id ? (
                    <div className="crm-bar">
                      <div className="crm-field">
                        <span className="crm-label">Contact</span>
                        <Link className="crm-value" href={`/sales/contacts/${active.contact_id}`}>{active.contact_name ?? 'Contact'}</Link>
                      </div>
                    </div>
                  ) : null
                ) : (
                <div className="crm-bar">
                  <div className="crm-field">
                    <span className="crm-label">Account</span>
                    {active.account_id ? (
                      <Link className="crm-value" href={`/crm/accounts/${active.account_id}`}>{active.account_name ?? 'Account'}</Link>
                    ) : (
                      <div className="crm-picker">
                        <EntityCombobox
                          label=""
                          entity="account"
                          value=""
                          placeholder="Link to an account…"
                          onChange={(opt) => { if (opt.id) threadAction('link', { account_id: opt.id, account_name: opt.label }) }}
                        />
                      </div>
                    )}
                  </div>
                  {active.account_id ? (
                    <div className="crm-field">
                      <span className="crm-label">Contact</span>
                      {active.contact_id ? (
                        <>
                          <Link className="crm-value" href={`/crm/contacts/${active.contact_id}`}>{active.contact_name ?? 'Contact'}</Link>
                          <button
                            className="crm-clear"
                            title="Clear contact"
                            aria-label="Clear contact"
                            onClick={() => threadAction('link', { account_id: active.account_id, account_name: active.account_name, contact_id: null })}
                          >✕</button>
                        </>
                      ) : (
                        <div className="crm-picker">
                          <EntityCombobox
                            label=""
                            entity="contact"
                            value=""
                            placeholder="Link a contact…"
                            filters={{ account_id: active.account_id }}
                            onChange={(opt) => { if (opt.id) threadAction('link', { account_id: active.account_id, account_name: active.account_name, contact_id: opt.id, contact_name: opt.label }) }}
                          />
                        </div>
                      )}
                    </div>
                  ) : null}
                  {!active.contact_id ? (
                    <button
                      type="button"
                      className="crm-add"
                      title="Make a CRM contact from this email, filled in from their signature"
                      onClick={() => setAddToCrm(active.gmail_thread_id)}
                    >
                      + Add to CRM
                    </button>
                  ) : crmNote && crmNote.threadId === active.gmail_thread_id && crmNote.contactId === active.contact_id ? (
                    <span className="crm-note" role="status">{crmNote.text}</span>
                  ) : null}
                  {active.account_id ? (
                    <button className="crm-unlink" onClick={() => threadAction('unlink')}>Unlink</button>
                  ) : null}
                </div>
                )}
              </div>

              <div className="reader-body">
                {loadingMessages && messages.length === 0 ? <MessagesSkeleton /> : null}
                {messages.length > 1 ? (
                  <div className="thread-summary">
                    <span>{messages.length} messages in this conversation</span>
                    {fullView ? null : (
                      <button type="button" className="thread-summary-btn" onClick={toggleExpandAll}>
                        {allExpanded ? 'Collapse earlier' : 'Expand all'}
                      </button>
                    )}
                  </div>
                ) : null}
                {messages.map((m, idx) => {
                  // Earlier messages fold to one line, like Gmail; the latest stays open.
                  // In full view every message is open, like an Apple Mail window.
                  const folded = !fullView && idx < messages.length - 1 && !expandedMsgs.has(m.id)
                  if (folded) {
                    return (
                      <button type="button" className="message message-folded" key={m.id} onClick={() => setExpandedMsgs((s) => new Set(s).add(m.id))}>
                        <span className="msg-from">{m.from_name || m.from_address}</span>
                        <span className="msg-fold-snippet">{m.snippet}</span>
                        <span className="msg-time">{m.received_at || m.sent_at ? timeLabel((m.received_at || m.sent_at)!) : ''}</span>
                      </button>
                    )
                  }
                  return (
                  <div className="message" key={m.id}>
                    <div className="message-head">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-[13px] font-bold ${m.direction === 'outbound' ? 'bg-[var(--emerald-dim)] text-[var(--emerald-strong)]' : 'bg-[var(--accent-dim)] text-[var(--accent-strong)]'}`}>{initials(m.from_name || m.from_address)}</div>
                      <div className="flex-1">
                        <div className="msg-from">{m.from_name || m.from_address}</div>
                        <div className="msg-to">to {m.to_addresses?.join(', ') || '—'}</div>
                      </div>
                      <div className="msg-time">{m.received_at || m.sent_at ? timeLabel((m.received_at || m.sent_at)!) : ''}</div>
                    </div>
                    <div className="msg-body">
                      {m.gmail_message_id && looksLikeInvite(m) ? <InviteCard messageId={m.gmail_message_id} /> : null}
                      {m.body_html
                        ? <SafeEmailHtml html={m.body_html} />
                        : m.body_text
                          ? <pre className="whitespace-pre-wrap">{m.body_text}</pre>
                          : <span className="text-[color:var(--text-3)]">{m.snippet || '(no content)'}</span>}
                    </div>
                    <EmailOpenBadge message={m} />
                    {(m.attachments ?? []).length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.attachments!.map((a) => (
                          <a
                            key={a.attachment_id}
                            className="tag-chip grey"
                            href={`/api/gmail/attachments/${m.gmail_message_id}/${a.attachment_id}`}
                            download={a.filename}
                          >
                            📎 {a.filename}{a.size_bytes ? ` · ${formatSize(a.size_bytes)}` : ''}
                          </a>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  )
                })}
              </div>

              <div className="reader-reply">
                <textarea ref={replyRef} className={`reply-input ${reply ? 'has-text' : ''}`} placeholder={replyAllMode ? 'Reply all…' : 'Reply…'} value={reply} onChange={(e) => setReply(e.target.value)} />
                <div className="reply-actions">
                  <span className="reply-from">From {selfEmail || 'your Workspace mailbox'}</span>
                  <button className="btn btn-ghost btn-sm ml-auto" onClick={popOutReply} title="Rich-text compose" aria-label="Pop out" disabled={!active}>⤢<span className="mail-hide-single"> Pop out</span></button>
                  <button className="btn btn-ghost btn-sm" onClick={() => sendReply(true)} disabled={busy || !reply.trim()}>Reply all</button>
                  <button className="btn btn-primary btn-sm" onClick={() => sendReply(false)} disabled={busy || !reply.trim()}>Send</button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      </div>
    </div>
    </div>
  )
}

// Simple shimmer placeholders (no library) matching the .thmock surfaces. The
// gradient and the infinite sweep live in `.os-shimmer-bar` (globals.css) rather
// than in an inline style, so `prefers-reduced-motion` can actually switch the
// animation off — a stylesheet rule cannot override an inline `animation`.

function ThreadListSkeleton() {
  return (
    <div aria-hidden>
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="thread pointer-events-none">
          <div className="thread-row">
            <div className="os-shimmer-bar h-3 flex-1" />
            <div className="os-shimmer-bar h-2.5 w-[34px]" />
          </div>
          <div className="os-shimmer-bar mt-1.5 h-[13px] w-[70%]" />
          <div className="os-shimmer-bar mt-1.5 h-2.5 w-[90%]" />
        </div>
      ))}
    </div>
  )
}

function MessagesSkeleton() {
  return (
    <div aria-hidden>
      {Array.from({ length: 3 }).map((_, i) => (
        <div className="message" key={i}>
          <div className="message-head">
            <div className="os-shimmer-bar h-[34px] w-[34px] rounded-pill!" />
            <div className="flex-1">
              <div className="os-shimmer-bar h-3 w-2/5" />
              <div className="os-shimmer-bar mt-1.5 h-2.5 w-[55%]" />
            </div>
          </div>
          <div className="os-shimmer-bar mt-2.5 h-2.5 w-[95%]" />
          <div className="os-shimmer-bar mt-1.5 h-2.5 w-[88%]" />
          <div className="os-shimmer-bar mt-1.5 h-2.5 w-3/5" />
        </div>
      ))}
    </div>
  )
}

const PULL_TRIGGER = 56
const PULL_MAX = 80

type SyncState = 'busy' | 'red' | 'amber' | 'ok'

function syncState(sync: SyncStatus, busy: boolean): SyncState {
  return busy ? 'busy' : sync.needsReconnect ? 'red' : sync.error ? 'amber' : 'ok'
}

function syncText(sync: SyncStatus, busy: boolean, now: number): string {
  const ago = agoLabel(sync.syncedAt, now)
  return busy
    ? 'Syncing…'
    : sync.needsReconnect
      ? 'Google disconnected'
      : sync.error
        ? 'Sync problem'
        : ago
          ? `Synced ${ago}`
          : 'Syncs every 5 min'
}

function SyncIndicator({ sync, live, busy, now }: { sync: SyncStatus; live: LiveStatus; busy: boolean; now: number }) {
  const state = syncState(sync, busy)
  const text = syncText(sync, busy, now)
  const title = `${text}. ${live === 'live' ? 'New mail appears here as it lands.' : 'Live updates are offline; the list refreshes when you come back to the tab.'}`
  return (
    <span className={`sync-indicator sync-${state}`} title={title}>
      <span className="sync-dot" aria-hidden />
      {text}
    </span>
  )
}

/* Phone toolbar icons. Stroke icons at 22px, coloured by currentColor. */
function IconSvg({ children }: { children: ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}

function FoldersIcon() {
  return <IconSvg><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></IconSvg>
}

function ComposeIcon() {
  return <IconSvg><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></IconSvg>
}

function MoreIcon() {
  return <IconSvg><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></IconSvg>
}

function RefreshIcon() {
  return <IconSvg><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" /></IconSvg>
}
