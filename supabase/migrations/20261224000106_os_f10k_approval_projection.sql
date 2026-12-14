-- Read-only first-party Inbox projection. No policy execution or decision
-- route is implied by inclusion in this view. Existing approval paths retain
-- their independent authorization, version, signature and fingerprint checks.
create function public.ai_proposal_metadata_guard()
returns trigger language plpgsql security invoker set search_path = '' as $guard$
begin
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' and (new.origin_item_ref is not null or new.run_id is not null
      or new.confidence is not null or new.decided_by is not null) then
      raise exception 'AI proposal metadata requires an authorized command' using errcode='42501';
    elsif tg_op='UPDATE' and
      (new.origin_item_ref,new.run_id,new.confidence,new.decided_by) is distinct from
      (old.origin_item_ref,old.run_id,old.confidence,old.decided_by) then
      raise exception 'AI proposal metadata requires an authorized command' using errcode='42501';
    end if;
  end if;
  return new;
end
$guard$;
revoke all on function public.ai_proposal_metadata_guard() from public,anon,authenticated,service_role;
create trigger ai_proposal_metadata_guard before insert or update on public.proposals
  for each row execute function public.ai_proposal_metadata_guard();
create trigger ai_proposal_metadata_guard before insert or update on public.life_proposals
  for each row execute function public.ai_proposal_metadata_guard();
create trigger ai_proposal_metadata_guard before insert or update on public.money_proposals
  for each row execute function public.ai_proposal_metadata_guard();

-- The browser's private ledger must remain private. Project only the existing
-- guarded site-request selection, with the same sensitive-reason redaction
-- as Today. Neither the request fingerprint nor any signed data is exposed.
create function public.ai_browser_approval_rows()
returns table(id uuid,request_id uuid,origin text,access_level text,reason text,
  expires_at timestamptz,created_at timestamptz,on_phone boolean)
language plpgsql stable security definer set search_path = '' as $browser$
declare u uuid:=lemma_life.first_party_owner();
begin
  if current_setting('role',true) is distinct from 'authenticated' or u is null then return; end if;
  return query
    select a.id,a.request_id,a.origin,a.access_level,
      case when nullif(btrim(a.reason),'') is not null and not lemma_life.mcp_sensitive_text(a.reason)
        then a.reason else null end,
      a.expires_at,c.issued_at,a.command_status='claimed'
    from lemma_life.today_reviewable_site_requests(u,null,statement_timestamp()) a
    join public.life_device_commands c on (c.user_id,c.id)=(u,a.id)
    where a.answer is null;
end
$browser$;
revoke all on function public.ai_browser_approval_rows() from public,anon,authenticated,service_role;
grant execute on function public.ai_browser_approval_rows() to authenticated;

