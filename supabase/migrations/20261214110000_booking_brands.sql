-- Booking brands you can add in Settings > Booking page (MVP Golf, Studio, Labs...).
-- `key` is what booking_types.brand stores; `link` is the ?for= name in share
-- links. The three original brands keep their keys and links, so nothing
-- already sent or embedded changes. Safe to run more than once.

create table if not exists public.booking_brands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  link text not null check (link ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null,
  site_url text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, key),
  unique (user_id, link)
);

alter table public.booking_brands enable row level security;
drop policy if exists "own booking brands" on public.booking_brands;
create policy "own booking brands" on public.booking_brands for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Any brand now, not just the original three.
alter table public.booking_types drop constraint if exists booking_types_brand_check;

-- Start everyone with a booking page off with the three original brands.
insert into public.booking_brands (user_id, key, link, name, site_url, sort_order)
select p.user_id, b.key, b.link, b.name, b.site_url, b.sort_order
from public.booking_pages p
cross join (values
  ('trailhead', 'consulting', 'Trailhead Holdings', 'https://www.trailheadholdings.uk', 0),
  ('engineer_os', 'engineer-os', 'Engineer OS', 'https://engineeros.uk', 1),
  ('mvp_cricket', 'mvp-cricket', 'MVP Cricket', 'https://mvpcricket.app', 2)
) as b(key, link, name, site_url, sort_order)
on conflict do nothing;
