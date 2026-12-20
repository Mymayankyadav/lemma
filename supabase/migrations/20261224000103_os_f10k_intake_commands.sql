-- Private intake transactions; only the authorized dispatcher may expose them.
-- No mail body, attachment bytes, credentials or arbitrary action execution.
alter table public.ai_item_state
  add column annotated_lease_id uuid,
  add column annotation_digest bytea,
  add constraint ai_item_state_annotation_receipt check (
    (annotated_lease_id is null) = (annotation_digest is null)
    and (annotation_digest is null or (octet_length(annotation_digest)=32 and state in ('processed','needs_owner','skipped')))
  );

-- Deliberately private: callers cannot use this helper to enumerate another owner.
create function lemma_life.ai_intake_items(p_owner uuid,p_kinds text[])
returns table(item_ref text,kind text,provider text,provider_message_id text,sender text,
  subject text,snippet text,received_at timestamptz,rule_kind text)
language sql stable set search_path = '' as $items$
  select 'mail:'||m.id,'mail',s.kind,substr(m.message_key,7),mm.sender,
    m.subject,m.snippet,m.received_at,lemma_life.classify_triage_mail(a.kind,m.subject,m.snippet)
  from public.life_mail_messages m
  join public.life_sources s on (s.user_id,s.id)=(m.user_id,m.source_id)
  left join public.life_activity_items a on (a.user_id,a.dedupe_key)=(m.user_id,m.dedupe_key)
  left join lemma_life.sync_mail_metadata mm on (mm.user_id,mm.message_id)=(m.user_id,m.id)
  where m.user_id=p_owner and 'mail'=any(p_kinds) and m.expires_at>statement_timestamp()
    and s.enabled and s.kind='gmail' and m.message_key like 'gmail:%'
    and coalesce(a.dismissed,false)=false
    and not exists(select 1 from public.life_row_actions x where (x.user_id,x.target_kind,x.target_id)=(m.user_id,'mail',m.id)
      and (x.action<>'snooze' or x.snoozed_until>statement_timestamp()))
  union all
  select 'capture:'||c.id,'capture',null,null,null,'Quick capture',left(c.body,200),c.created_at,null
  from public.quick_captures c where c.user_id=p_owner and c.status='open' and 'capture'=any(p_kinds)
  union all
  select 'activity:'||a.id,'activity',s.kind,null,null,a.title,left(a.summary,200),a.occurred_at,a.kind
  from public.life_activity_items a
  left join public.life_sources s on (s.user_id,s.id)=(a.user_id,a.source_id)
  where a.user_id=p_owner and 'activity'=any(p_kinds) and a.expires_at>statement_timestamp()
    and not a.dismissed and (a.source_id is null or s.enabled)
    and not exists(select 1 from public.life_row_actions x where (x.user_id,x.target_kind,x.target_id)=(a.user_id,'activity',a.id)
      and (x.action<>'snooze' or x.snoozed_until>statement_timestamp()))
    and not exists(select 1 from public.life_mail_messages m where (m.user_id,m.dedupe_key)=(a.user_id,a.dedupe_key))
$items$;
revoke all on function lemma_life.ai_intake_items(uuid,text[]) from public,anon,authenticated,service_role;

-- Serialize run work for an owner, sharing the pause lock used by start.
-- Run finish locks the run row as well, so it cannot race a lease or annotation.
create function lemma_life.ai_lock_intake_run(p_owner uuid,p_run_id uuid,p_oauth_client uuid default null)
returns public.ai_runs language plpgsql set search_path = '' as $lock$
declare
  r public.ai_runs;
  paused boolean;
begin
  select s.paused into paused from public.ai_processing_settings s where s.user_id=p_owner for update;
  select * into r from public.ai_runs where (user_id,run_id)=(p_owner,p_run_id) for update;
  if not found then raise exception 'Run not found' using errcode='P0002'; end if;
  if r.oauth_client_id is distinct from p_oauth_client then
    raise exception 'Run belongs to another connection' using errcode='42501';
  end if;
  if paused is distinct from false or r.status<>'running' then
    raise exception 'Run is not active' using errcode='22023';
  end if;
  return r;
