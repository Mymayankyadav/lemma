-- OS-F10K: private service transactions for the run lifecycle. The MCP
-- transport must authorize the owner and required Life grants before calling
-- either RPC. No connector access or automatic decisions are enabled here.
create function public.ai_runs_start(p_owner uuid,p_client text,p_trigger text,p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $start$
declare
  run public.ai_runs;
  previous_cursor text;
  paused boolean;
  seeded_at timestamptz;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    perform pg_catalog.set_config('lemma.source','app',true);
    perform pg_catalog.set_config('lemma.tool','runs.start',true);
    perform pg_catalog.set_config('lemma.summary','Start AI intake run',true);
    raise exception 'Trusted dispatcher required' using errcode='42501';
  end if;
  if p_owner is null or p_client is null or p_client not in ('claude','chatgpt','other')
    or p_trigger is null or p_trigger not in ('schedule','manual') then
    raise exception 'Invalid run' using errcode='22023';
  end if;
  -- Share a lock with Settings; a start which follows a committed pause must
  -- see it. Do not create a run or seed anything when paused.
  insert into public.ai_processing_settings(user_id) values (p_owner) on conflict (user_id) do nothing;
  select s.paused,s.defaults_seeded_at into strict paused,seeded_at from public.ai_processing_settings s where s.user_id=p_owner for update;
  if paused then return pg_catalog.jsonb_build_object('status','paused'); end if;
  perform pg_catalog.set_config('lemma.source',p_client,true);
  perform pg_catalog.set_config('lemma.tool','runs.start',true);
  perform pg_catalog.set_config('lemma.summary','Start AI intake run',true);

  -- Seed once, including when the owner subsequently renames a tag or removes a policy.
  if seeded_at is null then
  insert into public.ai_tags(user_id,name,description,color,rule_kind)
    values (p_owner,'Seminar','Seminar, talk or lecture announcements','grey','seminar'),
      (p_owner,'Deadline','Messages with a deadline or due date','grey','deadline'),
      (p_owner,'Delivery','Delivery updates','grey','delivery'),
      (p_owner,'Order','Order and purchase confirmations','grey','order')
    on conflict (user_id,lower(btrim(name))) do update set rule_kind=excluded.rule_kind
      where ai_tags.rule_kind is null;
  -- Default policy rows are configuration only. A future proposal writer
  -- must still enforce all evidence, confidence and undo exclusions.
  insert into public.approval_policies(user_id,family,kind,origin,mode,created_from)
    values (p_owner,'life','tag','*','auto','settings'),
      (p_owner,'money','categorise','*','auto','settings'),
      (p_owner,'life','task','mail','auto','settings'),
      (p_owner,'money','spending','*','auto','settings')
    on conflict (user_id,family,kind,origin,tag_id) do nothing;
    update public.ai_processing_settings s set defaults_seeded_at=statement_timestamp() where s.user_id=p_owner;
  end if;
  select r.cursor into previous_cursor from public.ai_runs r where r.user_id=p_owner
    and r.status='completed' order by r.finished_at desc,r.run_id desc limit 1;
  insert into public.ai_runs(user_id,client,trigger,cursor,oauth_client_id)
    values(p_owner,p_client,p_trigger,previous_cursor,p_oauth_client) returning * into run;
  return pg_catalog.jsonb_build_object(
    'status','running','run_id',run.run_id,'cursor',run.cursor,
    'tags',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t)-'user_id' order by t.name,t.id),'[]'::jsonb)
      from public.ai_tags t where t.user_id=p_owner),
    'watches',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(w)-'user_id' order by w.id),'[]'::jsonb)
      from public.ai_watches w where w.user_id=p_owner and w.active),
    'approval_policies',(select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p)-'user_id' order by p.id),'[]'::jsonb)
      from public.approval_policies p where p.user_id=p_owner and (p.expires_at is null or p.expires_at>statement_timestamp()))
  );
end
$start$;
revoke all on function public.ai_runs_start(uuid,text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.ai_runs_start(uuid,text,text,uuid) to service_role;

create function public.ai_runs_finish(p_owner uuid,p_run_id uuid,p_cursor text,p_counts jsonb,p_status text,p_error text default null,
  p_oauth_client uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $finish$
declare
  run public.ai_runs;
  seen_count integer;
  tagged_count integer;
  proposed_count integer;
  auto_count integer;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    perform pg_catalog.set_config('lemma.source','app',true);
    perform pg_catalog.set_config('lemma.tool','runs.finish',true);
    perform pg_catalog.set_config('lemma.summary','Finish AI intake run',true);
    raise exception 'Trusted dispatcher required' using errcode='42501';
  end if;
  if p_owner is null or p_run_id is null or p_status is null or p_status not in ('completed','failed','cancelled')
    or char_length(p_cursor)>2048 or char_length(p_error)>500
    or pg_catalog.jsonb_typeof(p_counts) is distinct from 'object'
    or (p_counts-array['seen','tagged','proposed','auto_applied'])<>'{}'::jsonb
    or not (p_counts ?& array['seen','tagged','proposed','auto_applied'])
    or exists(select 1 from pg_catalog.jsonb_each(p_counts) e where pg_catalog.jsonb_typeof(e.value)<>'number'
       or e.value::text !~ '^[0-9]{1,9}$') then
    raise exception 'Invalid run result' using errcode='22023';
  end if;
  seen_count:=(p_counts->>'seen')::integer;
  tagged_count:=(p_counts->>'tagged')::integer;
  proposed_count:=(p_counts->>'proposed')::integer;
  auto_count:=(p_counts->>'auto_applied')::integer;
  if auto_count>proposed_count then raise exception 'Invalid run counts' using errcode='22023'; end if;
  select * into run from public.ai_runs where user_id=p_owner and run_id=p_run_id for update;
  if not found then raise exception 'Run not found' using errcode='P0002'; end if;
  if run.oauth_client_id is distinct from p_oauth_client then
    raise exception 'Run belongs to another connection' using errcode='42501';
  end if;
  perform pg_catalog.set_config('lemma.source',run.client,true);
  perform pg_catalog.set_config('lemma.tool','runs.finish',true);
  perform pg_catalog.set_config('lemma.summary','Finish AI intake run',true);
  if run.status<>'running' then
    if (run.status,run.cursor,run.seen,run.tagged,run.proposed,run.auto_applied,run.error)
      is distinct from (p_status,p_cursor,seen_count,tagged_count,proposed_count,auto_count,p_error) then
      raise exception 'Run already finished with different result' using errcode='22023';
    end if;
    return pg_catalog.to_jsonb(run)-'user_id';
  end if;
  update public.ai_runs r set finished_at=greatest(pg_catalog.clock_timestamp(),run.started_at),
    cursor=p_cursor,seen=seen_count,tagged=tagged_count,proposed=proposed_count,auto_applied=auto_count,status=p_status,error=p_error
    where r.user_id=p_owner and r.run_id=p_run_id returning * into run;
  return pg_catalog.to_jsonb(run)-'user_id';
end
$finish$;
revoke all on function public.ai_runs_finish(uuid,uuid,text,jsonb,text,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.ai_runs_finish(uuid,uuid,text,jsonb,text,text,uuid) to service_role;
