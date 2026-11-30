-- ============================================================================
-- Inbound Engineer OS leads (webhook from engineeros.uk). Idempotent.
--
-- engineeros.uk sends a signed `lead.created` webhook for:
--   * call_request  : the /solo "Book a 10-minute call" form   -> demo_booked
--   * trial_signup  : a new 14-day trial org                   -> trial
-- POST /api/webhooks/engineer-os verifies the HMAC and calls
-- ingest_engineer_os_lead() with the service role. Everything for one lead
-- happens in that one function, so a retry either sees the finished lead or
-- none of it.
--
--   * inbound_leads: one row per external id (`call_request:<uuid>`,
--     `trial_signup:<uuid>`). The unique index is the idempotency key; a
--     replay returns the first result and changes nothing.
--   * The lead lands on a contact: an existing one when the email or the
--     phone number matches (cold prospect turning inbound), else a new one.
--     Tagged "Engineer OS inbound" so it is in the sales seat's scope. Stage
--     only ever moves forward, except that lost/disqualified contacts who
--     come back inbound are revived.
--   * A call request sets next_action_at = now, so it tops the call queue as
--     a callback due, and records call consent (see below).
--   * One touchpoint per lead with the note, source and UTMs.
--
-- Call consent: a visitor who ticks "call me" has asked to be called. That
-- consent, not a CTPS screen, is what makes the call lawful (PECR), and the
-- nightly screen would otherwise mark a TPS-registered sole trader as
-- uncallable. contact_call_eligibility now treats consent given in the last
-- 180 days as eligible, after the do_not_call / unsubscribed / bounced checks
-- (those still win).
-- ============================================================================

alter table public.contacts add column if not exists call_consent_at timestamptz;
alter table public.contacts add column if not exists call_consent_text text;
comment on column public.contacts.call_consent_at is
  'When the contact asked to be phoned (e.g. the engineeros.uk/solo call form). Valid for 180 days in contact_call_eligibility.';
comment on column public.contacts.call_consent_text is
  'The consent wording the contact agreed to, kept as PECR evidence.';

create table if not exists public.inbound_leads (
  id uuid primary key default gen_random_uuid(),
  external_id text not null,
  product text not null,
  kind text not null,
  occurred_at timestamptz,
  received_at timestamptz not null default now(),
  source text,
  payload jsonb not null,
  contact_id uuid references public.contacts(id) on delete set null,
  matched_existing boolean not null default false
);
create unique index if not exists inbound_leads_external_id_key on public.inbound_leads (external_id);
create index if not exists inbound_leads_received_at_idx on public.inbound_leads (received_at desc);
create index if not exists inbound_leads_contact_idx on public.inbound_leads (contact_id);

alter table public.inbound_leads enable row level security;
revoke all on public.inbound_leads from anon, authenticated;
grant all on public.inbound_leads to service_role;
drop policy if exists inbound_leads_admin_select on public.inbound_leads;
create policy inbound_leads_admin_select on public.inbound_leads for select to authenticated using (public.is_admin());
grant select on public.inbound_leads to authenticated;

comment on table public.inbound_leads is
  'One row per inbound lead webhook (Engineer OS call requests and trial signups). external_id is the idempotency key. Written by the service role only.';

