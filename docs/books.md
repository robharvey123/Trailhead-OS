# Books

Admin only. Sidebar, Reports, Books.

## What is there

- `/books`: profit and loss by workstream and expense category for a period, month by month, plus the VAT registration threshold tracker.
- `/books/balance-sheet`: balance sheet at any date, profit and loss by nominal account for the financial year, ledger checks and bank balances against the ledger.
- `/books/trial-balance`: every account's balance at a date, and Export ledger (trial balance, balance sheet, nominal ledger, chart of accounts as Excel).
- `/books/accounts`: the chart of accounts, the financial year end and the books start date. `/books/accounts/<code>` lists every posting to one account.
- `/books/journals`: opening balances (paste a FreeAgent trial balance) and manual journals.
- `/books/vat`: the nine VAT return boxes for a calendar quarter, with the invoices and expenses behind them.
- `/expenses/bank/reconcile`: how much of each month's bank feed is explained.
- Export for accountant: an Excel workbook for the period on screen (Summary, Sales, Purchases, VAT, Bank, Assumptions).

## How the figures are worked out

- Accrual basis. A sale counts on the invoice date, an expense on its date.
- Sales are invoices that are sent, part paid, paid or overdue. Drafts and cancelled invoices are left out.
- Everything is in pounds. A foreign invoice uses the exchange rate saved on it. An expense in another currency is left out and flagged.
- While `vat_registered` is off in Settings, costs include VAT and the VAT return is indicative only.

## VAT treatment

Run `supabase/migrations/20261204210000_books_vat_codes.sql` once. It adds `invoices.vat_code`, `expenses.vat_code` and `expenses.vat_amount`. The pages work before it is run, with every expense counted as having no VAT.

- Invoice: "VAT treatment (for the books)" on the invoice form. Left on Automatic, it is worked out from the VAT rate and the customer's country: a customer outside the UK is treated as outside the scope of UK VAT, a UK customer at 0% as zero rated.
- Expense: "VAT treatment" and "VAT in the amount" on the expense form. The amount stays the gross paid.
- An expense made from a bank line picks up the VAT rate entered in the Revolut app.

## VAT threshold

Taxable sales over any rolling 12 months against £90,000 (checked on gov.uk on 4 December 2026, held in `lib/books/books.ts`). Zero rated sales count. Exempt sales and sales outside the scope of UK VAT do not. The tracker turns amber at 75% and again at 90%.

## The ledger

Run `supabase/migrations/20261205100000_books_ledger.sql` once. Until it is run the ledger pages say so and the bank feed hides the explain controls.

Postings are worked out from the records every time the books are read, so they cannot drift. Only journals are stored.

| Record | Debit | Credit |
|---|---|---|
| Invoice (sent, part paid, paid, overdue) | 1100 Trade debtors, gross | 4000 Sales net, 2200 VAT |
| Invoice payment matched to a bank line | The bank account | 1100 Trade debtors |
| Invoice payment with no bank line | 1250 Payments not in the bank feed | 1100 Trade debtors |
| Expense from a bank line | Its category's account, or the account set on it | The bank account |
| Expense with no bank line | Its account | 2500 Director's loan (paid personally) |
| Bank line explained to an account | Bank or that account, by direction | |
| Bank line not yet explained | | 9999 Suspense |
| Exchange or own-account transfer leg | 1290 Transfers between own accounts | |
| Bank fee | 6800 Bank charges | The bank account |

- Category accounts: travel 6000, meals 6010, software 6100, subscriptions 6110, equipment 6200, other 6900.
- Each bank account gets its own code from 1200, added automatically when a bank account is created.
- Foreign lines are valued at the pound amount of the exchange, then the invoice rate, then the nearest exchange in that currency (flagged). When a currency account returns to nil, whatever is left in pounds goes to 6950 Currency gains and losses.
- An expense that differs from its bank line by up to £1 takes the bank's figure. A bigger difference goes to suspense and is flagged.
- Income and cost accounts reset each financial year; earlier years roll into 3100 Retained earnings. Year end is in Settings on `/books/accounts`, default 31 December.
- Books start: records dated before it are left out, and the opening balances journal carries them.

## Explaining bank lines

