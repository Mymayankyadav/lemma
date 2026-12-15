-- OS-F10K: nullable provenance metadata keeps every existing proposal valid.
-- Metadata is not an authorization decision. Future decision writers must
-- derive decided_by themselves, and must verify origin_item_ref belongs to user_id.
alter table public.proposals
  add column origin_item_ref text check (origin_item_ref ~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  add column run_id uuid,
  add column confidence numeric check (confidence between 0 and 1),
  add column decided_by text check (decided_by in ('owner','ai_on_request') or decided_by ~ '^policy:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  add constraint proposals_ai_run_owner_fkey foreign key (user_id,run_id) references public.ai_runs(user_id,run_id) on delete set null (run_id);
create index proposals_ai_origin on public.proposals(user_id,origin_item_ref) where origin_item_ref is not null;

alter table public.life_proposals
  add column origin_item_ref text check (origin_item_ref ~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  add column run_id uuid,
  add column confidence numeric check (confidence between 0 and 1),
  add column decided_by text check (decided_by in ('owner','ai_on_request') or decided_by ~ '^policy:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  add constraint life_proposals_ai_run_owner_fkey foreign key (user_id,run_id) references public.ai_runs(user_id,run_id) on delete set null (run_id);
create index life_proposals_ai_origin on public.life_proposals(user_id,origin_item_ref) where origin_item_ref is not null;

alter table public.money_proposals
  add column origin_item_ref text check (origin_item_ref ~ '^(mail|capture|activity):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  add column run_id uuid,
  add column confidence numeric check (confidence between 0 and 1),
  add column decided_by text check (decided_by in ('owner','ai_on_request') or decided_by ~ '^policy:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  add constraint money_proposals_ai_run_owner_fkey foreign key (user_id,run_id) references public.ai_runs(user_id,run_id) on delete set null (run_id);
create index money_proposals_ai_origin on public.money_proposals(user_id,origin_item_ref) where origin_item_ref is not null;

-- IDs are opaque until the unified inbox resolver validates family and owner.
alter table public.quick_captures
  add column proposal_ids uuid[] not null default '{}' check (cardinality(proposal_ids) <= 100 and array_position(proposal_ids,null) is null);
