-- ============================================================================
-- Team access: per-person module switches and product scope. Idempotent.
-- Runs after 20261208100000_user_role_team.sql.
--
-- Model
--   * A "seat" is any login with role 'sales' (Sales Lead) or 'team' (Team
--     member). is_sales() now answers true for both, so every existing
--     "<table>_deny_sales" restrictive policy, storage deny and sales grant
--     covers the new Team member role with no further change. Seats stay
--     outside is_employee() / is_admin().
--   * user_modules: which areas a seat may use and at what level (view, edit).
--     No row means off. Owner and admin ignore it: they see everything.
--   * team_products + user_products: which products a seat works on. A
--     product is a contact tag prefix ("Engineer OS") plus the projects
--     linked to it (projects.product_slug). This replaces the single global
--     sales_scope_tag_prefixes list for deciding what a seat can see.
--   * The contact grants for seats now also need the Contacts, Call queue or
--     Pipeline switch, so turning those off really removes the access.
-- Every helper a policy on table T uses to read T is SECURITY DEFINER.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Seat helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_sales() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.app_user_role() in ('sales'::public.user_role, 'team'::public.user_role), false)
$$;
comment on function public.is_sales() is
  'True for a seat login (Sales Lead or Team member). Name kept from the Sales Lead seat because ~160 policies call it.';

create or replace function public.is_seat() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_sales()
$$;

-- ---------------------------------------------------------------------------
-- Products
-- ---------------------------------------------------------------------------
create table if not exists public.team_products (
  slug text primary key check (slug ~ '^[a-z0-9-]+$'),
  label text not null,
  tag_prefix text not null check (length(btrim(tag_prefix)) > 0),
  colour text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
insert into public.team_products (slug, label, tag_prefix, colour, sort_order) values
  ('engineer-os', 'Engineer OS', 'Engineer OS', '#0EA5E9', 1),
  ('mvp-cricket', 'MVP Cricket', 'MVP Cricket', '#16A34A', 2),
  ('mvp-golf',    'MVP Golf',    'MVP Golf',    '#65A30D', 3)
on conflict (slug) do nothing;

alter table public.projects add column if not exists product_slug text references public.team_products(slug) on delete set null;
comment on column public.projects.product_slug is 'The product this project belongs to. Seats with that product can see it (with the Projects switch on).';
update public.projects set product_slug = 'engineer-os' where id = 'a7a8ef1d-4f81-48b1-82f1-539f9144f06c' and product_slug is null;
update public.projects set product_slug = 'mvp-cricket'
  where id in ('9a864507-f56f-476f-9035-e902855682de', '6b901fe6-1716-4392-aecd-53631e9eb87d') and product_slug is null;
update public.projects set product_slug = 'mvp-golf' where id = 'ec74b35e-87d6-496d-9595-c9c7ee2b3899' and product_slug is null;

create table if not exists public.user_products (
  user_id uuid not null references public.profiles(id) on delete cascade,
  product_slug text not null references public.team_products(slug) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_slug)
);

-- ---------------------------------------------------------------------------
-- Module switches
-- ---------------------------------------------------------------------------
create table if not exists public.user_modules (
  user_id uuid not null references public.profiles(id) on delete cascade,
  module text not null check (module in ('call_queue', 'pipeline', 'contacts', 'outreach', 'tasks', 'projects', 'enquiries')),
  level text not null check (level in ('view', 'edit')),
  updated_at timestamptz not null default now(),
  primary key (user_id, module)
);

-- ---------------------------------------------------------------------------
-- RLS for the three tables: admins manage; a seat reads only its own rows.
-- ---------------------------------------------------------------------------
alter table public.team_products enable row level security;
drop policy if exists team_products_select on public.team_products;
create policy team_products_select on public.team_products for select to authenticated
  using (public.is_employee() or public.is_seat());
drop policy if exists team_products_admin_rw on public.team_products;
create policy team_products_admin_rw on public.team_products for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

