import Link from 'next/link'
import { notFound } from 'next/navigation'
import ContractTemplateEditor from '@/components/os/settings/ContractTemplateEditor'
import { getContractSettings, getTemplate, providerParty } from '@/lib/contracts/data'
import { defaultTemplate } from '@/lib/contracts/templates'
import { requireSettingsAdmin } from '@/lib/settings/guard'

export const metadata = { title: 'Agreement template' }
export const dynamic = 'force-dynamic'

export default async function ContractTemplatePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const { supabase } = await requireSettingsAdmin()
  const template = await getTemplate(slug, supabase).catch(() => null)
  if (!template) notFound()
  const provider = await providerParty(await getContractSettings(supabase), supabase)

  return (
    <div className="space-y-4">
      <div>
        <Link href="/settings/contracts" className="text-sm text-[color:var(--accent-strong)] hover:underline">
          Contracts
        </Link>
        <h2 className="os-section-title mt-1">{template.name}</h2>
        <p className="mt-1 text-sm text-[color:var(--text-2)]">
          Blank lines split a clause into numbered paragraphs. Lines starting with a dash and a space are bullet points. Signed agreements keep the wording they were signed with.
        </p>
      </div>
      <ContractTemplateEditor template={template} hasDefault={Boolean(defaultTemplate(template.slug))} provider={provider} />
    </div>
  )
}
