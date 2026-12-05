-- ============================================================================
-- Keep bank lines in step with the invoice payments they settled.
--
-- A matched bank line carries invoice_id + review_status 'matched'; the
-- payment it settled carries bank_transaction_id. The app releases the line
-- when the payment or invoice goes away (lib/bank/release.ts). These triggers
-- do the same for any other write path (SQL editor, scripts, cascades):
--
--   invoice_payments DELETE              -> its bank line back to 'new'
--   invoice_payments bank_transaction_id
--     changed / invoice_id changed       -> the old bank line back to 'new'
--   invoices soft-deleted (deleted_at)   -> payments unlinked, matched lines
--                                           back to 'new', suggestions dropped
--
-- A line is only released while it is still 'matched' to that same invoice,
-- so a line that has since been rematched elsewhere is never touched.
-- Ends with a one-off repair of lines left matched with no payment behind them.
-- Idempotent: safe to run more than once.
-- ============================================================================

create or replace function public.release_bank_line(p_bank_transaction_id uuid, p_invoice_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.bank_transactions
     set review_status = 'new', invoice_id = null, review_note = null, reviewed_at = null
   where id = p_bank_transaction_id
     and review_status = 'matched'
     and invoice_id is not distinct from p_invoice_id;
$$;

revoke all on function public.release_bank_line(uuid, uuid) from public, anon, authenticated;

create or replace function public.invoice_payments_release_bank_line()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.bank_transaction_id is not null then
      perform public.release_bank_line(old.bank_transaction_id, old.invoice_id);
    end if;
    return old;
  end if;

  -- UPDATE: the payment let go of its bank line, or moved to another invoice.
  if old.bank_transaction_id is not null
     and (new.bank_transaction_id is distinct from old.bank_transaction_id
          or new.invoice_id is distinct from old.invoice_id) then
    perform public.release_bank_line(old.bank_transaction_id, old.invoice_id);
  end if;
  return new;
end;
$$;

drop trigger if exists invoice_payments_release_bank_line on public.invoice_payments;
create trigger invoice_payments_release_bank_line
  after delete or update of bank_transaction_id, invoice_id on public.invoice_payments
  for each row execute function public.invoice_payments_release_bank_line();

create or replace function public.invoices_release_bank_lines()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.deleted_at is null and new.deleted_at is not null then
    -- Unlinking the payments fires the trigger above for each linked line.
    update public.invoice_payments set bank_transaction_id = null
     where invoice_id = new.id and bank_transaction_id is not null;
    update public.bank_transactions
       set review_status = 'new', invoice_id = null, review_note = null, reviewed_at = null
     where invoice_id = new.id and review_status = 'matched';
    update public.bank_transactions set suggested_invoice_id = null
     where suggested_invoice_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists invoices_release_bank_lines on public.invoices;
create trigger invoices_release_bank_lines
  after update of deleted_at on public.invoices
  for each row execute function public.invoices_release_bank_lines();

-- One-off repair: matched lines with no live invoice, or no payment on that
-- invoice pointing back at them, go back to review. Lines with a proper
-- payment link are left exactly as they are.
update public.bank_transactions bt
   set review_status = 'new', invoice_id = null, review_note = null, reviewed_at = null
 where bt.review_status = 'matched'
   and (
     bt.invoice_id is null
     or exists (select 1 from public.invoices i where i.id = bt.invoice_id and i.deleted_at is not null)
     or not exists (
       select 1 from public.invoice_payments p
        where p.bank_transaction_id = bt.id and p.invoice_id = bt.invoice_id
     )
   );
