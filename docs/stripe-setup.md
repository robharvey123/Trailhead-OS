# Stripe card payments on invoices

Stripe takes card payments on the client invoice page (`/pay/<token>`), with Apple Pay and Google Pay. Bank transfer stays first, card second, PayPal third, on the page, the email and the PDF. Revolut card checkout stays in the code as the fallback.

## How it behaves

| Keys in Vercel | "Stripe for clients" switch | You, signed in | Clients |
| --- | --- | --- | --- |
| Test (`sk_test_`) | n/a | Stripe test checkout | Revolut card if set up, else no card |
| Live (`sk_live_`) | Off | Stripe live checkout (for a £1 test) | Revolut card if set up, else no card |
| Live (`sk_live_`) | On | Stripe | Stripe |

- Each payment is one `invoice_payments` row (method `stripe`, unique PaymentIntent), recorded by whichever of the return page, the webhook or the hourly sync sees it first.
- Books: the Stripe balance is a bank account (`stripe:GBP`). A card payment comes in gross, the Stripe fee goes to 6800 Bank charges, payouts are internal (1290), and the matching Revolut line ("STRIPE ...", same amount, within a week) is explained to 1290 automatically. Test-mode activity never goes into Books.
- The first live sync reads 90 days of Stripe history. Anything that is not an invoice paid through Trailhead OS shows in the bank feed to explain.

## 1. Run the SQL

Paste `supabase/migrations/20261214200000_stripe_checkout.sql` into the Supabase SQL editor and run it. Safe to run twice.

## 2. Keys (test first)

1. Stripe Dashboard, switch **Test mode** on (top right).
2. Developers, API keys: copy the **Secret key** (`sk_test_...`).
3. Vercel, trailhead-os, Settings, Environment Variables: set `STRIPE_SECRET_KEY` to it (Production). Leave `STRIPE_PUBLISHABLE_KEY` as is, it is not used.

## 3. Webhook

1. Stripe Dashboard (same mode as the key), Developers, Webhooks, **Add endpoint**.
2. URL: `https://app.trailheadholdings.uk/api/webhooks/stripe`
3. Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`. If an endpoint to this URL already exists, add these events to it instead.
4. Copy the **Signing secret** (`whsec_...`) into Vercel as `STRIPE_WEBHOOK_SECRET`.
5. Redeploy.

Test and live mode have separate keys and separate webhooks, so step 2 and 3 are repeated at go-live.

## 4. Wallets and payment methods

Settings, Payments, Payment methods: make sure **Cards**, **Apple Pay** and **Google Pay** are on. Stripe Checkout shows Apple Pay in Safari and Google Pay in Chrome automatically; no domain set-up is needed for hosted Checkout.

Settings, Business, Public details: set the statement descriptor (for example `TRAILHEAD`) and support email, as clients see them.

## 5. Payouts to Revolut Business

1. Settings, Business, **Bank accounts and currencies** (or Balances, Payouts settings).
2. **Add bank account**: Revolut Business GBP sort code and account number. Stripe may ask you to confirm by SMS or email.
3. Set it as the **default for GBP**, then remove Tide (or leave it but not default).
4. Payout schedule: daily automatic is fine. Payouts land in Revolut as "STRIPE" and are paired with the Stripe feed in Books.

Older payouts that went to Tide pair the same way if the Tide statement is imported.

## 6. Test

1. Settings, Invoicing, How clients pay: Stripe shows **Test mode**, Card payment is on.
2. Open one of your own sent invoices' client links while signed in. "Pay by card" goes to Stripe test checkout. Use `4242 4242 4242 4242`, any future date, any CVC.
3. Back on the invoice page it says paid; the invoice shows a "Card (Stripe)" payment.

## 7. Go live (only when Rob says so)

1. Repeat steps 2 and 3 with Test mode off: live `sk_live_...` key and a live webhook signing secret. Redeploy.
2. Settings, Invoicing: Stripe now says **Live keys are in**. Pay a £1 invoice of your own while signed in, then refund it in Stripe.
3. Turn on **Stripe for clients**. Clients now see Stripe for card.
4. Settings, Banking, Stripe: **Sync now** to pull the balance into Books.
