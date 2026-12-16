-- Live WhatsApp: stream whatsapp_messages changes so replies show on contact,
-- account and engagement pages without a refresh. RLS (owner_only for bridge
-- rows) still decides who receives each row.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'whatsapp_messages'
  ) then
    alter publication supabase_realtime add table public.whatsapp_messages;
  end if;
end $$;
