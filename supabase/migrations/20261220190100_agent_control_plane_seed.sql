-- ============================================================================
-- Agent control plane seed: six agents, their scorecard metrics, and the owner
-- as approver on every agent.
--
-- ASSUMPTIONS: every metric target below is a starting assumption, editable
-- later through POST /api/cowork/agents/{ref}/metrics or the SQL editor.
--
-- Approvers: the owner (owner_user_id()) only. Francesca and Freddie have no
-- login yet, so they are skipped. When they do, add them with:
--   insert into public.agent_approvers (agent_id, user_id)
--   select a.id, '<their auth user id>' from public.agents a on conflict do nothing;
--
-- One statement, so it runs as a single unit in the SQL editor. Safe to run
-- twice: existing agents, metrics and approvers are left as they are.
-- ============================================================================

with seed(slug, name, department, product, workstream, permission_level, description) as (
  values
    ('prospect-engineer-os', 'Engineer OS prospecting', 'prospecting', 'engineer-os', 'app-dev', 'draft',
      'Finds and qualifies UK trades owner-operators for Engineer OS and books demos for Francesca.'),
    ('prospect-mvp-cricket', 'MVP Cricket prospecting', 'prospecting', 'mvp-cricket', 'mvp-cricket', 'draft',
      'Finds and qualifies ECB-affiliated clubs for MVP Cricket.'),
    ('outreach-before-first-ball', 'Before the First Ball outreach', 'outreach', 'mvp-cricket', 'mvp-cricket', 'draft',
      'Runs the Before the First Ball pre-season email campaign. Every send needs approval.'),
    ('finance-trailhead', 'Finance', 'finance', 'trailhead', null, 'draft',
      'Chases overdue invoices, codes bank lines and closes the month in Books.'),
    ('build-briefs', 'Build and briefs', 'build', 'trailhead', 'app-dev', 'read_only',
      'Writes Claude Code briefs and tracks releases and deploys.'),
    ('research-counterparty', 'Counterparty research', 'research', 'consulting', 'consulting', 'read_only',
      'Due diligence briefs on brands, distributors and partners before Rob engages.')
),
agents_up as (
  insert into public.agents (slug, name, department, product, workstream, permission_level, description)
  select s.slug, s.name, s.department, s.product,
         case when exists (select 1 from public.workstreams w where w.slug = s.workstream) then s.workstream end,
         s.permission_level, s.description
  from seed s
  on conflict (slug) do update set slug = excluded.slug -- no-op, so RETURNING gives existing rows too
  returning id, slug
),
metric_seed(slug, key, label, unit, target, higher_is_better) as (
  values
    -- ASSUMPTION targets, per week
    ('prospect-engineer-os', 'leads_added', 'Leads added', 'count', 50::numeric, true),
    ('prospect-engineer-os', 'qualified_rate', 'Qualified rate', 'percent', 40, true),
    ('prospect-engineer-os', 'demos_booked', 'Demos booked', 'count', 3, true),
    ('prospect-mvp-cricket', 'clubs_added', 'Clubs added', 'count', 30, true),
    ('prospect-mvp-cricket', 'qualified_rate', 'Qualified rate', 'percent', 40, true),
    ('prospect-mvp-cricket', 'conversations_started', 'Conversations started', 'count', 5, true),
    ('outreach-before-first-ball', 'emails_sent', 'Emails sent', 'count', 100, true),
    ('outreach-before-first-ball', 'reply_rate', 'Reply rate', 'percent', 8, true),
    ('outreach-before-first-ball', 'positive_reply_rate', 'Positive reply rate', 'percent', 3, true),
    ('outreach-before-first-ball', 'approval_to_send_hours', 'Approval to send', 'hours', 24, false),
    ('finance-trailhead', 'invoices_overdue', 'Overdue invoices', 'count', 0, false),
    ('finance-trailhead', 'unreconciled_bank_lines', 'Unreconciled bank lines', 'count', 0, false),
    ('finance-trailhead', 'days_to_close_month', 'Days to close month', 'days', 5, false),
    ('build-briefs', 'briefs_written', 'Briefs written', 'count', 5, true),
    ('build-briefs', 'releases_shipped', 'Releases shipped', 'count', 3, true),
    ('build-briefs', 'deploy_failures', 'Deploy failures', 'count', 0, false),
    ('research-counterparty', 'briefs_produced', 'Briefs produced', 'count', 1, true),
    ('research-counterparty', 'hours_to_brief', 'Hours to brief', 'hours', 2, false)
),
metrics_in as (
  insert into public.agent_metrics (agent_id, key, label, unit, target, higher_is_better)
  select a.id, m.key, m.label, m.unit, m.target, m.higher_is_better
  from metric_seed m
  join agents_up a on a.slug = m.slug
  on conflict (agent_id, key) do nothing
  returning id
),
approvers_in as (
  insert into public.agent_approvers (agent_id, user_id)
  select a.id, public.owner_user_id()
  from agents_up a
  where public.owner_user_id() is not null
  on conflict do nothing
  returning agent_id
)
select
  (select count(*) from agents_up) as agents,
  (select count(*) from metrics_in) as metrics_added,
  (select count(*) from approvers_in) as approvers_added;
