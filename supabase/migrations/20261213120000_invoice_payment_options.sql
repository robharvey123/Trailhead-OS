-- ============================================================================
-- Per-invoice choice of how the client can pay, set on the invoice form.
--
-- invoices.card_payment_override    already exists (card payment switch).
-- invoices.paypal_payment_override  true / false, or null to follow Settings.
-- invoices.bank_transfer_offered    false hides the bank details, as long as
--                                   card or PayPal is offered instead.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.invoices add column if not exists paypal_payment_override boolean;
alter table public.invoices add column if not exists bank_transfer_offered boolean not null default true;
alter table public.invoices add column if not exists card_payment_override boolean;