alter table public.user_products enable row level security;
drop policy if exists user_products_select on public.user_products;
create policy user_products_select on public.user_products for select to authenticated
  using (public.is_admin() or user_id = auth.uid());
drop policy if exists user_products_admin_rw on public.user_products;
create policy user_products_admin_rw on public.user_products for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

alter table public.user_modules enable row level security;
drop policy if exists user_modules_select on public.user_modules;
create policy user_modules_select on public.user_modules for select to authenticated
  using (public.is_admin() or user_id = auth.uid());
drop policy if exists user_modules_admin_rw on public.user_modules;
create policy user_modules_admin_rw on public.user_modules for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on public.team_products, public.user_products, public.user_modules from anon;

-- ---------------------------------------------------------------------------
-- Module and scope helpers
-- ---------------------------------------------------------------------------
-- True when the signed-in seat has any of the modules at the given level
-- ('view' is met by 'edit'). Owner, admin and employee always pass.
create or replace function public.seat_can(p_modules text[], p_level text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_employee() or exists (
    select 1 from public.user_modules m
    where m.user_id = auth.uid()
      and m.module = any (p_modules)
      and (p_level = 'view' or m.level = 'edit')
  )
$$;

-- Contact tags against the products in scope. For a seat that is its own
-- products; for everyone else (owner, admin, the service role behind the MCP
-- tools and the CTPS cron) it is every product, which is what the old global
-- sales_scope_tag_prefixes list meant. The sales grants (contacts,
-- touchpoints, outreach history, suppressions, calendar links) all go
-- through this, so they now follow each person's products.
create or replace function public.tags_in_sales_scope(p_tags text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from unnest(coalesce(p_tags, '{}'::text[])) t
    join public.team_products p on left(lower(btrim(t)), length(p.tag_prefix)) = lower(p.tag_prefix)
    where not public.is_seat()
       or exists (select 1 from public.user_products up where up.user_id = auth.uid() and up.product_slug = p.slug)
  )
$$;

create or replace function public.project_in_seat_scope(p_project_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects pr
    where pr.id = p_project_id
      and pr.product_slug is not null
      and (not public.is_seat()
           or exists (select 1 from public.user_products up where up.user_id = auth.uid() and up.product_slug = pr.product_slug))
  )
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'is_sales()', 'is_seat()', 'seat_can(text[], text)', 'tags_in_sales_scope(text[])', 'project_in_seat_scope(uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated, service_role', fn);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Contacts: the seat grants now also need a switch that uses contacts.
-- ---------------------------------------------------------------------------
drop policy if exists contacts_sales_select on public.contacts;
create policy contacts_sales_select on public.contacts for select to authenticated
  using (
    public.is_sales() and merged_into is null and public.tags_in_sales_scope(tags)
    and public.seat_can(array['contacts', 'call_queue', 'pipeline', 'outreach'], 'view')
  );
drop policy if exists contacts_sales_update on public.contacts;
create policy contacts_sales_update on public.contacts for update to authenticated
  using (
    public.is_sales() and merged_into is null and public.tags_in_sales_scope(tags)
    and public.seat_can(array['contacts', 'call_queue', 'pipeline'], 'edit')
  )
  with check (public.is_sales() and public.tags_in_sales_scope(tags));

-- ---------------------------------------------------------------------------
-- Backfill: any existing Sales Lead keeps what the seat had before
-- (the old global list was Engineer OS and MVP Cricket).
-- ---------------------------------------------------------------------------
insert into public.user_products (user_id, product_slug)
select p.id, s.slug
from public.profiles p
cross join (values ('engineer-os'), ('mvp-cricket')) as s(slug)
where p.role = 'sales'
on conflict do nothing;

insert into public.user_modules (user_id, module, level)
select p.id, m.module, 'edit'
from public.profiles p
cross join (values ('call_queue'), ('pipeline'), ('contacts')) as m(module)
where p.role = 'sales'
on conflict do nothing;
