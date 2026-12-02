-- Request for Information (RFI) module.
--
-- Library (sections, items, presets) and live requests. Live requests snapshot
-- their items, so later library edits never change a request a client is
-- already answering.
--
-- Access model, the same one the quote proposal page uses:
--   * RLS on every table admits only OS owner/admin sessions.
--   * There is deliberately NO anon policy anywhere. The public client page at
--     /rfi/{token} talks to server routes only (app/api/rfi-link/*), which
--     check the token hash and then use the service role.
--   * The rfi-uploads bucket has no storage policies at all, so only the
--     service role can read or write it. Admins download through short-lived
--     signed URLs minted on the server.
--
-- Additive only. Safe to re-run.

-- 1. Enums --------------------------------------------------------------------
do $$ begin
  create type rfi_item_type as enum (
    'text', 'longtext', 'email', 'phone', 'url', 'date', 'choice', 'multichoice',
    'yesno', 'file', 'files', 'colours', 'contact', 'address', 'list', 'access'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type rfi_request_status as enum ('draft', 'sent', 'in_progress', 'submitted', 'reviewed', 'closed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type rfi_review_status as enum ('pending', 'accepted', 'needs_rework');
exception when duplicate_object then null; end $$;

do $$ begin
  create type rfi_response_state as enum ('answered', 'skipped', 'dont_have', 'need_help', 'empty');
exception when duplicate_object then null; end $$;

-- 2. updated_at helper ----------------------------------------------------------
create or replace function public.rfi_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 3. Library --------------------------------------------------------------------
create table if not exists rfi_sections (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  title text not null,
  description text,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists rfi_library_items (
  id uuid primary key default gen_random_uuid(),
  key text not null unique check (key ~ '^[a-z][a-z0-9_]*$'),
  section_id uuid not null references rfi_sections(id) on delete restrict,
  label text not null,
  help_text text,
  example_text text,
  type rfi_item_type not null,
  options jsonb,
  show_if jsonb,
  is_sensitive boolean not null default false,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_rfi_library_items_section on rfi_library_items(section_id, sort_order);

create table if not exists rfi_presets (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  name text not null,
  description text,
  is_default boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- At most one default preset.
create unique index if not exists uq_rfi_presets_default on rfi_presets(is_default) where is_default;

create table if not exists rfi_preset_items (
  preset_id uuid not null references rfi_presets(id) on delete cascade,
  library_item_id uuid not null references rfi_library_items(id) on delete cascade,
  enabled boolean not null default false,
  required boolean not null default false,
  primary key (preset_id, library_item_id)
);

-- 4. Requests -------------------------------------------------------------------
create table if not exists rfi_requests (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references accounts(id) on delete restrict,
  engagement_id uuid references engagements(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  title text not null,
  intro_message text,
  from_name text not null default 'Rob Harvey',
  from_email text not null default 'rob@trailheadholdings.uk',
  from_phone text not null default '+44 7525 423700',
  recipient_name text,
  recipient_email text,
  approver_name text,
  approver_email text,
  preset_key text,
  status rfi_request_status not null default 'draft',
  due_date date,
  strict_required boolean not null default false,
  token_hash text unique,
  token_expires_at timestamptz,
  revoked_at timestamptz,
  first_opened_at timestamptz,
  last_activity_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  closed_at timestamptz,
  archived_at timestamptz,
  reminders_enabled boolean not null default false,
  reminder_after_days integer not null default 3 check (reminder_after_days between 1 and 60),
  reminders_sent integer not null default 0,
  last_reminder_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_rfi_requests_account on rfi_requests(account_id);
create index if not exists idx_rfi_requests_engagement on rfi_requests(engagement_id) where engagement_id is not null;
create index if not exists idx_rfi_requests_project on rfi_requests(project_id) where project_id is not null;
create index if not exists idx_rfi_requests_status on rfi_requests(status);

comment on column rfi_requests.token_hash is
  'sha256 (hex) of the public link token. The raw token is shown once and never stored.';

create table if not exists rfi_request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references rfi_requests(id) on delete cascade,
  library_item_id uuid references rfi_library_items(id) on delete set null,
  section_key text not null,
  section_title text not null,
  key text not null,
  label text not null,
  help_text text,
  example_text text,
  type rfi_item_type not null,
  options jsonb,
  show_if jsonb,
  is_sensitive boolean not null default false,
  enabled boolean not null default true,
  required boolean not null default false,
  sort_order integer not null default 0,
  is_custom boolean not null default false,
  review_status rfi_review_status not null default 'pending',
  review_note text,
  private_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (request_id, key)
);
create index if not exists idx_rfi_request_items_request on rfi_request_items(request_id, sort_order);

comment on column rfi_request_items.review_note is 'CLIENT-FACING when the item needs rework.';
comment on column rfi_request_items.private_note is 'INTERNAL ONLY. Never sent to the public page.';

create table if not exists rfi_responses (
  id uuid primary key default gen_random_uuid(),
  request_item_id uuid not null unique references rfi_request_items(id) on delete cascade,
  value jsonb,
  state rfi_response_state not null default 'empty',
  help_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by_ip_hash text
);

create table if not exists rfi_files (
  id uuid primary key default gen_random_uuid(),
  request_item_id uuid not null references rfi_request_items(id) on delete cascade,
  storage_path text not null unique,
  original_name text not null,
  mime_type text,
  size_bytes bigint not null default 0,
  uploaded_at timestamptz not null default now()
);
create index if not exists idx_rfi_files_item on rfi_files(request_item_id);

create table if not exists rfi_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references rfi_requests(id) on delete cascade,
  type text not null check (type in (
    'created', 'sent', 'opened', 'answer_saved', 'file_uploaded', 'file_deleted', 'submitted',
    'reopened', 'reviewed', 'link_revoked', 'link_regenerated', 'reminder_sent'
  )),
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists idx_rfi_events_request_created on rfi_events(request_id, created_at desc);

-- 5. updated_at triggers ----------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['rfi_sections', 'rfi_library_items', 'rfi_presets', 'rfi_requests', 'rfi_request_items', 'rfi_responses']
  loop
    execute format('drop trigger if exists trg_%1$s_updated_at on %1$I', t);
    execute format('create trigger trg_%1$s_updated_at before update on %1$I for each row execute function public.rfi_touch_updated_at()', t);
  end loop;
end $$;

-- 6. RLS: owner/admin sessions only. No anon policy anywhere. -------------------
do $$
declare t text;
begin
  foreach t in array array[
    'rfi_sections', 'rfi_library_items', 'rfi_presets', 'rfi_preset_items',
    'rfi_requests', 'rfi_request_items', 'rfi_responses', 'rfi_files', 'rfi_events'
  ]
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %1$s_admin_rw on %1$I', t);
    execute format(
      'create policy %1$s_admin_rw on %1$I for all to authenticated '
      || 'using (coalesce(public.app_user_role() in (''owner'', ''admin''), false)) '
      || 'with check (coalesce(public.app_user_role() in (''owner'', ''admin''), false))',
      t
    );
  end loop;
end $$;

-- 7. Private storage bucket. 25 MB per object. No storage.objects policies:
--    service role only.
insert into storage.buckets (id, name, public, file_size_limit)
values ('rfi-uploads', 'rfi-uploads', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = 26214400;
