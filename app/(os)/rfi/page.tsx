import Link from 'next/link'
import PageHeader from '@/components/ui/PageHeader'
import RfiListClient from '@/components/rfi/admin/RfiListClient'
import { assertRfiAdminPage } from '@/lib/rfi/http'
import { listRequests } from '@/lib/rfi/server'

export const metadata = { title: 'Information Requests' }
export const dynamic = 'force-dynamic'

export default async function RfiListPage({ searchParams }: { searchParams?: Promise<{ archived?: string }> }) {
  await assertRfiAdminPage()
  const params = searchParams ? await searchParams : undefined
  const showArchived = params?.archived === '1'
  const rows = await listRequests({ include_archived: showArchived }).catch(() => [])
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Work"
        title="Information Requests"
        count={rows.length}
        description="Checklists sent to clients for logos, photos, wording and logins, tracked in one place."
        actions={
          <Link href="/rfi/new" className="btn btn-primary">
            New request
          </Link>
        }
      />
      <RfiListClient rows={rows} showArchived={showArchived} />
    </div>
  )
}
