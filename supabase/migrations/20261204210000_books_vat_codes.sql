-- VAT codes for the books: which VAT treatment a sale or purchase has, and how
-- much VAT a purchase carried. Safe to run more than once.
--
-- Invoices keep their single vat_rate; vat_code only says how the sale is
-- treated (null = worked out from the rate and the customer's country).
-- Expenses keep amount as the gross paid; vat_amount is the VAT inside it.

alter table public.invoices add column if not exists vat_code text;
alter table public.expenses add column if not exists vat_code text;
alter table public.expenses add column if not exists vat_amount numeric(12,2);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_vat_code_check') then
    alter table public.invoices add constraint invoices_vat_code_check
      check (vat_code is null or vat_code in ('standard','reduced','zero','exempt','outside_scope','reverse_charge'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'expenses_vat_code_check') then
    alter table public.expenses add constraint expenses_vat_code_check
      check (vat_code is null or vat_code in ('standard','reduced','zero','exempt','outside_scope','reverse_charge'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'expenses_vat_amount_check') then
    alter table public.expenses add constraint expenses_vat_amount_check
      check (vat_amount is null or (vat_amount >= 0 and vat_amount <= amount));
  end if;
end $$;

notify pgrst, 'reload schema';
