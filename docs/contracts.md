# Contracts

Signed service agreements for hosting, SEO and consulting work, built into Trailhead OS. No paid e-signature service.

## Setup (once)

1. Run `supabase/migrations/20261213140000_contracts.sql` in the Supabase SQL editor. It creates the tables, the private `contracts` storage bucket, seeds the three templates and attaches templates to QT-0008 (SEO) and QT-0009 (hosting).
2. Settings > Contracts: draw your signature. Nothing can be issued or signed until it is saved.
3. Have a solicitor review the three templates, then record the review date on the same page. Until then the page shows a warning.

## How it works

- **Quotes.** Pick a template on the quote page (Agreement panel) and set the terms. When the client accepts on /proposal, they review the full agreement, type their details, draw a signature and accept in one step, before the Direct Debit setup. The agreement text is rendered live and frozen at signing.
- **Standalone.** /contracts/new for anything without a quote (or from a retainer page). Draft, then Issue: the text is frozen, your signature applied, and the client signs at /contract/<token>.
- **Evidence.** SHA-256 hash of the exact text the client saw (checked again at signing, a mismatch is refused), typed name, drawn signature, IP, device, UTC timestamps and an audit trail, all printed on a signing certificate page in the PDF.
- **After signing.** Signed PDF stored in the `contracts` bucket, emailed to you and the client, and filed to Google Drive under the engagement (or account) folder when one exists.

## Editing templates

Settings > Contracts > a template. Clauses are plain text: a blank line starts a new numbered paragraph, lines starting with `- ` become bullets, `{{placeholders}}` are listed on the page. Existing signed agreements never change. `npm run contracts:sql` regenerates the seed SQL from `lib/contracts/templates.ts`.
