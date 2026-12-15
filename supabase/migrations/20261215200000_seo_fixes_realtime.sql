-- Live /growth/fixes: stream seo_fixes changes so a merged or closed fix PR
-- shows without a manual refresh. RLS (is_admin()) still decides who receives rows.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'seo_fixes'
  ) then
    alter publication supabase_realtime add table public.seo_fixes;
  end if;
end $$;