end
$lock$;
revoke all on function lemma_life.ai_lock_intake_run(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function public.ai_intake_next(p_owner uuid,p_run_id uuid,p_limit integer,p_kinds text[],p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $next$
declare
  r public.ai_runs;
  item record;
  lease uuid;
  until_at timestamptz;
  items jsonb := '[]'::jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','intake.next',true);
    perform set_config('lemma.summary','Lease AI intake items',true);
    raise exception 'Trusted dispatcher required' using errcode='42501';
  end if;
  if p_limit is null or p_limit not between 1 and 50 or p_kinds is null
    or cardinality(p_kinds) not between 1 and 3 or array_position(p_kinds,null) is not null
    or not p_kinds <@ array['mail','capture','activity'] then
    raise exception 'Invalid intake selection' using errcode='22023';
  end if;
  r:=lemma_life.ai_lock_intake_run(p_owner,p_run_id,p_oauth_client);
  perform set_config('lemma.source',r.client,true);
  perform set_config('lemma.tool','intake.next',true);
  perform set_config('lemma.summary','Lease AI intake items',true);
  until_at:=clock_timestamp()+interval '15 minutes';
  for item in
    select i.* from lemma_life.ai_intake_items(p_owner,p_kinds) i
    left join public.ai_item_state st on (st.user_id,st.item_ref)=(p_owner,i.item_ref)
    where st.state is null or st.state='new' or (st.state='leased' and st.lease_until<=clock_timestamp())
    order by i.received_at,i.item_ref limit p_limit
  loop
    lease:=gen_random_uuid();
    insert into public.ai_item_state as st(user_id,item_ref,state,run_id,lease_id,lease_until)
      values(p_owner,item.item_ref,'leased',p_run_id,lease,until_at)
      on conflict (user_id,item_ref) do update set state='leased',run_id=excluded.run_id,
        lease_id=excluded.lease_id,lease_until=excluded.lease_until
      where st.state='new' or (st.state='leased' and st.lease_until<=clock_timestamp());
    if not found then continue; end if;
    insert into public.ai_item_tags(user_id,item_ref,tag_id,source)
      select p_owner,item.item_ref,t.id,'rule' from public.ai_tags t
      where t.user_id=p_owner and t.rule_kind=item.rule_kind
      on conflict (user_id,item_ref,tag_id) do nothing;
    items:=items||jsonb_build_array((to_jsonb(item)-'rule_kind')||jsonb_build_object(
      'lease_id',lease,'lease_until',until_at,'tags',
      (select coalesce(jsonb_agg(to_jsonb(t)-'user_id'-'item_ref' order by t.tag_id),'[]'::jsonb)
        from public.ai_item_tags t where (t.user_id,t.item_ref)=(p_owner,item.item_ref)
          and not t.removed and t.source in ('rule','owner'))));
  end loop;
  return items;
end
$next$;
revoke all on function public.ai_intake_next(uuid,uuid,integer,text[],uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_intake_next(uuid,uuid,integer,text[],uuid) to service_role;

create function public.ai_intake_annotate(p_owner uuid,p_run_id uuid,p_lease_id uuid,p_item_ref text,
  p_tags jsonb,p_summary text,p_state text,p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $annotate$
declare
  r public.ai_runs;
  st public.ai_item_state;
  tag jsonb;
  digest bytea;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','intake.annotate',true);
    perform set_config('lemma.summary','Annotate AI intake item',true);
    raise exception 'Trusted dispatcher required' using errcode='42501';
  end if;
  if p_lease_id is null or p_item_ref is null or p_state is null
    or p_state not in ('processed','needs_owner','skipped') or char_length(p_summary)>200
    or jsonb_typeof(p_tags) is distinct from 'array' then
    raise exception 'Invalid annotation' using errcode='22023';
  end if;
  if jsonb_array_length(p_tags)>50 then raise exception 'Too many tags' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_tags) t group by t->>'tag_id' having count(*)>1) then
    raise exception 'Duplicate tag' using errcode='22023';
  end if;
  digest:=sha256(convert_to(jsonb_build_object('tags',p_tags,'summary',p_summary,'state',p_state)::text,'UTF8'));
  -- Terminal retries may return the same receipt even after finish; they do not write.
  select * into st from public.ai_item_state where (user_id,item_ref)=(p_owner,p_item_ref);
  if st.run_id=p_run_id and st.annotated_lease_id=p_lease_id
    and exists(select 1 from public.ai_runs rr where (rr.user_id,rr.run_id)=(p_owner,p_run_id) and rr.oauth_client_id is not distinct from p_oauth_client) then
    if st.annotation_digest is distinct from digest then
      raise exception 'Annotation already recorded with different input' using errcode='22023';
    end if;
    return jsonb_build_object('item_ref',st.item_ref,'state',st.state,'processed_at',st.processed_at);
  end if;
  r:=lemma_life.ai_lock_intake_run(p_owner,p_run_id,p_oauth_client);
  select * into st from public.ai_item_state where (user_id,item_ref)=(p_owner,p_item_ref) for update;
  if st.run_id=p_run_id and st.annotated_lease_id=p_lease_id then
    if st.annotation_digest is distinct from digest then
      raise exception 'Annotation already recorded with different input' using errcode='22023';
    end if;
    return jsonb_build_object('item_ref',st.item_ref,'state',st.state,'processed_at',st.processed_at);
  end if;
  if not found or st.state<>'leased' or st.run_id is distinct from p_run_id
    or st.lease_id is distinct from p_lease_id or st.lease_until<=clock_timestamp()
    or not exists(select 1 from lemma_life.ai_intake_items(p_owner,array[split_part(p_item_ref,':',1)]) i where i.item_ref=p_item_ref) then
    raise exception 'Item lease is not active' using errcode='22023';
  end if;
  perform set_config('lemma.source',r.client,true);
  perform set_config('lemma.tool','intake.annotate',true);
  perform set_config('lemma.summary','Annotate AI intake item',true);
  for tag in select value from jsonb_array_elements(p_tags) loop
    if jsonb_typeof(tag) is distinct from 'object' or (tag-array['tag_id','confidence','rationale'])<>'{}'::jsonb
      or jsonb_typeof(tag->'tag_id') is distinct from 'string'
      or jsonb_typeof(tag->'confidence') is distinct from 'number'
      or (tag->>'confidence')::numeric not between 0 and 1
      or (tag ? 'rationale' and jsonb_typeof(tag->'rationale') is distinct from 'string')
      or char_length(tag->>'rationale')>140
      or not exists(select 1 from public.ai_tags t where (t.user_id,t.id)=(p_owner,(tag->>'tag_id')::uuid) and t.ai_applies) then
      raise exception 'Invalid AI tag' using errcode='22023';
    end if;
    insert into public.ai_item_tags as t(user_id,item_ref,tag_id,source,confidence,rationale,run_id)
      values(p_owner,p_item_ref,(tag->>'tag_id')::uuid,'ai',(tag->>'confidence')::numeric,tag->>'rationale',p_run_id)
      on conflict (user_id,item_ref,tag_id) do update set source='ai',confidence=excluded.confidence,
        rationale=excluded.rationale,run_id=excluded.run_id
      where t.source='ai';
  end loop;
  update public.ai_item_state set state=p_state,summary=p_summary,processed_at=clock_timestamp(),
    annotated_lease_id=p_lease_id,annotation_digest=digest,lease_id=null,lease_until=null
    where (user_id,item_ref)=(p_owner,p_item_ref) returning * into st;
  return jsonb_build_object('item_ref',st.item_ref,'state',st.state,'processed_at',st.processed_at);
end
$annotate$;
revoke all on function public.ai_intake_annotate(uuid,uuid,uuid,text,jsonb,text,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_intake_annotate(uuid,uuid,uuid,text,jsonb,text,text,uuid) to service_role;

-- An owner's remove is a durable tombstone. Neither rule materialization nor
-- annotation can replace it; adding a tag again is an explicit owner action.
create function public.ai_set_item_tag(p_item_ref text,p_tag_id uuid,p_present boolean)
returns boolean language plpgsql security definer set search_path = '' as $owner_tag$
declare u uuid := lemma_life.first_party_owner();
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','ai_set_item_tag',true);
    perform set_config('lemma.summary','Change owner item tag',true);
  end if;
  if current_setting('role',true) is distinct from 'authenticated' or u is null then
    raise exception 'First-party owner required' using errcode='42501';
  end if;
  if p_present is null or p_item_ref is null or p_tag_id is null
    or not exists(select 1 from public.ai_tags t where (t.user_id,t.id)=(u,p_tag_id))
    or not exists(select 1 from lemma_life.ai_intake_items(u,array[split_part(p_item_ref,':',1)]) i where i.item_ref=p_item_ref) then
    raise exception 'Item or tag not found' using errcode='22023';
  end if;
  insert into public.ai_item_tags(user_id,item_ref,tag_id,source,removed)
    values(u,p_item_ref,p_tag_id,'owner',not p_present)
    on conflict (user_id,item_ref,tag_id) do update set source='owner',removed=excluded.removed,
      confidence=null,rationale=null,run_id=null;
  return p_present;
end
$owner_tag$;
revoke all on function public.ai_set_item_tag(text,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.ai_set_item_tag(text,uuid,boolean) to authenticated;

create function public.ai_watches_update(p_owner uuid,p_run_id uuid,p_watch_id uuid,p_status text,
  p_linked_item_refs text[],p_next_check_hint timestamptz,p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $watch$
declare r public.ai_runs; w public.ai_watches;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    perform set_config('lemma.source','app',true);
    perform set_config('lemma.tool','watches.update',true);
    perform set_config('lemma.summary','Update AI watch status',true);
    raise exception 'Trusted dispatcher required' using errcode='42501';
  end if;
  r:=lemma_life.ai_lock_intake_run(p_owner,p_run_id,p_oauth_client);
  if p_watch_id is null or p_status is null or char_length(p_status)>200
    or p_linked_item_refs is null or cardinality(p_linked_item_refs)>200
    or array_position(p_linked_item_refs,null) is not null
    or (p_next_check_hint is not null and not isfinite(p_next_check_hint))
    or exists(select 1 from unnest(p_linked_item_refs) ref(item_ref)
      where not exists(select 1 from lemma_life.ai_intake_items(p_owner,array[split_part(ref.item_ref,':',1)]) i where i.item_ref=ref.item_ref)) then
    raise exception 'Invalid watch update' using errcode='22023';
  end if;
  perform set_config('lemma.source',r.client,true);
  perform set_config('lemma.tool','watches.update',true);
  perform set_config('lemma.summary','Update AI watch status',true);
  update public.ai_watches set status=p_status,linked_item_refs=p_linked_item_refs,
    last_checked_at=clock_timestamp(),next_check_hint=p_next_check_hint
    where (user_id,id)=(p_owner,p_watch_id) and active returning * into w;
  if not found then raise exception 'Active watch not found' using errcode='P0002'; end if;
  return to_jsonb(w)-'user_id';
end
$watch$;
revoke all on function public.ai_watches_update(uuid,uuid,uuid,text,text[],timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.ai_watches_update(uuid,uuid,uuid,text,text[],timestamptz,uuid) to service_role;
