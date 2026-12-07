import RfiLibraryClient from '@/components/rfi/admin/RfiLibraryClient'
import SectionHeading from '@/components/os/settings/SectionHeading'
import { assertRfiAdminPage } from '@/lib/rfi/http'
import { loadLibrary } from '@/lib/rfi/server'

export const metadata = { title: 'RFI library' }
export const dynamic = 'force-dynamic'

export default async function RfiLibraryPage() {
  await assertRfiAdminPage()
  const library = await loadLibrary({ includeInactive: true })
  return (
    <div>
      <SectionHeading slug="rfi" />
      <RfiLibraryClient initial={library} />
    </div>
  )
}
