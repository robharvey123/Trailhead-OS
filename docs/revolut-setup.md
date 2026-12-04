# Revolut Business setup

Trailhead OS reads Revolut through the Business API. This first stage is read only: balances, transactions and a webhook. Nothing here can move money.

Do the steps once in the Revolut sandbox to check the flow, then repeat them on the live account.

## 1. Run the migrations

In the Supabase SQL editor, in this order:

1. `supabase/migrations/20261204100000_revolut_bank_feed.sql` (bank feed tables)
2. `supabase/migrations/20261204100100_revolut_sole_bank.sql` (Revolut becomes the only bank on invoices, old account details removed)

Both are safe to run twice.

## 2. Create a signing key pair

On your Mac, in Terminal:

```bash
mkdir -p ~/revolut-keys && cd ~/revolut-keys
openssl genpkey -algorithm ed25519 -out private.pem
openssl pkey -in private.pem -pubout -out public.pem
```

`private.pem` stays secret. Only `public.pem` goes to Revolut.

## 3. Create the API key in Revolut

1. Open Revolut Business on the web. Sandbox: https://sandbox-business.revolut.com. Live: https://business.revolut.com.
2. Go to the API Console (Settings, then APIs) and create a new API key.
3. Product: Business API. Permissions:
   - Accounts: Read
   - Transactions: Read
   - Webhooks: Read and Write, if it is offered. Carry on without it if not.
4. Upload `public.pem` as the signing key.
5. Leave the IP allowlist empty. Vercel does not have fixed IP addresses.
6. Expiry: leave blank, or pick a date and put a reminder in the calendar. The key stops working the day after.
7. Copy the API key. Revolut shows it once.

Payment drafts come in a later stage and will need more permissions on this key (Counterparties and Payment drafts). Do not add them yet.

## 4. Add the environment variables in Vercel

Project settings, Environment Variables:

| Name | Value |
| --- | --- |
| `REVOLUT_API_KEY` | The API key from step 3 |
| `REVOLUT_SIGNING_PRIVATE_KEY` | The whole contents of `private.pem`, including the BEGIN and END lines |
| `REVOLUT_BASE_URL` | Sandbox only: `https://sandbox-b2b.revolut.com`. Leave unset for live. |

`APP_ENCRYPTION_KEY` must also be set (it already protects the Google and FreeAgent tokens). The webhook signing secret is stored encrypted with it.

Redeploy after saving.

## 5. Connect

1. In Trailhead OS open Settings. The Revolut Business card should read "Not synced yet".
2. Press **Sync now**. The first sync pulls 90 days of transactions and the current balances.
3. Optional: press **Register webhook**. You do not create anything in Revolut first; the button creates the webhook for you, and Revolut then pushes every new payment as it happens. If Revolut refuses (the API key screen may not offer a Webhooks permission), skip it. The feed still updates every hour and whenever you press Sync now.

## 6. Card payments (pay-by-card links)

This uses the Revolut Merchant API, which is separate from the Business API above and needs a Merchant account inside Revolut Business (Merchant, then get started, if you have not applied yet).

1. Run `supabase/migrations/20261204140000_card_payment_links.sql` in the Supabase SQL editor.
2. In Revolut Business go to Merchant, API (or the API Console, product Merchant API) and copy the **secret** key. Sandbox keys come from https://sandbox-business.revolut.com.
3. Add in Vercel and redeploy:

| Name | Value |
| --- | --- |
| `REVOLUT_MERCHANT_SECRET_KEY` | The Merchant secret key |
| `REVOLUT_MERCHANT_BASE_URL` | Sandbox only: `https://sandbox-merchant.revolut.com`. Leave unset for live. |
| `REVOLUT_MERCHANT_SIGNING_PRIVATE_KEY` | Only if the Merchant key was created with a signing key: the private key PEM |

4. In Settings, on the Revolut Business card, press **Register card webhook**.

Then on any invoice or quote use the **Pay by card** panel:

