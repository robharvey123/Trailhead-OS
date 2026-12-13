-- Booking page (Calendly-style): a public page per user, meeting types, bookings.
-- The public pages read and write through server code with the service role;
-- RLS below is for the owner's own screens. Safe to run more than once.

create table if not exists public.booking_pages (
  user_id uuid primary key references auth.users(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  display_name text,
  headline text,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.booking_types (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null,
  description text,
  minutes int not null check (minutes between 10 and 240),
  location text not null default 'google_meet' check (location in ('google_meet', 'trailhead_call', 'phone', 'in_person')),
  location_detail text,
  questions jsonb not null default '[]'::jsonb,
  buffer_minutes int not null default 10 check (buffer_minutes between 0 and 120),
  notice_minutes int not null default 240 check (notice_minutes between 0 and 20160),
  horizon_days int not null default 21 check (horizon_days between 1 and 120),
  use_sales_block boolean not null default true,
  brand text not null default 'trailhead' check (brand in ('trailhead', 'engineer_os', 'mvp_cricket')),
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, slug)
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type_id uuid references public.booking_types(id) on delete set null,
  type_name text not null,
  guest_name text not null,
  guest_email text not null,
  guest_phone text,
  guest_company text,
  answers jsonb not null default '[]'::jsonb,
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  location text not null,
  join_url text,
  calendar_event_id uuid references public.calendar_events(id) on delete set null,
  contact_id uuid references public.contacts(id) on delete set null,
  token_hash text not null unique,
  reminded_24h_at timestamptz,
  reminded_1h_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  cancelled_by text check (cancelled_by in ('guest', 'owner')),
  rescheduled_from timestamptz,
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);

create index if not exists bookings_user_start_idx on public.bookings (user_id, start_at);
create index if not exists bookings_reminders_idx on public.bookings (start_at) where status = 'confirmed';
create index if not exists booking_types_user_idx on public.booking_types (user_id, sort_order);

alter table public.booking_pages enable row level security;
alter table public.booking_types enable row level security;
alter table public.bookings enable row level security;

drop policy if exists "own booking page" on public.booking_pages;
create policy "own booking page" on public.booking_pages for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own booking types" on public.booking_types;
create policy "own booking types" on public.booking_types for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "own bookings" on public.bookings;
create policy "own bookings" on public.bookings for all using (user_id = auth.uid()) with check (user_id = auth.uid());
