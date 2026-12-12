# Personal finances (/personal)

Rob's own money in the OS: bank accounts, cards, crypto and anything valued by hand. Owner only.

## The wall

- Every `personal_*` table has RLS `is_owner()`: true only for the profile with role `owner`. Admin, Sales Lead and Team seats get nothing, even through the API.
- `/personal` and `/api/personal/*` are not in the seat allow list, so a seat is redirected (pages) or gets 403 (API). The pages and every server action also check the owner role in code.
- The sidebar link only renders for the owner.
- Nothing reads these tables outside `/personal`: not Books, reports, the dashboard, the Cowork API or the MCP connector. Nothing writes to the ledger.
- The one bridge is read-only: the sync reads Trailhead's `bank_transactions` (Revolut Business) to flag possible director's loan movements.

## Sources and cost

| Source | How | Cost |
|---|---|---|
| UK banks, Revolut personal | CSV statement upload (Personal > Accounts > Upload a statement) | Free |
| EU banks | Enable Banking, restricted production mode (your own linked accounts only) | Free |
| Coinbase | CDP Secret API key, ECDSA, View permission | Free |
| Kraken | API key with Query Funds only | Free |
| Binance | API key with Enable Reading only | Free |
| BTC / ETH / SOL wallets | Public address via mempool.space, publicnode, Solana public RPC | Free |
| Prices | Coinbase public exchange-rates feed (GBP) | Free |

There is no free live Open Banking feed for UK personal accounts. Enable Banking's self-serve restricted mode lists EU countries only (checked 2026-12-12). GoCardless Bank Account Data closed to new sign-ups, TrueLayer and Yapily are sales-led, Plaid's free UK plan stops at 200 API calls, and Revolut has no personal API. The cheapest paid feed found is BankSync (Salt Edge underneath, about £6 a month for 5 banks, 180-day consent), not built yet.

So UK banks come in by statement upload. The importer is the one Books uses for Tide (`lib/bank-import/statement.ts`): it finds the date, amount (or paid in and paid out) and description columns by name. Revolut lines that are not COMPLETED (pending, reverted, declined) are dropped. Each line is keyed on date, amount and its position among identical lines that day, so overlapping uploads only add new lines. The balance comes from the newest line's balance column; Barclays and others without one get a Set balance button.

No source has any payment or withdrawal scope. Bank consent is read-only (AIS).

## Setup

1. Run `supabase/migrations/20261212120000_personal_finance.sql` in the Supabase SQL editor.
2. Enable Banking (EU banks only, optional):
   - Sign up at enablebanking.com, open the Control Panel, API applications, Register a new application.
   - Environment: Production. Redirect URL: `https://app.trailheadholdings.uk/api/personal/banks/callback`. Generate the key in the browser and save the `.pem` file.
   - Press "Activate by linking accounts" and link at least one of your own accounts. This puts the app in restricted mode (free, your accounts only).
   - In Vercel add `ENABLE_BANKING_APP_ID` (the application id) and `ENABLE_BANKING_PRIVATE_KEY` (the whole `.pem`; `\n` escapes are fine). Redeploy.
   - Linking in the Enable Banking panel does not authorise the OS. Connect each bank once more from Personal > Accounts.
3. `APP_ENCRYPTION_KEY` is already set (Google tokens use it). Exchange keys are encrypted with it.
4. Exchanges and wallets need no env vars: add them in Personal > Accounts.

## How it works

- Cron `personal-sync` runs at 10 past every eighth hour. Banks allow about four unattended reads a day, which leaves one for Sync now.
- Bank consent lasts the bank's maximum (usually 90 or 180 days). The overview and the account card warn 14 days out; Renew goes back through the bank and keeps the history (accounts are keyed on the bank's identification hash, not the session uid).
- Transactions are categorised by payee rules on arrival. Changing a category sets `category_set_by = 'rob'` and the sync never overwrites it.
- Equal and opposite moves between your own accounts within three days are marked as transfers and left out of cash flow and spending.
- Director's loan check: a personal line is flagged when it names Trailhead, or when Trailhead's Revolut Business shows the mirror movement (same amount, opposite direction, within three days). You answer Director's loan or Not a loan. That records the answer on the personal line only; post confirmed loans in Books > Directors yourself. Salary and dividends paid from Trailhead will be flagged too: answer Not a loan.
- Net worth is snapshotted once a day for the trend chart.

## Files

- `lib/personal/core.ts` pure rules (tested in `core.test.ts`)
- `lib/personal/enable-banking.ts`, `lib/personal/crypto.ts` providers
- `lib/personal/sync.ts` the sync
- `app/(os)/personal/*` pages and server actions
- `app/api/personal/banks/callback` bank redirect
- `app/api/cron/personal-sync` cron
