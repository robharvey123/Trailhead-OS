-- Accounts contact: the person at a CRM account who receives invoices.
-- Invoices for the account default their recipient (bill_to_email) to this
-- contact's email. Falls back to the account's billing email, then the
-- invoice's own contact, then the account's general email.
alter table accounts
  add column if not exists accounts_contact_id uuid references contacts(id) on delete set null;

create index if not exists accounts_accounts_contact_id_idx on accounts (accounts_contact_id);

comment on column accounts.accounts_contact_id is 'Contact who receives invoices for this account (accounts/billing contact).';
