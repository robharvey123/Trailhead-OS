'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Chip, LinkStatePill, ProgressBar, RfiStatusPill, copyText, fmtDate, rfiAction, sendViaWhatsApp } from '@/components/rfi/admin/shared'
import type { RfiListRow } from '@/lib/rfi/server'
import type { RfiRequestStatus } from '@/lib/rfi/types'

const FILTERS: Array<{ value: 'all' | 'waiting' | RfiRequestStatus; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'waiting', label: 'With the client' },
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'closed', label: 'Closed' },
]

export default function RfiListClient({
  rows,
  showArchived,
  compact = false,
  onChanged,
}: {
  rows: RfiListRow[]
  showArchived: boolean
  compact?: boolean
  /** Record tabs fetch their own rows; they refetch instead of refreshing the page. */
  onChanged?: () => void
}) {
  const router = useRouter()
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase()
    return rows.filter((r) => {
      if (filter === 'waiting' && !(r.status === 'sent' || r.status === 'in_progress')) return false
      if (filter !== 'all' && filter !== 'waiting' && r.status !== filter) return false
      if (!term) return true
      return [r.title, r.account?.name, r.client_name, r.engagement?.name, r.project?.name].some((v) => v?.toLowerCase().includes(term))
    })
  }, [rows, filter, search])

  async function run(row: RfiListRow, action: string) {
    setBusy(`${row.id}:${action}`)
    try {
      if (action === 'copy') {
        if (row.link_url) await copyText(row.link_url, 'Link copied')
        else {
          const { link } = await rfiAction<{ link: { url: string } }>(row.id, row.link_state === 'none' ? 'create_link' : 'regenerate_link')
          await copyText(link.url, row.link_state === 'none' ? 'Link created and copied' : 'New link created and copied. The old one no longer works.')
        }
      } else if (action === 'whatsapp') {
        await sendViaWhatsApp(row.id)
        toast.success('WhatsApp opened with the message ready. Press send there.')
      } else if (action === 'revoke_link') {
        if (!window.confirm('Revoke this link? The client will see a "no longer active" page until you make a new one.')) return
        await rfiAction(row.id, 'revoke_link')
        toast.success('Link revoked')
      } else if (action === 'duplicate') {
        const { request } = await rfiAction<{ request: { id: string } }>(row.id, 'duplicate')
        toast.success('Duplicated as a draft')
        router.push(`/rfi/${request.id}`)
        return
      } else {
        await rfiAction(row.id, action)
        toast.success(action === 'archive' ? 'Archived' : 'Restored')
      }
      if (onChanged) onChanged()
      else router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That did not work.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      {!compact ? (
        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map((f) => (
            <Chip key={f.value} active={filter === f.value} onClick={() => setFilter(f.value)}>
              {f.label}
            </Chip>
          ))}
          <input
            type="search"
            className="os-input ml-auto w-full px-3 py-2 text-sm sm:w-64"
            placeholder="Search title or account"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search requests"
          />
          <Link href={showArchived ? '/rfi' : '/rfi?archived=1'} className="text-sm text-[color:var(--text-2)] hover:text-[color:var(--text)]">
            {showArchived ? 'Hide archived' : 'Show archived'}
          </Link>
        </div>
      ) : null}

      <div className="os-card overflow-x-auto p-4 sm:p-6">
        {shown.length === 0 ? (
          <div className="rounded-card border border-dashed border-[color:var(--border)] px-4 py-10 text-center text-sm text-[color:var(--text-3)]">
            {rows.length === 0 ? 'No information requests yet.' : 'Nothing matches these filters.'}
          </div>
        ) : (
          <table className="min-w-full text-sm">
            <thead className="text-left">
              <tr>
                <th className="os-label pb-3 pr-4">Request</th>
                {!compact ? <th className="os-label pb-3 pr-4">Account</th> : null}
                <th className="os-label pb-3 pr-4">Status</th>
                <th className="os-label pb-3 pr-4">Progress</th>
                <th className="os-label pb-3 pr-4">Last activity</th>
                <th className="os-label pb-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id} className="border-t border-[color:var(--border)] align-top">
                  <td className="py-3 pr-4">
                    <Link href={`/rfi/${row.id}`} className="font-medium text-[color:var(--text)] hover:underline">
                      {row.title}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[color:var(--text-3)]">
                      <LinkStatePill state={row.link_state} />
                      {row.due_date ? <span>Due {fmtDate(row.due_date)}</span> : null}
                      {row.progress.need_help > 0 ? <span className="font-semibold text-amber-700 dark:text-amber-300">{row.progress.need_help} need help</span> : null}
                    </div>
                  </td>
                  {!compact ? (
                    <td className="py-3 pr-4 text-[color:var(--text-2)]">
                      {row.account ? (
                        <Link href={`/crm/accounts/${row.account.id}`} className="hover:underline">
                          {row.account.name}
                        </Link>
                      ) : row.client_name ? (
                        <span>
                          {row.client_name} <span className="text-xs text-[color:var(--text-3)]">(no account yet)</span>
                        </span>
                      ) : (
                        <span className="text-[color:var(--text-3)]">No account yet</span>
                      )}
                    </td>
                  ) : null}
                  <td className="py-3 pr-4">
                    <RfiStatusPill status={row.status} archived={row.archived} />
                  </td>
                  <td className="py-3 pr-4">
                    <ProgressBar done={row.progress.required_done} total={row.progress.required_total} />
                  </td>
                  <td className="py-3 pr-4 text-[color:var(--text-2)]">{fmtDate(row.last_activity_at ?? row.created_at)}</td>
                  <td className="py-3">
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      <Link href={`/rfi/${row.id}`} className="text-[color:var(--accent-strong)] hover:text-[color:var(--accent-hover)]">
                        Open
                      </Link>
                      {row.status !== 'closed' ? (
                        <button type="button" disabled={busy !== null} className="text-[color:var(--text-2)] hover:text-[color:var(--text)]" onClick={() => void run(row, 'copy')}>
                          Copy link
                        </button>
                      ) : null}
                      {row.status !== 'closed' ? (
                        <button type="button" disabled={busy !== null} className="text-[color:var(--text-2)] hover:text-[color:var(--text)]" onClick={() => void run(row, 'whatsapp')}>
                          WhatsApp
                        </button>
                      ) : null}
                      {row.link_state === 'active' ? (
                        <button type="button" disabled={busy !== null} className="text-[color:var(--text-2)] hover:text-[color:var(--text)]" onClick={() => void run(row, 'revoke_link')}>
                          Revoke link
                        </button>
                      ) : null}
                      <button type="button" disabled={busy !== null} className="text-[color:var(--text-2)] hover:text-[color:var(--text)]" onClick={() => void run(row, 'duplicate')}>
                        Duplicate
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        className="text-[color:var(--text-2)] hover:text-[color:var(--text)]"
                        onClick={() => void run(row, row.archived ? 'unarchive' : 'archive')}
                      >
                        {row.archived ? 'Restore' : 'Archive'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
