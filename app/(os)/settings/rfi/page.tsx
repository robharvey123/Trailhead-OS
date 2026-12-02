import PageHeader from '@/components/ui/PageHeader'
import RfiLibraryClient from '@/components/rfi/admin/RfiLibraryClient'
import { assertRfiAdminPage } from '@/lib/rfi/http'
import { loadLibrary } from '@/lib/rfi/server'

export const metadata = { title: 'RFI library' }
export const dynamic = 'force-dynamic'

export default async function RfiLibraryPage() {
  await assertRfiAdminPage()
  const library = await loadLibrary({ includeInactive: true })
  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/settings', label: 'Settings' }}
        eyebrow="Settings"
        title="RFI library"
        description="The questions and templates behind every information request. Requests already sent keep their own copy."
      />
      <RfiLibraryClient initial={library} />
    </div>
  )
}
