import PageHeader from '@/components/ui/PageHeader'
import NewRfiClient from '@/components/rfi/admin/NewRfiClient'
import { assertRfiAdminPage } from '@/lib/rfi/http'
import { builderItemsFromPreset, findPreset, loadLibrary } from '@/lib/rfi/server'
import { supabaseService } from '@/lib/supabase/service'

export const metadata = { title: 'New information request' }
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const ACCOUNT_COLUMN = { accounts: null, engagements: 'end_client_account_id', projects: 'account_id' } as const

async function named(table: keyof typeof ACCOUNT_COLUMN, id: string | undefined) {
  if (!id || !UUID.test(id)) return null
  const accountColumn = ACCOUNT_COLUMN[table]
  const { data } = await supabaseService
    .from(table)
    .select(accountColumn ? `id, name, ${accountColumn}` : 'id, name')
    .eq('id', id)
    .maybeSingle()
  if (!data) return null
  const row = data as unknown as Record<string, unknown>
  return { id: String(row.id), name: String(row.name ?? ''), account_id: accountColumn ? ((row[accountColumn] as string | null) ?? null) : null }
}

export default async function NewRfiPage({
  searchParams,
}: {
  searchParams?: Promise<{ account_id?: string; engagement_id?: string; project_id?: string; preset?: string }>
}) {
  await assertRfiAdminPage()
  const params = (searchParams ? await searchParams : undefined) ?? {}
  const library = await loadLibrary()
  const preset = findPreset(library, params.preset && library.presets.some((p) => p.key === params.preset) ? params.preset : null)
  const [engagement, project] = await Promise.all([named('engagements', params.engagement_id), named('projects', params.project_id)])
  // A record tab pre-fills the account from the engagement or project when it was not given.
  const account = await named('accounts', params.account_id ?? engagement?.account_id ?? project?.account_id ?? undefined)

  return (
    <div className="space-y-6">
      <PageHeader back={{ href: '/rfi', label: 'Information Requests' }} eyebrow="Work" title="New information request" />
      <NewRfiClient
        presets={library.presets}
        initialPresetKey={preset.key}
        initialItems={builderItemsFromPreset(library, preset.key)}
        account={account ? { id: account.id, name: account.name } : null}
        engagement={engagement ? { id: engagement.id, name: engagement.name } : null}
        project={project ? { id: project.id, name: project.name } : null}
      />
    </div>
  )
}
