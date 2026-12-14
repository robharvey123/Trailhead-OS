import { PayPalConnection } from '@/components/os/PayPalSettings'
import RemittanceAccountsSection from '@/components/os/RemittanceAccountsSection'
import { RevolutConnection } from '@/components/os/RevolutSettings'
import { StripeConnection } from '@/components/os/StripeSettings'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field, SettingsPill } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getCompanySettings } from '@/lib/company-settings'
import { listRemittanceAccounts } from '@/lib/db/remittance-accounts'
import { getPayPalStatus } from '@/lib/paypal/sync'
import { revolutIsSandbox } from '@/lib/revolut/client'
import { getRevolutStatus } from '@/lib/revolut/sync'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { getStripeStatus } from '@/lib/stripe/sync'
import { saveSettings } from '../actions'

export const metadata = { title: 'Banking settings' }
export const dynamic = 'force-dynamic'

export default async function BankingSettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  const [company, remittanceAccounts, revolut, paypal, stripe] = await Promise.all([
    getCompanySettings(supabase),
    listRemittanceAccounts(supabase).catch(() => []),
    getRevolutStatus().catch(() => null),
    getPayPalStatus().catch(() => null),
    getStripeStatus().catch(() => null),
  ])
  const stripePill = !stripe?.configured
    ? { tone: 'grey' as const, text: 'Not set up' }
    : stripe.mode === 'test'
      ? { tone: 'amber' as const, text: 'Test mode' }
      : stripe.lastSyncError
        ? { tone: 'amber' as const, text: 'Sync failing' }
        : stripe.lastSyncedAt
          ? { tone: 'green' as const, text: 'Connected' }
          : { tone: 'amber' as const, text: 'Not synced yet' }
  const paypalPill = !paypal?.configured
    ? { tone: 'grey' as const, text: 'Not set up' }
    : paypal.lastSyncError
      ? { tone: 'amber' as const, text: 'Sync failing' }
      : paypal.lastSyncedAt
        ? { tone: 'green' as const, text: paypal.sandbox ? 'Connected (sandbox)' : 'Connected' }
        : { tone: 'amber' as const, text: 'Not synced yet' }

  const sandbox = revolutIsSandbox()
  const revolutPill = !revolut?.configured
    ? { tone: 'grey' as const, text: 'Not set up' }
    : revolut.lastSyncError
      ? { tone: 'amber' as const, text: 'Sync failing' }
      : revolut.lastSyncedAt
        ? { tone: 'green' as const, text: sandbox ? 'Connected (sandbox)' : 'Connected' }
        : { tone: 'amber' as const, text: 'Not synced yet' }

  return (
    <div className="space-y-5">
      <SectionHeading slug="banking" />

      <SettingsCard
        title="Invoice bank account"
        description="The main account printed on GBP invoices and shown on the online invoice. Leave the account number blank to hide the payment block."
      >
        <SettingsForm save={saveSettings.bind(null, 'bank')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Account name">
              <input name="bank_account_name" defaultValue={company.bank_account_name ?? ''} placeholder="Trailhead Holdings Ltd" className="os-input w-full" />
            </Field>
            <Field label="Bank">
              <input name="bank_name" defaultValue={company.bank_name ?? ''} placeholder="e.g. Revolut Business" className="os-input w-full" />
            </Field>
            <Field label="Sort code">
              <input name="bank_sort_code" defaultValue={company.bank_sort_code ?? ''} placeholder="12-34-56" inputMode="numeric" className="os-input w-full" />
            </Field>
            <Field label="Account number">
              <input name="bank_account_number" defaultValue={company.bank_account_number ?? ''} placeholder="12345678" inputMode="numeric" className="os-input w-full" />
            </Field>
            <Field label="IBAN" hint="Optional, for clients paying from abroad.">
              <input name="bank_iban" defaultValue={company.bank_iban ?? ''} placeholder="GB00 XXXX 0000 0000 0000 00" className="os-input w-full" />
            </Field>
            <Field label="BIC">
              <input name="bank_bic" defaultValue={company.bank_bic ?? ''} placeholder="XXXXGB00" className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard
        title="Other remittance accounts"
        description="Extra beneficiary blocks per currency and rail. Default ones print on every invoice in that currency; the rest you pick per invoice."
      >
        <RemittanceAccountsSection initialAccounts={remittanceAccounts} />
      </SettingsCard>

      <SettingsCard
        title="Revolut Business"
        description="Matches money received to open invoices, feeds card and outgoing payments into expenses, and shows live balances on the dashboard."
        status={<SettingsPill tone={revolutPill.tone}>{revolutPill.text}</SettingsPill>}
      >
        <RevolutConnection
          configured={Boolean(revolut?.configured)}
          webhookRegistered={Boolean(revolut?.webhookRegistered)}
          lastSyncedAt={revolut?.lastSyncedAt ?? null}
          lastSyncError={revolut?.lastSyncError ?? null}
          receiptsNote={revolut?.receiptsNote ?? null}
        />
      </SettingsCard>

      <SettingsCard
        title="PayPal"
        description="Your PayPal balance as a bank account in Books. Payments in are matched to invoices, PayPal fees go to bank charges, and withdrawals to Revolut are transfers, not income."
        status={<SettingsPill tone={paypalPill.tone}>{paypalPill.text}</SettingsPill>}
      >
        <PayPalConnection
          configured={Boolean(paypal?.configured)}
          webhookConfigured={Boolean(paypal?.webhookConfigured)}
          lastSyncedAt={paypal?.lastSyncedAt ?? null}
          lastSyncError={paypal?.lastSyncError ?? null}
        />
      </SettingsCard>

      <SettingsCard
        title="Stripe"
        description="Your Stripe balance as a bank account in Books. Card payments come in gross, Stripe fees go to bank charges, and payouts to Revolut are transfers, not income."
        status={<SettingsPill tone={stripePill.tone}>{stripePill.text}</SettingsPill>}
      >
        <StripeConnection
          mode={stripe?.mode ?? null}
          webhookConfigured={Boolean(stripe?.webhookConfigured)}
          lastSyncedAt={stripe?.lastSyncedAt ?? null}
          lastSyncError={stripe?.lastSyncError ?? null}
        />
      </SettingsCard>
    </div>
  )
}