-- UK phone key: digits only, national form without the leading 0 or 44, so
-- "+44 7700 900123", "07700 900123" and "07700900123" all match.
create or replace function public.uk_phone_key(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(
    regexp_replace(
      regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^(0044|44)', ''),
      '^0', ''),
    '')
$$;
revoke all on function public.uk_phone_key(text) from public, anon;
grant execute on function public.uk_phone_key(text) to authenticated, service_role;

create index if not exists idx_contacts_phone_key on public.contacts (public.uk_phone_key(phone)) where merged_into is null and phone is not null;
create index if not exists idx_contacts_email_lower on public.contacts (lower(btrim(email))) where merged_into is null and email is not null;

-- ---------------------------------------------------------------------------
-- Eligibility: same rule as 20261022110000, plus recent call consent.
-- ---------------------------------------------------------------------------
create or replace view public.contact_call_eligibility with (security_invoker = true) as
with base as (
  select
    c.id as contact_id,
    c.phone,
    c.do_not_call,
    c.do_not_email,
    c.ctps_registered,
    c.ctps_checked_at,
    public.contact_suppression_reason(c.id) as suppression_reason,
    public.contact_recipient_stop_reason(c.id) as stop_reason,
    c.call_consent_at
  from public.contacts c
  where c.merged_into is null
)
select r.contact_id, r.ctps_checked_at, r.ctps_valid_until, r.reason, (r.reason = 'eligible') as eligible
from (
select
  b.contact_id,
  b.ctps_checked_at,
  (b.ctps_checked_at + interval '28 days') as ctps_valid_until,
  case
    when coalesce(b.do_not_call, false) then 'do_not_call'
    when coalesce(b.do_not_email, false)
      or b.suppression_reason in ('unsubscribed', 'complained')
      or b.stop_reason in ('unsubscribed', 'complained') then 'unsubscribed'
    when b.suppression_reason = 'bounced' or b.stop_reason = 'bounced' then 'bounced'
    when nullif(btrim(b.phone), '') is null then 'no_phone'
    when b.call_consent_at is not null and b.call_consent_at > now() - interval '180 days' then 'eligible'
    when b.ctps_registered is true then 'ctps_registered'
    when b.ctps_checked_at is null or b.ctps_registered is null then 'unscreened'
    when b.ctps_checked_at < now() - interval '28 days' then 'ctps_stale'
    else 'eligible'
  end as reason
from base b
) r;

revoke all on public.contact_call_eligibility from anon;
grant select on public.contact_call_eligibility to authenticated, service_role;

comment on view public.contact_call_eligibility is
  'Single source of truth for whether a contact may be phoned: not do_not_call, not unsubscribed, not bounced, has a phone, and either asked to be called in the last 180 days or CTPS-screened clear within 28 days. reason = eligible when callable.';

-- ---------------------------------------------------------------------------
-- ingest_engineer_os_lead: the whole lead in one transaction.
-- ---------------------------------------------------------------------------
create or replace function public.ingest_engineer_os_lead(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ext text := nullif(btrim(p->>'id'), '');
  v_kind text := p->>'kind';
  v_stage public.contact_pipeline_stage;
  v_occurred timestamptz := coalesce((p->>'occurred_at')::timestamptz, now());
  v_first text := nullif(btrim(p#>>'{contact,first_name}'), '');
  v_full text := nullif(btrim(p#>>'{contact,full_name}'), '');
  v_email text := lower(nullif(btrim(p#>>'{contact,email}'), ''));
  v_mobile text := nullif(btrim(p#>>'{contact,mobile_e164}'), '');
  v_phone text;
  v_company text := nullif(btrim(p#>>'{account,name}'), '');
  v_trade text := nullif(btrim(p#>>'{account,trade}'), '');
  v_source text := nullif(btrim(p->>'source'), '');
  v_note text := nullif(btrim(p->>'note'), '');
  v_consent text := nullif(btrim(p->>'consent_text'), '');
  v_ws uuid;
  v_existing record;
  v_contact record;
  v_contact_id uuid;
  v_matched boolean := false;
  v_tags text[];
  v_utm text;
  v_lead_id uuid;
begin
  if v_ext is null then
    raise exception 'id is required' using errcode = '22023';
  end if;
  if coalesce(p->>'product', '') <> 'engineer_os' then
    raise exception 'unsupported product' using errcode = '22023';
  end if;
  v_stage := case v_kind
    when 'call_request' then 'demo_booked'::public.contact_pipeline_stage
    when 'trial_signup' then 'trial'::public.contact_pipeline_stage
  end;
  if v_stage is null then
    raise exception 'unsupported kind %', v_kind using errcode = '22023';
  end if;
  if v_first is null and v_full is null then
    raise exception 'contact name is required' using errcode = '22023';
  end if;
  if v_kind = 'call_request' and v_mobile is null then
    raise exception 'mobile is required for a call request' using errcode = '22023';
  end if;

  -- Idempotency: a replay returns the first result. The advisory lock makes
  -- two concurrent deliveries of the same id queue behind each other.
  perform pg_advisory_xact_lock(hashtext('inbound_lead:' || v_ext));
  select l.id, l.contact_id, l.matched_existing into v_existing
  from public.inbound_leads l where l.external_id = v_ext;
  if found then
    return jsonb_build_object('duplicate', true, 'lead_id', v_existing.id, 'contact_id', v_existing.contact_id);
  end if;

  -- +447700900123 -> 07700 900123, the format the CRM already uses.
  if v_mobile is not null then
    v_phone := '0' || substr(regexp_replace(v_mobile, '\D', '', 'g'), 3);
    v_phone := substr(v_phone, 1, 5) || ' ' || substr(v_phone, 6);
  end if;

  select id into v_ws from public.workstreams where slug = 'app-dev';

  -- Match an existing contact: email first, then phone. Most recent wins.
  select c.* into v_contact
  from public.contacts c
  where c.merged_into is null
    and (
      (v_email is not null and c.email is not null and lower(btrim(c.email)) = v_email)
      or (v_phone is not null and c.phone is not null and public.uk_phone_key(c.phone) = public.uk_phone_key(v_phone))
    )
  order by (v_email is not null and lower(btrim(coalesce(c.email, ''))) = v_email) desc, c.updated_at desc nulls last
  limit 1
  for update;

  v_utm := concat_ws(', ',
    case when p#>>'{attribution,utm_source}' is not null then 'utm_source=' || (p#>>'{attribution,utm_source}') end,
    case when p#>>'{attribution,utm_medium}' is not null then 'utm_medium=' || (p#>>'{attribution,utm_medium}') end,
    case when p#>>'{attribution,utm_campaign}' is not null then 'utm_campaign=' || (p#>>'{attribution,utm_campaign}') end,
    case when p#>>'{attribution,utm_content}' is not null then 'utm_content=' || (p#>>'{attribution,utm_content}') end,
    case when p#>>'{attribution,utm_term}' is not null then 'utm_term=' || (p#>>'{attribution,utm_term}') end,
    case when p#>>'{attribution,referrer}' is not null then 'referrer=' || (p#>>'{attribution,referrer}') end);

  if found then
    v_matched := true;
    v_contact_id := v_contact.id;
    v_tags := v_contact.tags;
    if not ('Engineer OS inbound' = any(coalesce(v_tags, '{}'))) then
      v_tags := array_append(coalesce(v_tags, '{}'), 'Engineer OS inbound');
    end if;
    update public.contacts c set
      tags = v_tags,
      email = coalesce(c.email, v_email),
      phone = coalesce(c.phone, v_phone),
      company = coalesce(c.company, v_company),
      pipeline_stage = case
        when public.pipeline_stage_rank(c.pipeline_stage) < public.pipeline_stage_rank(v_stage) then v_stage
        else c.pipeline_stage end,
      recontact_after = case when public.pipeline_stage_rank(c.pipeline_stage) < 0 then null else c.recontact_after end,
      next_action_at = case when v_kind = 'call_request' and c.pipeline_stage not in ('customer') then now() else c.next_action_at end,
      next_action_note = case when v_kind = 'call_request' and c.pipeline_stage not in ('customer') then left(coalesce(v_note, 'Inbound call request'), 500) else c.next_action_note end,
      call_consent_at = case when v_kind = 'call_request' then v_occurred else c.call_consent_at end,
      call_consent_text = case when v_kind = 'call_request' then coalesce(v_consent, c.call_consent_text) else c.call_consent_text end,
      updated_at = now()
    where c.id = v_contact.id;
  else
    insert into public.contacts (
      workstream_id, name, company, email, phone, status, channel, sub_trade, tags, notes,
      pipeline_stage, next_action_at, next_action_note, call_consent_at, call_consent_text
    ) values (
      v_ws,
      coalesce(v_full, v_first),
      v_company,
      v_email,
      v_phone,
      'lead',
      'Inbound',
      v_trade,
      array['Engineer OS inbound', case v_kind when 'call_request' then 'Engineer OS inbound: call request' else 'Engineer OS inbound: trial' end],
      concat_ws(E'\n', v_note, case when v_source is not null then 'Source: ' || v_source end),
      v_stage,
      case when v_kind = 'call_request' then now() end,
      case when v_kind = 'call_request' then left(coalesce(v_note, 'Inbound call request'), 500) end,
      case when v_kind = 'call_request' then v_occurred end,
      case when v_kind = 'call_request' then v_consent end
    )
    returning id into v_contact_id;
  end if;

  insert into public.touchpoints (contact_id, type, subject, body, occurred_at, outcome_code, logged_by_user_id)
  values (
    v_contact_id,
    'note',
    case v_kind when 'call_request' then 'Inbound: call request (engineeros.uk/solo)' else 'Inbound: trial started (Engineer OS)' end,
    concat_ws(E'\n\n', v_note,
      case when v_source is not null then 'Source: ' || v_source end,
      nullif(v_utm, ''),
      case when p#>>'{attribution,landing_path}' is not null then 'Landing page: ' || (p#>>'{attribution,landing_path}') end),
    v_occurred,
    case when v_kind = 'trial_signup' then 'TRIAL'::public.sales_outcome_code end,
    null
  );

  insert into public.inbound_leads (external_id, product, kind, occurred_at, source, payload, contact_id, matched_existing)
  values (v_ext, 'engineer_os', v_kind, v_occurred, v_source, p, v_contact_id, v_matched)
  returning id into v_lead_id;

  return jsonb_build_object('duplicate', false, 'lead_id', v_lead_id, 'contact_id', v_contact_id, 'matched_existing', v_matched);
end $$;

revoke all on function public.ingest_engineer_os_lead(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_engineer_os_lead(jsonb) to service_role;
