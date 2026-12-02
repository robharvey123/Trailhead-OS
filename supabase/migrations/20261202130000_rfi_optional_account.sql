-- Information requests can go out before an account exists (first contact).
-- account_id becomes optional; client_name holds the business or person until
-- the request is linked to an account from the tracker.
alter table rfi_requests alter column account_id drop not null;
alter table rfi_requests add column if not exists client_name text;
comment on column rfi_requests.client_name is 'Business or person name when no account is linked yet (first contact).';
