-- ============================================================================
-- Link retainers to the engagement (commercials) and project (delivery) they
-- bill for, and let a quote carry its engagement so an accepted proposal
-- hands both links to the retainer it creates.
--
-- engagement -> project (projects.engagement_id, already there)
-- engagement -> retainer (retainers.engagement_id, new)
-- project    -> retainer (retainers.project_id, new, optional)
-- quote      -> engagement (quotes.engagement_id, new) and project (already there)
--
-- Retainer invoices then carry the engagement too, so they show on its page.
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table public.retainers add column if not exists engagement_id uuid references public.engagements(id) on delete set null;
alter table public.retainers add column if not exists project_id uuid references public.projects(id) on delete set null;
alter table public.quotes add column if not exists engagement_id uuid references public.engagements(id) on delete set null;

create index if not exists idx_retainers_engagement on public.retainers(engagement_id) where engagement_id is not null;
create index if not exists idx_retainers_project on public.retainers(project_id) where project_id is not null;
create index if not exists idx_quotes_engagement on public.quotes(engagement_id) where engagement_id is not null;

-- A quote already on a project under an engagement takes that engagement.
update public.quotes q
   set engagement_id = p.engagement_id
  from public.projects p
 where q.project_id = p.id
   and q.engagement_id is null
   and p.engagement_id is not null;

-- Retainer invoices already raised pick up their retainer's engagement.
update public.invoices i
   set engagement_id = r.engagement_id
  from public.retainers r
 where i.retainer_id = r.id
   and i.engagement_id is null
   and r.engagement_id is not null;

notify pgrst, 'reload schema';
