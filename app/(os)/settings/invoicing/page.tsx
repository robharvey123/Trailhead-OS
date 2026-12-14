import Link from 'next/link'
import PricingTierSettings from '@/components/os/PricingTierSettings'
import { PayPalCheckoutControl } from '@/components/os/PayPalSettings'
import { CardPaymentsControl } from '@/components/os/RevolutSettings'
import { StripeCheckoutControl } from '@/components/os/StripeSettings'
import SectionHeading from '@/components/os/settings/SectionHeading'
import SettingsCard, { Field, SettingsPill, SettingsRow } from '@/components/os/settings/SettingsCard'
import SettingsForm from '@/components/os/settings/SettingsForm'
import { getCompanySettings } from '@/lib/company-settings'
import { getPricingTiers } from '@/lib/db/pricing-tiers'
import { gocardlessConfigured, gocardlessEnvironment } from '@/lib/gocardless/client'
import { paypalCheckoutEnabled } from '@/lib/paypal/checkout'
import { paypalConfigured, paypalIsSandbox } from '@/lib/paypal/client'
import { cardPaymentsDefault, merchantWebhookRegistered } from '@/lib/revolut/card-links'
import { merchantConfigured } from '@/lib/revolut/merchant'
import { requireSettingsAdmin } from '@/lib/settings/guard'
import { stripeClientCheckoutEnabled, stripeMode } from '@/lib/stripe/checkout'
import type { PricingTier } from '@/lib/types'
import { saveSettings } from '../actions'

export const metadata = { title: 'Invoicing settings' }
export const dynamic = 'force-dynamic'

export default async function InvoicingSettingsPage() {
  const { supabase } = await requireSettingsAdmin()
  const company = await getCompanySettings(supabase)

  let pricingTiers: PricingTier[] = []
  try {
    pricingTiers = await getPricingTiers(supabase)
  } catch {}

  const merchant = merchantConfigured()
  const stripe = stripeMode()
  let cardDefault = true
  let merchantWebhook = false
  if (merchant || stripe) {
    try {
      ;[cardDefault, merchantWebhook] = await Promise.all([cardPaymentsDefault(), merchant ? merchantWebhookRegistered() : Promise.resolve(false)])
    } catch {}
  }
  const stripeClients = stripe === 'live' ? await stripeClientCheckoutEnabled().catch(() => false) : false

  const paypal = paypalConfigured()
  const paypalEnabled = paypal ? await paypalCheckoutEnabled().catch(() => false) : false

  const ddConfigured = gocardlessConfigured()
  const ddEnv = gocardlessEnvironment()

  return (
    <div className="space-y-5">
      <SectionHeading slug="invoicing" />

      <SettingsCard title="Payment terms" description="The default for new invoices. An account with its own terms overrides it.">
        <SettingsForm save={saveSettings.bind(null, 'invoice_terms')}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[12rem_minmax(0,1fr)]">
            <Field label="Due after">
              <span className="relative block">
                <input
                  name="default_payment_terms_days"
                  type="number"
                  min={0}
                  max={365}
                  step={1}
                  defaultValue={company.default_payment_terms_days}
                  className="os-input w-full pr-14"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-[color:var(--text-3)]">days</span>
              </span>
            </Field>
            <Field label="Terms printed on the invoice" hint="Optional. Shown in the payment section of the PDF.">
              <input name="payment_terms" defaultValue={company.payment_terms ?? ''} placeholder="e.g. Payment due within 14 days of the invoice date" className="os-input w-full" />
            </Field>
          </div>
        </SettingsForm>
      </SettingsCard>

      <SettingsCard title="How clients pay" description="What the online invoice, PDF and email offer, in this order: bank transfer, card (Stripe, with Apple Pay and Google Pay), then PayPal.">
        <CardPaymentsControl merchantConfigured={merchant} merchantWebhookRegistered={merchantWebhook} cardPaymentsDefault={cardDefault} stripeConfigured={stripe !== null} />
        <StripeCheckoutControl mode={stripe} enabled={stripeClients} revolutFallback={merchant} />
        <PayPalCheckoutControl configured={paypal} sandbox={paypalIsSandbox()} enabled={paypalEnabled} />
        <div className="mt-4 border-t border-[color:var(--border)] pt-4">
          <SettingsRow
            title="Direct Debit for retainers"
            description={
              ddConfigured
                ? `Monthly retainers collect through GoCardless${ddEnv === 'sandbox' ? ', in sandbox until you go live' : ''}.`
                : 'Set GOCARDLESS_ACCESS_TOKEN in Vercel to collect retainers by Direct Debit.'
            }
            control={
              <>
                <SettingsPill tone={!ddConfigured ? 'grey' : ddEnv === 'live' ? 'green' : 'amber'}>
                  {!ddConfigured ? 'Not set up' : ddEnv === 'live' ? 'Live' : 'Sandbox'}
                </SettingsPill>
                <Link href="/retainers" className="btn btn-ghost btn-sm">
                  Retainers
                </Link>
              </>
            }
          />
        </div>
      </SettingsCard>

      <SettingsCard title="Pricing tiers" description="Default rates used when you price up an enquiry. Changes apply to new work only.">
        <PricingTierSettings pricingTiers={pricingTiers} />
      </SettingsCard>
    </div>
  )
}
