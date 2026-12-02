-- Information requests can go out before an account exists (first contact).
-- account_id becomes optional; client_name holds the business or person until
-- the request is linked to an account from the tracker.
-- recipient_phone is the client's mobile, used to send the link on WhatsApp.
alter table rfi_requests alter column account_id drop not null;
alter table rfi_requests add column if not exists client_name text;
alter table rfi_requests add column if not exists recipient_phone text;
comment on column rfi_requests.client_name is 'Business or person name when no account is linked yet (first contact).';
comment on column rfi_requests.recipient_phone is 'Client mobile for WhatsApp, as typed. Normalised when the wa.me link is built.';