-- Request ids include the family: two independently keyed tables may legally
-- contain the same UUID. A decision router must never guess the target family.
create view public.approval_inbox with (security_invoker=true) as
with owner as (select lemma_life.first_party_owner() as id)
select 'study:'||p.id as request_id,'study'::text as family,p.kind,
  left(coalesce(nullif(p.payload->>'title',''),nullif(p.payload->>'front',''),
    initcap(replace(p.kind,'_',' '))),240) as title,
  coalesce(p.reason,'') as summary,p.origin_item_ref,
  case split_part(p.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else 'Study' end as origin_label,
  p.run_id,coalesce(r.client,p.origin) as created_by_client,p.confidence,
  case when p.withdrawn_at is not null and p.status='pending' then 'expired' else p.status end as status,
  false as live,null::timestamptz as expires_at,p.decided_by,null::timestamptz as undo_until,
  p.created_at,
  jsonb_build_object('family','study','kind',p.kind,'id',p.id,'project_id',p.project_id,'payload',p.payload) as preview
from public.proposals p
join owner o on o.id=p.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(p.user_id,p.run_id)
union all
select 'money:'||p.id,'money',p.kind,p.title,p.reason,p.origin_item_ref,
  case split_part(p.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else 'Money' end,
  p.run_id,coalesce(r.client,p.created_by_client),p.confidence,
  case when p.status='accepted' then 'approved'
    when p.status in ('withdrawn','superseded') or (p.status='pending' and p.expires_at<=statement_timestamp()) then 'expired'
    else p.status end,
  false,p.expires_at,p.decided_by,null,p.created_at,
  jsonb_build_object('family','money','kind',p.kind,'id',p.id,'patch',p.patch,'effects',p.effects,'citations',p.citations,
    'version',p.version)
from public.money_proposals p
join owner o on o.id=p.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(p.user_id,p.run_id)
union all
select 'life:'||p.id,'life',p.kind,p.title,left(coalesce(p.payload->>'reason',p.payload->>'summary',''),300),p.origin_item_ref,
  case split_part(p.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else 'Life' end,
  p.run_id,r.client,p.confidence,case when fx.undone_at is not null then 'rejected' else p.status end,false,null,p.decided_by,
  case when fx.undone_at is null and fx.undo_until>statement_timestamp() then fx.undo_until end,p.created_at,
  jsonb_build_object('family','life','kind',p.kind,'id',p.id,'payload',p.payload)
from public.life_proposals p
join owner o on o.id=p.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(p.user_id,p.run_id)
left join public.ai_request_effects fx on (fx.user_id,fx.request_id)=(p.user_id,'life:'||p.id)
union all
-- The new kinds (spending, clarify, tag, watch) live in the additive sidecar, not in the closed kind CHECKs above.
select 'ai:'||a.id,a.family,a.kind,a.title,a.reason,a.origin_item_ref,
  case split_part(a.origin_item_ref,':',1) when 'mail' then 'Mail' when 'capture' then 'Quick capture'
    when 'activity' then 'Activity' else initcap(a.family) end,
  a.run_id,coalesce(r.client,a.created_by_client),a.confidence,
  case when fx.undone_at is not null then 'rejected'
    when a.status='pending' and a.expires_at<=statement_timestamp() then 'expired' else a.status end,
  false,a.expires_at,a.decided_by,
  case when fx.undone_at is null and fx.undo_until>statement_timestamp() then fx.undo_until end,a.created_at,
  jsonb_build_object('family',a.family,'kind',a.kind,'id',a.id,'payload',a.payload,'answer',a.answer)
from public.ai_requests a
join owner o on o.id=a.user_id
left join public.ai_runs r on (r.user_id,r.run_id)=(a.user_id,a.run_id)
left join public.ai_request_effects fx on (fx.user_id,fx.request_id)=(a.user_id,'ai:'||a.id)
union all
select 'access:'||a.id,'access',a.scope,'Access request',a.scope,null,c.label,
  null,null,null,
  case when a.decision='denied' then 'rejected'
    when a.decision='cancelled' or (a.decision='pending' and
      (a.deadline_at<=statement_timestamp() or p.enabled is distinct from true
        or a.generation is distinct from p.generation or c.status<>'active')) then 'expired'
    else a.decision end,
  (a.decision='pending' and a.deadline_at>statement_timestamp() and coalesce(p.enabled,false)
    and a.generation=p.generation and c.status='active'),a.deadline_at,
  case when a.decision in ('approved','denied') then 'owner' else null end,null,a.created_at,
  jsonb_build_object('family','access','kind',a.scope,'id',a.id,'scope',a.scope,
    'client_label',c.label,'requested_seconds',a.requested_seconds)
from public.life_access_requests a
join owner o on o.id=a.user_id
join public.life_clients c on (c.user_id,c.id)=(a.user_id,a.client_id)
left join public.life_policy p on p.user_id=a.user_id
union all
select 'browser:'||b.id,'browser','site_access',b.origin,coalesce(b.reason,''),null,'Browser',null,null,null,
  'pending',true,b.expires_at,null,null,b.created_at,
  jsonb_build_object('family','browser','kind','site_access','id',b.id,'site_request_id',b.request_id,
    'origin',b.origin,'access_level',b.access_level,'reason',b.reason,'on_phone',b.on_phone)
from public.ai_browser_approval_rows() b;
grant select on public.approval_inbox to authenticated;
