-- Email open tracking (Mail). A tracked outbound email carries a 1x1 image at
-- /api/t/o/<tracking_token>; each fetch is logged in email_opens and rolled up
-- onto the email_logs row. Writes come only from the pixel route (service
-- role); people read opens through the email_logs row they can already see.

alter table public.email_logs add column if not exists tracking_token text;
alter table public.email_logs add column if not exists tracking_sender_ip text;
alter table public.email_logs add column if not exists open_count integer not null default 0;
alter table public.email_logs add column if not exists first_opened_at timestamptz;
alter table public.email_logs add column if not exists last_opened_at timestamptz;
-- True while every counted open so far looks like Apple's privacy prefetch.
alter table public.email_logs add column if not exists opens_maybe_automatic boolean not null default false;

create unique index if not exists email_logs_tracking_token_key
  on public.email_logs (tracking_token) where tracking_token is not null;

create table if not exists public.email_opens (
  id uuid primary key default gen_random_uuid(),
  email_log_id uuid not null references public.email_logs(id) on delete cascade,
  opened_at timestamptz not null default now(),
  ip text,
  user_agent text,
  source text not null default 'client'
    check (source in ('gmail','apple','outlook','yahoo','client')),
  counted boolean not null default true,
  maybe_automatic boolean not null default false,
  ignored_reason text check (ignored_reason in ('grace','sender'))
);

create index if not exists email_opens_log_idx on public.email_opens (email_log_id, opened_at desc);

alter table public.email_opens enable row level security;

-- Readable when the parent email is readable (email_logs RLS decides).
drop policy if exists email_opens_read on public.email_opens;
create policy email_opens_read on public.email_opens for select to authenticated
  using (exists (select 1 from public.email_logs l where l.id = email_opens.email_log_id));

-- Atomic roll-up so two hits at once can't lose a count.
create or replace function public.record_email_open(
  p_log_id uuid,
  p_opened_at timestamptz,
  p_maybe_automatic boolean
) returns integer
language sql
security definer
set search_path = public
as $$
  update public.email_logs
     set open_count = open_count + 1,
         first_opened_at = coalesce(first_opened_at, p_opened_at),
         last_opened_at = p_opened_at,
         opens_maybe_automatic = case
           when open_count = 0 then p_maybe_automatic
           else opens_maybe_automatic and p_maybe_automatic
         end
   where id = p_log_id
  returning open_count;
$$;

revoke all on function public.record_email_open(uuid, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.record_email_open(uuid, timestamptz, boolean) to service_role;

-- Lets the Mail list say "not opened yet" without exposing the token itself.
alter table public.email_logs add column if not exists tracked boolean
  generated always as (tracking_token is not null) stored;
