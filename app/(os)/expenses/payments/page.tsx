import Link from 'next/link'
import { redirect } from 'next/navigation'
import type { SupabaseClient } from '@supabase/supabase-js'
import PageHeader from '@/components/ui/PageHeader'
import SupplierPaymentsClient from '@/components/os/SupplierPaymentsClient'
import { getCurrentProfile, roleIsAdmin } from '@/lib/auth/roles'
import { revolutConfigured } from '@/lib/revolut/client'
import { listPayees, listSupplierPayments } from '@/lib/revolut/payments'
import { createClient } from '@/lib/supabase/server'
import type { Payee, SupplierPayment } from '@/lib/types'

export const metadata = { title: 'Payments' }
export const dynamic = 'force-dynamic'

export default async function SupplierPaymentsPage() {
  const supabase = await createClient()
  const profile = await getCurrentProfile(supabase)
  if (!roleIsAdmin(profile?.role)) redirect('/expenses')

  const configured = revolutConfigured()
  let payees: Payee[] = []
  let payeeError: string | null = null
  let payments: SupplierPayment[] = []
  let paymentsError: string | null = null

  const [payeeResult, paymentResult] = await Promise.allSettled([
    configured ? listPayees() : Promise.resolve([]),
    listSupplierPayments(supabase as unknown as SupabaseClient),
  ])
  if (payeeResult.status === 'fulfilled') payees = payeeResult.value
  else payeeError = payeeResult.reason instanceof Error ? payeeResult.reason.message : 'Could not load payees from Revolut.'
  if (paymentResult.status === 'fulfilled') payments = paymentResult.value
  else paymentsError = 'Payments table not found. Run the supplier payments migration in Supabase.'

  const { data: accounts } = await supabase.from('bank_accounts').select('currency').eq('provider', 'revolut')
  const currencies = [...new Set(((accounts ?? []) as Array<{ currency: string }>).map((a) => a.currency))].sort()

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Finance"
        title="Payments"
        description="Queue a supplier payment here and it lands in the Revolut app as a draft. Nothing is sent until you approve it there."
        actions={
          <>
            <Link href="/expenses/bank" className="btn btn-ghost">
              Bank feed
            </Link>
            <Link href="/expenses" className="btn btn-ghost">
              Back to expenses
            </Link>
          </>
        }
      />
      <SupplierPaymentsClient
        configured={configured}
        payees={payees}
        payeeError={payeeError}
        payments={payments}
        paymentsError={paymentsError}
        currencies={currencies.length > 0 ? currencies : ['GBP']}
      />
    </div>
  )
}