On `/expenses/bank`, any line to review can be explained to an account (for example 2500 Director's loan for money to and from a director, 3000 Share capital, 2220 Corporation tax, 1290 for a move between own accounts). The grouped view does it in bulk, and a saved rule can explain future lines the same way. Undo moves a line back to review.

## Directors and shareholders

Run `supabase/migrations/20261205110000_books_directors.sql` after the ledger migration. Page: `/books/directors`.

- Add each director and shareholder with the shares on the register. Each can have their own loan account (2501 upwards). 2500 stays as the shared loan account for lines not yet split.
- Explain money to and from a director in the bank feed to their loan account.
- Declare dividend: split by shares held, posted as Dr 3200 Dividends, Cr each holder's loan account (2400 Dividends payable if they have none). Refused above the reserves the books show (retained profit plus this year's profit, less estimated corporation tax) unless overridden. The board minute and a voucher per holder are PDFs on the page. The dividend is then paid out of the bank and explained to the loan account.
- Record salary: Dr 7000 gross (and 7010 employer's NI), Cr the loan account with net pay and 2210 with tax and NI. Use the payroll figures.
- Loan account warnings: overdrawn at the year end shows the s455 charge (35.75% on loans from 6 April 2026, 33.75% before) and the date it falls due, nine months and a day after the year end; overdrawn above £10,000 in the year flags a benefit in kind.
- Corporation tax estimate: 19% to £50,000, 25% from £250,000, marginal relief between.

## Bills and creditors

`/books/bills` holds supplier bills: what the company owes before it pays.
Run `supabase/migrations/20261205120000_books_bills.sql` first.

- A bill posts on its date: Dr the cost account (net, plus VAT when not VAT
  registered), Dr 2200 VAT (when registered), Cr 2100 Trade creditors.
- Pay it from the bank feed with **Pay bill** on a money-out line. The line is
  explained to 2100 and carries `bill_id`, so it posts Dr 2100, Cr bank. Undo
  on the line takes the payment off the bill.
- **Paid personally**: a director paid from their own money. Dr 2100, Cr their
  loan account (2500 or their own 25xx) on the day they paid.
- A foreign currency bill is booked at the rate entered. Once it is paid in
  full from the bank, the difference in pounds goes to 6950.
- Void keeps the bill on file and takes it out of the books. A bill with a
  payment against it cannot be voided or deleted until the payment is undone.
- Status (due, overdue, part paid, paid) is worked out from the payments, never stored.

## Aged debtors, creditors and cash forecast

`/books/aged` shows unpaid invoices and bills by how far past due they are
(not yet due, 1 to 30, 31 to 60, 61 to 90, over 90 days), by customer or supplier.

The 13 week cash forecast starts from today's bank balances (as the bank
reports them for pound accounts, the ledger's pound value for currency
accounts), adds unpaid invoices on their due dates, takes off unpaid bills on
theirs, and takes off average weekly running costs from the last 12 weeks
(expenses and bank lines coded to cost accounts). Anything overdue lands in
week one. Salary, dividends and tax are not forecast.

## Year end

`/books/year-end` runs the close for a financial year. Run
`supabase/migrations/20261205130000_books_year_end.sql` first.

- **Fixed asset register.** Add anything capitalised (laptop, car). Code the
  purchase itself (bank line, bill or expense) to the same asset account; the
  checklist flags any difference between register and ledger. Depreciation
  posts at each month end from the month of purchase: Dr 7100, Cr the
  depreciation account. Straight line over a life in months, or reducing
  balance at an annual rate. Disposal clears cost and depreciation; what is
  left goes to 7100. Explain any sale proceeds in the bank feed to 7100.
- **Accruals and prepayments.** Accrual (Dr cost, Cr 2300), prepayment
  (Dr 1150, Cr cost), deferred income (Dr income, Cr 2310), accrued income
  (Dr 1170, Cr income). Each posts on its date and reverses the next day
  unless told not to.
- **Corporation tax estimate.** Profit before tax, plus depreciation and
  client entertaining (6910), less the Annual Investment Allowance on
  equipment bought in the year and an 18% writing down allowance on cars.
  19% up to £50,000, 25% from £250,000, marginal relief between, limits cut
  down for a short period. "Book corporation tax" posts the difference from
  what is already charged as a journal (kind `tax`): Dr 8000, Cr 2220, dated
  the year end. Losses brought forward and balancing charges are for the accountant.
- **Lock date.** Database triggers stop anything dated on or before it being
  added, changed or removed in journals, bills (their figures; a bill can
  still be paid later), the asset register (a disposal after the lock is
  fine) and adjustments. Bank lines and expenses are not locked, so code
  them before locking.
- **Year end pack.** One workbook: trial balance, balance sheet, profit and
  loss, nominal ledger, chart of accounts, fixed assets, accruals and
  prepayments, the corporation tax computation, aged debtors and creditors, notes.

## Charts

`/books/charts`: the last twelve months from the ledger (income, costs and
profit by month; month end cash; director loan balances), spend by account
this financial year, ageing of what is owed each way, and the 13 week cash
forecast. Every chart has a tooltip and a table view.

## Claude (MCP)

The Trailhead OS MCP server (`lib/mcp/books-tools.ts`) gives Claude the books.
Nothing moves money; every write lands in the Cowork activity log and can be
undone in the app.

Reads: `books_overview` (start here), `books_profit_and_loss`,
`books_monthly`, `books_balance_sheet`, `books_trial_balance`,
`books_accounts`, `books_account_statement`, `books_bank_lines` (status new =
in suspense), `books_bills`, `books_aged`, `books_cash_forecast`,
`books_directors`, `books_year_end`.

Writes: `books_explain_bank_line`, `books_reopen_bank_line`,
`books_create_bill`, `books_pay_bill` (records a bank line against a bill),
`books_create_journal`, `books_add_adjustment`. The lock date applies to
journals, bills and adjustments.
