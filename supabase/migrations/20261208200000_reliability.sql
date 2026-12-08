-- Reliability: error log, cron heartbeats and health-check snapshots.
--
-- app_errors      one row per distinct error (fingerprint), with a count and
--                 when it was last emailed, so a crash loop sends one email an
--                 hour, not one per request.
-- cron_runs       last start, success and failure for every Vercel cron, so
--                 the daily health check can spot a job that silently stopped
--                 (the middleware 307 regression blocked every cron for weeks).
-- health_checks   one row per health-check run: backups, cron staleness, row
--                 counts of the money tables. Row counts from the last run are
--                 compared with the next to catch a mass delete.
--
-- Written only by the service role (crons, instrumentation). Owner/admin can
-- read and resolve errors from Settings > System health. Seats see nothing.
--
-- Idempotent. Safe to run more than once.

create table if not exists public.app_errors (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  source text not null,
  route text,
  message text not null,
  digest text,
  stack text,
  context jsonb not null default '{}'::jsonb,
  occurrences integer not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_alerted_at timestamptz,
  resolved_at timestamptz
);
create index if not exists idx_app_errors_last_seen on public.app_errors (last_seen_at desc);

create table if not exists public.cron_runs (
  job text primary key,
  last_started_at timestamptz,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  last_duration_ms integer,
  runs integer not null default 0,
  failures integer not null default 0
);

create table if not exists public.health_checks (
  id uuid primary key default gen_random_uuid(),
  checked_at timestamptz not null default now(),
  ok boolean not null,
  problems jsonb not null default '[]'::jsonb,
  backups jsonb,
  row_counts jsonb not null default '{}'::jsonb,
  crons jsonb not null default '[]'::jsonb
);
create index if not exists idx_health_checks_checked on public.health_checks (checked_at desc);

-- Record one error occurrence atomically. New fingerprint: insert. Known:
-- bump the count and last_seen, reopen it if it was resolved. Returns whether
-- an alert email is due (never alerted, reopened, or last alert over an hour
-- ago) and stamps last_alerted_at when it is, so two concurrent requests
-- cannot both send.
create or replace function public.record_app_error(
  p_fingerprint text,
  p_source text,
  p_route text,
  p_message text,
  p_digest text,
  p_stack text,
  p_context jsonb
)
returns table (should_alert boolean, occurrences integer)
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.app_errors;
  v_alert boolean;
begin
  insert into public.app_errors as e (fingerprint, source, route, message, digest, stack, context)
  values (p_fingerprint, p_source, p_route, left(p_message, 2000), p_digest, left(p_stack, 8000), coalesce(p_context, '{}'::jsonb))
  on conflict (fingerprint) do update
    set occurrences = e.occurrences + 1,
        last_seen_at = now(),
        digest = coalesce(excluded.digest, e.digest),
        stack = coalesce(excluded.stack, e.stack),
        context = excluded.context,
        resolved_at = null,
        -- A resolved error that comes back alerts again straight away.
        last_alerted_at = case when e.resolved_at is not null then null else e.last_alerted_at end
  returning * into v_row;

  v_alert := v_row.last_alerted_at is null or v_row.last_alerted_at < now() - interval '1 hour';
  if v_alert then
    update public.app_errors set last_alerted_at = now() where id = v_row.id;
  end if;
  return query select v_alert, v_row.occurrences;
end;
$$;

revoke all on function public.record_app_error(text, text, text, text, text, text, jsonb) from public, anon, authenticated;

-- Row counts for the health check, in one round trip. Exact counts: the
-- tables are small. A table that does not exist is skipped, not an error.
create or replace function public.health_row_counts(p_tables text[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_table text;
  v_count bigint;
  v_out jsonb := '{}'::jsonb;
begin
  foreach v_table in array p_tables loop
    if to_regclass('public.' || quote_ident(v_table)) is not null then
      execute format('select count(*) from public.%I', v_table) into v_count;
      v_out := v_out || jsonb_build_object(v_table, v_count);
    end if;
  end loop;
  return v_out;
end;
$$;

revoke all on function public.health_row_counts(text[]) from public, anon, authenticated;

alter table public.app_errors enable row level security;
alter table public.cron_runs enable row level security;
alter table public.health_checks enable row level security;

drop policy if exists "admin read app_errors" on public.app_errors;
create policy "admin read app_errors" on public.app_errors for select using (is_admin());
drop policy if exists "admin resolve app_errors" on public.app_errors;
create policy "admin resolve app_errors" on public.app_errors for update using (is_admin()) with check (is_admin());

drop policy if exists "admin read cron_runs" on public.cron_runs;
create policy "admin read cron_runs" on public.cron_runs for select using (is_admin());

drop policy if exists "admin read health_checks" on public.health_checks;
create policy "admin read health_checks" on public.health_checks for select using (is_admin());
