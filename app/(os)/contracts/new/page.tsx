import Link from 'next/link'
import ContractForm, { type ContractFormValues } from '@/components/os/ContractForm'
import PageHeader from '@/components/ui/PageHeader'
import { loadContractFormOptions } from '@/lib/contracts/form-options'
import { loadRetainer } from '@/lib/retainers/data'
import { createClient } from '@/lib/supabase/server'

export const metadata = { title: 'New agreement' }
export const dynamic = 'force-dynamic'

/** New standalone agreement. ?retainer=<id> fills the client, links and monthly lines from a retainer. */
export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ retainer?: string; template?: string }> }) {
  const query = await searchParams
  const supabase = await createClient()
  const options = await loadContractFormOptions(supabase)
  const retainer = query.retainer ? await loadRetainer(query.retainer, supabase).catch(() => null) : null

  const account = retainer?.account_id ? options.accounts.find((a) => a.id === retainer.account_id) ?? null : null
  const contact = retainer?.contact_id ? options.contacts.find((c) => c.id === retainer.contact_id) ?? null : null
  const pickTemplate = (kind: string) => options.templates.find((t) => t.kind === kind)?.id
  const guessedKind = retainer ? (/host/i.test(retainer.title) ? 'hosting' : /seo|search|maint/i.test(retainer.title) ? 'seo' : 'consulting') : null

  const initial: ContractFormValues = {
    template_id: (query.template && options.templates.some((t) => t.id === query.template) ? query.template : null) ?? (guessedKind ? pickTemplate(guessedKind) : undefined) ?? options.templates[0]?.id ?? '',
    account_id: retainer?.account_id ?? null,
    contact_id: retainer?.contact_id ?? null,
    engagement_id: retainer?.engagement_id ?? null,
    retainer_id: retainer?.id ?? null,
    client: {
      legal_name: account?.name ?? '',
      company_number: account?.company_number ?? '',
      address: account?.address ?? '',
      email: retainer?.signer_email ?? contact?.email ?? '',
      signatory_name: retainer?.signer_name ?? contact?.name ?? '',
      signatory_role: contact?.role ?? '',
    },
    services: retainer?.lines.length
      ? retainer.lines.map((l) => ({ title: l.description, detail: null, qty: Number(l.qty) || 1, unit_price: Number(l.unit_price) || 0, monthly: true }))
      : [{ title: '', detail: '', qty: 1, unit_price: 0, monthly: true }],
    vat_rate: retainer ? Number(retainer.vat_rate) || 0 : 0,
    payment_terms: retainer
      ? retainer.collection_method === 'direct_debit'
        ? 'Monthly by Direct Debit through GoCardless.'
        : `Monthly by bank transfer within ${retainer.payment_terms_days} days of each invoice.`
      : '',
    terms: {},
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<Link href="/contracts" className="hover:underline">Contracts</Link>}
        title="New agreement"
        description={retainer ? `For the retainer ${retainer.title}.` : 'Create a draft, check the PDF, then issue it for signature.'}
      />
      {options.templates.length === 0 ? (
        <div className="os-card p-5 text-sm text-[color:var(--text-2)]">No templates yet. Run the contracts SQL, then come back.</div>
      ) : (
        <ContractForm contractId={null} options={options} initial={initial} />
      )}
    </div>
  )
}
