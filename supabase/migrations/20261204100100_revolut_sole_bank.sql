-- ============================================================================
-- Revolut becomes the only bank account that prints on invoices (Tide is being
-- closed). Data only, no schema change. Idempotent.
--
-- 1. Every active Revolut remittance account prints by default for its
--    currency. Remittance accounts supersede the legacy bank block, so GBP
--    invoices with no explicit choice now print Revolut.
-- 2. The legacy GBP bank block on company settings (the old main account) is
--    cleared so it can never print again.
-- 3. The old per-currency Tide account is removed.
--
-- Run this when you are ready for new and re-downloaded invoices to show
-- Revolut only.
-- ============================================================================

update public.remittance_accounts
   set print_by_default = true
 where active = true
   and bank_name ilike 'revolut%'
   and print_by_default = false;

update public.os_company_settings
   set bank_name = null,
       bank_account_name = null,
       bank_sort_code = null,
       bank_account_number = null,
       bank_iban = null,
       bank_bic = null;

delete from public.company_bank_accounts where bank_name ilike 'tide%';
