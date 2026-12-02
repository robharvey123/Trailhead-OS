import { notFound } from 'next/navigation'
import PageHeader from '@/components/ui/PageHeader'
import RfiTrackerClient from '@/components/rfi/admin/RfiTrackerClient'
import { RfiStatusPill } from '@/components/rfi/admin/shared'
import { assertRfiAdminPage } from '@/lib/rfi/http'
import { RfiError, builderItemsFromDetail, getRequestDetail, loadLibrary } from '@/lib/rfi/server'

export const metadata = { title: 'Information request' }
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function RfiTrackerPage({ params }: { params: Promise<{ id: string }> }) {
  await assertRfiAdminPage()
  const { id } = await params
  if (!UUID.test(id)) notFound()
  const detail = await getRequestDetail(id).catch((error) => {
    if (error instanceof RfiError && error.status === 404) return null
    throw error
  })
  if (!detail) notFound()
  const library = await loadLibrary()

  const builderItems = builderItemsFromDetail(detail)

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/rfi', label: 'Information Requests' }}
        eyebrow={detail.account?.name ?? (detail.request.client_name ? `${detail.request.client_name} (no account yet)` : 'Information request')}
        title={
          <span className="inline-flex flex-wrap items-center gap-3">
            {detail.request.title}
            <RfiStatusPill status={detail.request.status} archived={Boolean(detail.request.archived_at)} />
          </span>
        }
      />
      <RfiTrackerClient detail={detail} presets={library.presets} builderItems={builderItems} />
    </div>
  )
}
