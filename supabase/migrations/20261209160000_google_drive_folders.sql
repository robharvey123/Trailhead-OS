-- ============================================================================
-- Google Drive storage for engagements and projects.
--
-- Files live in the "Trailhead OS" Shared Drive. The OS signs in to Drive as a
-- service account (a member of that Shared Drive), never with a person's token,
-- so storage does not depend on who is logged in or whose Google is connected.
--
-- drive_folders maps an OS record to the Drive folder the OS made for it:
--   clients / internal / internal_projects   fixed top-level folders (entity_id null)
--   account / engagement / project           one folder per record
-- `name` and `parent_folder_id` are what the OS last set, so a rename or move
-- done by hand in Drive is left alone, and a rename in the OS is pushed to Drive.
--
-- engagement_documents gains drive_file_id / drive_web_url: uploads made in the
-- OS (and through the MCP tools) go to Drive and keep a row here so the
-- document tools still list them. Older uploads stay in Supabase storage.
-- ============================================================================

create table if not exists public.drive_folders (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('clients', 'internal', 'internal_projects', 'account', 'engagement', 'project')),
  entity_id uuid,
  folder_id text not null,
  name text not null,
  parent_folder_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One folder per record; the fixed folders have no entity_id.
create unique index if not exists drive_folders_entity_key
  on public.drive_folders (entity_type, coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists drive_folders_folder_id_idx on public.drive_folders (folder_id);

alter table public.drive_folders enable row level security;

-- Anyone signed in may read folder links (seats see links on the projects they
-- can open). Writes only come from the server's service role.
drop policy if exists drive_folders_read on public.drive_folders;
create policy drive_folders_read on public.drive_folders for select
  using (auth.role() = 'authenticated');

alter table public.engagement_documents
  add column if not exists drive_file_id text,
  add column if not exists drive_web_url text;

create index if not exists idx_engagement_documents_drive_file
  on public.engagement_documents (drive_file_id) where drive_file_id is not null;
