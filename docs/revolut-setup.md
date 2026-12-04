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
   - Webhooks: Read and Write
4. Upload `public.pem` as the signing key.
5. Leave the IP allowlist empty. Vercel does not have fixed IP addresses.
6. Expiry: leave blank, or pick a date and put a reminder in the calendar. The key stops working the day after.
7. Copy the API key. Revolut shows it once.

Card links and payment drafts come in later stages and will need more permissions on this key (Counterparties and Payment drafts). Do not add them yet.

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
3. Press **Register webhook**. Revolut then pushes every new payment as it happens. Without it the feed still updates hourly.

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
