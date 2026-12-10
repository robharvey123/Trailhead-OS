-- Archive for quotes. An archived quote drops out of the default quote list and
-- the "awaiting reply" numbers, but keeps everything (client link, acceptance,
-- invoice link) and can be restored. Separate from deleted_at, which is the
-- soft delete used by "Delete quote" and the MCP delete_quote tool.
alter table quotes add column if not exists archived_at timestamptz;
create index if not exists idx_quotes_archived_at on quotes(archived_at) where archived_at is not null;
