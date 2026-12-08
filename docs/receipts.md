# Receipts

`/expenses/receipts` (owner/admin only). A receipt arrives three ways:

1. **Take a photo** on a phone. The browser redraws it as a JPEG of at most 2000px (this also converts iPhone HEIC).
2. **Upload files**: PDFs or photos, up to 10 at a time.
3. **Email**: send or forward to the owner's plus address (`rob+receipts@<domain>`, derived from the owner's Google login, override with `RECEIPTS_EMAIL_ADDRESS`), or label any Gmail message `Receipts`. `/api/cron/receipts` reads them every 10 minutes from the owner's Gmail. PDF and photo attachments each become a receipt; an email with none (Uber, Trainline) is read from its body.

Claude (`ANTHROPIC_MODELS.SONNET`) reads supplier, date, total, currency, VAT and picks a Books expense account (`lib/receipts/extract.ts`).

## Matching (`lib/receipts/match.ts`)

Money-out bank lines from 3 days before to 10 days after the receipt date, not dismissed, not already claimed by another receipt.

| Signal | Points |
|---|---|
| Same amount (or same bill amount for foreign currency) | 55 |
| Line up to 20% above the receipt (a tip) | 30, never auto |
| Same day / 1 day / 2-3 / 4-7 / 8-10 days | 30 / 25 / 15 / 6 / 2 |
| Merchant name overlap | up to 20 |
| Line already has a receipt | -15, never auto |

80+ with a 15 point lead attaches automatically. 50+ is shown as a suggestion. Receipts still waiting are matched again every cron run, because card lines often post a day or two later.

## Attaching

The file goes onto `bank_transactions.receipt_path` only if the line has none (a Revolut receipt is never replaced). The VAT rate and the suggested account fill gaps the same way, so "Add as expense" on the bank feed picks them up. If the line is already an expense, the expense gets the file and VAT code where it has none. Unmatching clears only what the receipt put there and stops that line being offered again for it.

"Paid personally" creates an expense with the receipt and no bank line: Books credits the director's loan account (2500).
