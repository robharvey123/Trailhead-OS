# Retainers and Direct Debit

Monthly packages (SEO, hosting, maintenance or anything else) billed every month. Trailhead OS raises each invoice itself. GoCardless only collects it by Direct Debit. Bank transfer is the fallback.

## Setup

1. Run `supabase/migrations/20261206100000_retainers_gocardless.sql` in the Supabase SQL editor. It is safe to run twice.
2. Create a GoCardless sandbox account at https://manage-sandbox.gocardless.com/signup.
3. Developers > Create > Access token, read-write. Copy it.
4. Developers > Create > Webhook endpoint:
   - URL: `https://app.trailheadholdings.uk/api/webhooks/gocardless`
   - Copy the secret it shows.
5. In Vercel, add these and redeploy:
   - `GOCARDLESS_ACCESS_TOKEN`: the sandbox token
   - `GOCARDLESS_WEBHOOK_SECRET`: the webhook secret
   - `GOCARDLESS_ENVIRONMENT`: leave unset (sandbox). Set to `live` with a live token only when Rob says go live.
6. Set prices on the three starter packages at /retainers (they are seeded at £0).

## The flow

1. Add a monthly package to a quote ("+ Add monthly package", or tick Monthly on any line). One-off and monthly lines total separately everywhere.
2. When the client accepts, a retainer is created from the monthly lines. Billing day = the day of acceptance, capped at the 28th.
3. The client gets a "Set up Direct Debit" button on the confirmation screen and email. It goes to `/direct-debit/<token>`, then to GoCardless's hosted page.
4. Daily cron `/api/cron/retainers` at 06:15 UTC:
   - raises each due invoice (Direct Debit: 7 days before the billing date, so the client gets notice; bank transfer: on the day),
   - emails it if auto send is on, otherwise leaves a draft and notifies Rob,
   - asks GoCardless to collect any unpaid Direct Debit invoice once the mandate is usable,
   - retries a failed payment once, 5 working days later,
   - matches GoCardless payouts to the Revolut feed.
5. Webhooks keep mandate and payment status in step. A confirmed payment records an invoice payment (method Direct Debit). A failure after the retry, or a chargeback, turns invoice reminders on and notifies Rob.

Every step is idempotent: one invoice per retainer per month (unique index), idempotency keys on GoCardless writes, and each webhook event stored once.

## Engagements and projects

A retainer links to the engagement it bills for (the commercials) and, optionally, the project delivering the work:

- Pick them on the retainer form, or on the quote (Engagement and Project). An accepted quote hands both to the retainer it creates.
- Leave the engagement blank and a project under one fills it in.
- Retainer invoices carry the engagement, so they show on its page and in its billing totals. Changing a retainer's engagement moves the invoices it already raised.
- The engagement page has a Retainers card (retainers plus proposals with monthly lines that have not been accepted yet). The project page lists the same under its engagement.
- SQL: `supabase/migrations/20261212210000_retainer_links.sql`.

To prepare a retainer now and send it later, make a draft quote with monthly lines. Publish it when ready. A retainer made by hand starts billing straight away.

## Books

| Event | Debit | Credit |
| --- | --- | --- |
| Direct Debit payment confirmed | 1260 GoCardless clearing | 1100 Debtors |
| GoCardless fees on a payout | 6800 Bank charges | 1260 GoCardless clearing |
| Payout lands in Revolut (bank line explained to 1260) | Bank | 1260 GoCardless clearing |

1260 should sit at nil once each payout has landed and matched. A balance there means a payout has not been matched yet.

## Fees (GoCardless Standard, checked 2026-12-05)

1% + 20p per payment, capped at £4, plus 0.3% on amounts over £2,000. VAT is charged on fees.
