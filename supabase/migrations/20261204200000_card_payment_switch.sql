-- ============================================================================
-- Switch for offering card payment to clients.
--
-- bank_connections.card_payments_enabled (row provider = 'revolut_merchant')
--   the default for every invoice: true offers "Pay by card" on the client
--   invoice page, false leaves bank transfer as the only way to pay.
-- invoices.card_payment_override
--   per-invoice choice: true or false wins over the default, null follows it.
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.bank_connections
  add column if not exists card_payments_enabled boolean not null default true;

alter table public.invoices
  add column if not exists card_payment_override boolean;
