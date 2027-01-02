-- Automatic SEO on the Agents pages: the agent, its scorecard and the owner as
-- approver. Adds rows only. Safe to run twice.
insert into public.agents (slug, name, department, product, permission_level, schedule, description)
values ('seo', 'Automatic SEO', 'build', 'trailhead', 'auto_low_risk', 'Every 10 minutes, plus daily and Monday reports',
  'Finds, builds, tests and publishes search fixes on every site switched on in Growth, checks each live page, undoes what breaks and measures what helped. Prices, customer claims and the weekly plan wait for Rob.')
on conflict (slug) do nothing;

insert into public.agent_metrics (agent_id, key, label, unit, higher_is_better)
select a.id, m.key, m.label, 'count', m.up
from public.agents a
cross join (values ('changes_live', 'Changes live', true), ('changes_undone', 'Changes undone', false), ('pages_improved', 'Pages improved', true)) as m(key, label, up)
where a.slug = 'seo'
on conflict (agent_id, key) do nothing;

insert into public.agent_approvers (agent_id, user_id)
select a.id, public.owner_user_id() from public.agents a
where a.slug = 'seo' and public.owner_user_id() is not null
on conflict do nothing;