- **Invoice.** The link is for the outstanding balance and goes into the invoice email automatically. When the client pays, the payment lands in the invoice ledger as a card payment and the invoice moves to paid.
- **Quote.** Enter the full total or a deposit, create the link and send it. The panel shows when it has been paid. The payment is not on an invoice yet, so when you raise the invoice record the deposit against it.
- Without the webhook, press **Check status** on a link to pull the result.

In the sandbox, pay with a Revolut test card to see the whole loop before going live.

### Turning card payment on and off

Card money settles through the Revolut merchant account, which can hold it before releasing it. Bank transfers land straight in the account.

- **Settings, Revolut Business card, "Offer card payment on invoices".** On: clients see Pay by card on the online invoice as well as bank transfer. Off: bank transfer only.
- **Per invoice.** The Pay by card panel on an invoice has "On the online invoice": follow Settings, offer card on this invoice, or bank transfer only on this invoice.
- A card link created by hand from the panel always works, whatever the switch says.

Needs `supabase/migrations/20261204200000_card_payment_switch.sql`. Until it is run, card stays offered as before.

## 7. Supplier payments (payment drafts)

Queue a payment in Trailhead OS and it appears in the Revolut app as a draft. Nothing is sent until you approve it there.

1. Run `supabase/migrations/20261204160000_supplier_payments.sql` in the Supabase SQL editor.
2. In the Revolut API Console, open the Trailhead OS API key and add these permissions: **Counterparties** (read and write) and **Payment drafts** (read and write). If the key cannot be edited, create a new key with the same public signing key plus those permissions, then replace `REVOLUT_API_KEY` in Vercel and redeploy.
3. Go to **Expenses > Payments**. Pick a payee already saved in Revolut, or add a new one. New payee bank details go straight to Revolut and are not stored in Trailhead OS.
4. Enter the amount and reference and press **Create draft in Revolut**.
5. Open the Revolut app, go to **Transfers > Drafts**, check the payment and approve it.

The status here moves from "Approve in Revolut" to "Paid" on the next sync, or straight away with **Check status**. **Cancel** deletes a draft that has not been approved yet. Once paid, the payment shows in the bank feed like any other money out, ready to add as an expense.

If a step returns "The following scopes are required", the API key is missing that permission (step 2).

## 8. Receipts from the Revolut app

Photograph a receipt against a card payment in the Revolut app and it arrives in the bank feed already attached, with the category and VAT rate chosen there. When you press **Add as expense**, the receipt goes onto the expense.

1. Run `supabase/migrations/20261204190000_revolut_expense_receipts.sql` in the Supabase SQL editor.
2. In the Revolut API Console, open the Trailhead OS API key, tick the **Expenses** product and set it to **Read**.
3. Press **Sync now**. Receipts download up to 20 per sync, so a long history fills in over a few syncs.

If the Revolut card in Settings says receipts are off, it names the reason: the permission in step 2, or the Expenses feature not being enabled on the Revolut plan. The rest of the sync is unaffected.

## What happens after that

- **Invoices.** Money in is checked against open invoices in the same currency. If the payment reference contains the invoice number (TH-0027, th0027, TH 27 all work) and the amount is no more than the balance, the payment is recorded and the invoice moves to paid or part paid. If only the amount matches, it is suggested in the bank feed for one click. Anything else waits in the feed.
- **Expenses.** Card payments and outgoing transfers appear in Expenses, Bank feed, with a suggested category. Add as expense (then attach the receipt on the expense) or dismiss. Nothing reaches the expenses list or the P&L until you add it.
- **Dashboard.** Revolut balances per currency with money in and out over the last 30 days.
- Currency exchanges and transfers between your own Revolut accounts are stored but hidden from review and from the in and out totals.

## If something fails

- **"Revolut signing key missing"**: `REVOLUT_SIGNING_PRIVATE_KEY` is not set on a live (non sandbox) deployment.
- **401 or 403 on sync**: the API key is wrong, expired, lacks a permission, or the public key uploaded does not pair with the private key in Vercel.
- **"IP rejected"**: the key has an IP allowlist. Remove it.
- **Register webhook fails with a 404**: tell Claude. The webhook path is the one piece that could not be checked against a live account before release.
- The last sync error is shown on the Settings card.
