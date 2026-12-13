# PayPal setup

Two things use the PayPal Business account:

1. **Pay with PayPal or card on invoices.** A button under bank transfer on the online invoice (`/pay/<token>`). The client pays from a PayPal account, or by card as a guest on PayPal's page. The payment is recorded on the invoice and the invoice moves to paid.
2. **PayPal as a bank account in Books.** Every PayPal transaction comes into the bank feed (Expenses, Bank feed) as a bank called PayPal, one account per currency, each with its own 12xx ledger code.

Everything starts in the PayPal sandbox. Nothing reaches the live account until `PAYPAL_ENV` is set to `live`.

## 1. Run the migration

In the Supabase SQL editor run `supabase/migrations/20261213100000_paypal.sql` (copy in project files, `paypal/`). Safe to run twice.

## 2. Create the REST app

1. Sign in at https://developer.paypal.com with the PayPal Business login.
2. Apps & Credentials. Make sure the toggle at the top says **Sandbox**.
3. Create App. Name: Trailhead OS. Type: Merchant.
4. Copy the **Client ID** and **Secret**.
5. On the app, under Features, tick **Transaction search** and save. Without it the feed sync fails with a 403.
6. Under Webhooks, Add Webhook:
   - URL: `https://app.trailheadholdings.uk/api/webhooks/paypal`
   - Events: `Checkout order approved`, `Payment capture completed`, `Payment capture pending`, `Payment capture denied`
   - Save, then copy the **Webhook ID** shown against it.

## 3. Add the environment variables in Vercel

| Name | Value |
| --- | --- |
| `PAYPAL_CLIENT_ID` | Client ID from step 2 |
| `PAYPAL_CLIENT_SECRET` | Secret from step 2 |
| `PAYPAL_WEBHOOK_ID` | Webhook ID from step 2 |
| `PAYPAL_ENV` | `sandbox` for now. Set to `live` only when going live. |

Redeploy after saving.

## 4. Test in the sandbox

1. Settings, Banking: the PayPal card should say "Not synced yet". Press **Sync now**.
2. Settings, Invoicing, How clients pay: turn **PayPal (sandbox)** on. In sandbox the button only shows to you while signed in, so no client can land on a test checkout.
3. Open the client link of one of your own sent invoices. Press **Pay with PayPal or card** and pay with a sandbox personal account (developer.paypal.com, Testing Tools, Sandbox Accounts) or a test card.
4. You come back to the invoice, which says paid. The invoice shows a PayPal payment and "Paid through PayPal" in its activity.
5. A few hours later (PayPal's reporting lags up to three hours) the hourly sync brings the payment into the bank feed, already matched to the invoice, with PayPal's fee on the line.

## 5. Go live

1. On developer.paypal.com switch the toggle to **Live** and repeat step 2 (new app, Transaction search ticked, live webhook).
2. Replace the three values in Vercel with the live ones and set `PAYPAL_ENV` to `live`. Redeploy.
3. Press Sync now on Settings, Banking. The first sync pulls 90 days.
4. The switch on Settings, Invoicing now offers PayPal to clients, and the invoice email and PDF mention it.

## How it lands in Books

| PayPal transaction | Books |
| --- | --- |
| Invoice paid through checkout | Dr PayPal account, Cr Trade debtors (gross). Until the feed line arrives it sits in 1250 Payments not in the bank feed. |
| PayPal fee on a payment | Dr 6800 Bank charges, Cr PayPal account |
| Standalone PayPal fee | Explained to 6800 automatically |
| Other money received | Matched to an open invoice by number or amount, like Revolut |
| Money paid out from PayPal | In the feed to review, with a suggested cost account |
| Withdrawal to Revolut | Internal on the PayPal side. The matching Revolut line (same amount, mentions PayPal, within a week) is explained to 1290 Transfers, so the pair nets to nil. |
| Money added from the bank, currency conversion | Internal, through 1290 |

If a Revolut line from PayPal is not paired (the reference does not mention PayPal), explain it to 1290 in the feed, or save a bank rule for it.

## If something fails

- **Sync says 403 or NOT_AUTHORIZED**: Transaction search is not ticked on the app (step 2.5). It can take a few minutes to apply.
- **"PayPal sign in failed"**: client ID or secret wrong, or `PAYPAL_ENV` does not match the app (sandbox keys with live, or the other way).
- **Payment taken but invoice not paid**: the webhook ID is missing or wrong. The hourly sync settles any checkout from the last four days, so it catches up.
- The last sync error shows on the PayPal card in Settings, Banking.
