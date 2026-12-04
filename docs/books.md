# Books

Admin only. Sidebar, Reports, Books.

## What is there

- `/books`: profit and loss by workstream and expense category for a period, month by month, plus the VAT registration threshold tracker.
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
