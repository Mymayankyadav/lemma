-- Serialise thread writes with membership changes, Stop and session rotation.
-- A sequence is shared by both stores, so pagination never changes on expiry.
create sequence lemma_life.drive_event_cursor;
create table lemma_life.drive_task_events (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 sequence bigint not null default nextval('lemma_life.drive_event_cursor'),
 sender text not null, recipients text[] not null,
 kind text not null check(kind in ('message','question','answer','report','participant','security_status','assessment','handover')),
 body jsonb not null check(jsonb_typeof(body)='object' and body->>'kind'=kind),
 carrier jsonb, carrier_generation integer, carrier_version bigint, carrier_tab uuid,
 tab_ref text, profile text check(profile='personal'),
 created_at timestamptz not null default clock_timestamp(), expires timestamptz not null,
 primary key(task_id,sequence), check((tab_ref is null)=(profile is null))
);
revoke insert, update, delete, truncate on lemma_life.drive_task_events from anon, authenticated;
alter table lemma_life.drive_task_events enable row level security;

-- No direct reads, including by an owner. The device and participant readers
-- check tab liveness and deadlines even between cleanup runs.
create unlogged table lemma_life.drive_task_transient (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 generation integer not null, tab_ref text not null check(tab_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
 category text not null check(category in ('tab','event','request','decision','claim','receipt','case','scope')),
 ref text not null, revision integer not null default 1,
 -- A new row denotes a new tab lifetime, even if the phone reuses a short ref and version.
 instance_id uuid not null default gen_random_uuid(),
 current_tab boolean not null default false check(not current_tab or category='tab'),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 created_at timestamptz not null default clock_timestamp(),
 expires timestamptz not null, primary key(task_id,category,ref,revision)
);
revoke insert, update, delete, truncate on lemma_life.drive_task_transient from anon, authenticated;
alter table lemma_life.drive_task_transient enable row level security;
create unique index drive_current_observation on lemma_life.drive_task_transient(task_id) where current_tab;
create index drive_task_transient_expiry on lemma_life.drive_task_transient(expires);
create index drive_task_transient_tab on lemma_life.drive_task_transient(task_id,tab_ref);

create function lemma_life.drive_live_session(t lemma_life.drive_tasks) returns boolean
language sql stable security definer set search_path='' as $$
 select t.state='active' and t.retention_until>statement_timestamp() and exists(
  select 1 from lemma_life.drive_task_sessions s join public.life_browser_sessions b
   on b.user_id=t.user_id and b.id::text=s.browser_session_ref
  where s.task_id=t.id and s.generation=t.generation and s.ended is null
   and b.mode='drive' and b.state='active' and b.expires_at>statement_timestamp())
$$;
revoke all on function lemma_life.drive_live_session(lemma_life.drive_tasks) from public, anon, authenticated, service_role;

-- Only the trusted device relay supplies snapshots. A null snapshot closes the tab.
create function public.drive_task_tab(p_owner uuid,p_task text,p_generation integer,p_tab text,p_snapshot jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; previous jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_generation is distinct from t.generation or not lemma_life.drive_live_session(t)
 then raise exception 'Drive unavailable' using errcode='42501'; end if;
 select payload into previous from lemma_life.drive_task_transient
 where task_id=t.id and category='tab' and ref=p_tab and expires>clock_timestamp();
 if p_snapshot is null or previous is null or previous->>'profile' is distinct from p_snapshot->>'profile' then
  delete from lemma_life.drive_task_transient where task_id=t.id and tab_ref=p_tab;
 end if;
 if p_snapshot is null then return true; end if;
 if jsonb_typeof(p_snapshot)<>'object' or (p_snapshot->>'profile' in ('private','personal')) is not true
  or (p_snapshot->>'tab_version' ~ '^[1-9][0-9]{0,8}$') is not true
  or (previous->>'tab_version')::int>(p_snapshot->>'tab_version')::int
 then raise exception 'Invalid tab'; end if;
 if p_snapshot?'policy_request' then
  perform lemma_life.drive_classify(t,p_tab,p_snapshot);
 end if;
 -- Non-null observations come only from the phone's guarded current tab.
 -- Closing a tab never promotes a background tab without a new observation.
 update lemma_life.drive_task_transient set current_tab=false
  where task_id=t.id and current_tab and ref<>p_tab;
 insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,current_tab,payload,expires)
 values(t.id,t.generation,p_tab,'tab',p_tab,true,p_snapshot,least(t.retention_until,clock_timestamp()+interval '30 minutes'))
 on conflict(task_id,category,ref,revision) do update set current_tab=true,payload=excluded.payload,expires=excluded.expires;
 return true;
end
$$;
revoke all on function public.drive_task_tab(uuid,text,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.drive_task_tab(uuid,text,integer,text,jsonb) to service_role;

create function lemma_life.drive_clear_session() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 delete from lemma_life.drive_task_transient where task_id=new.id;
 return new;
end
$$;
revoke all on function lemma_life.drive_clear_session() from public,anon,authenticated,service_role;
create trigger drive_clear_session after update of generation on lemma_life.drive_tasks
 for each row when (new.generation<>old.generation) execute function lemma_life.drive_clear_session();

create function lemma_life.drive_sweep_transient() returns bigint
language plpgsql security definer set search_path='' as $$
declare removed bigint;
begin
 delete from lemma_life.drive_task_transient x where x.expires<=clock_timestamp()
 or not exists(select 1 from lemma_life.drive_tasks t
  join lemma_life.drive_task_transient tab on tab.task_id=t.id and tab.generation=t.generation and tab.category='tab'
   and tab.tab_ref=x.tab_ref and tab.expires>clock_timestamp()
  where t.id=x.task_id and t.generation=x.generation and lemma_life.drive_live_session(t));
 get diagnostics removed=row_count;
 return removed;
end
$$;
revoke all on function lemma_life.drive_sweep_transient() from public,anon,authenticated;
grant execute on function lemma_life.drive_sweep_transient() to service_role;
do $schedule$
begin
 if to_regclass('cron.job') is not null then
  perform cron.schedule('lemma-drive-transient','*/5 * * * *','select lemma_life.drive_sweep_transient()');
 end if;
end $schedule$;

create view lemma_life.drive_event_feed with (security_invoker=true) as
 select task_id,sequence,sender,recipients,kind,body,tab_ref,profile,created_at,expires,carrier
 from lemma_life.drive_task_events e where expires>clock_timestamp()
 -- Keep Personal history in its own store, but never deliver an earlier
 -- document's question to a replacement tab reusing this short tab ref.
 and (e.carrier_generation is null or exists(
  select 1 from lemma_life.drive_tasks task join lemma_life.drive_task_transient tab
   on tab.task_id=task.id and tab.generation=task.generation and tab.category='tab'
  where task.id=e.task_id and task.generation=e.carrier_generation and lemma_life.drive_live_session(task)
   and tab.ref=e.tab_ref and tab.instance_id=e.carrier_tab and tab.payload->>'profile'='personal' and tab.expires>clock_timestamp()
   and (tab.payload->>'tab_version')::bigint=e.carrier_version))
 union all
 select x.task_id,x.ref::bigint,x.payload->>'sender',array(select jsonb_array_elements_text(x.payload->'recipients')),
 x.payload#>>'{body,kind}',x.payload->'body',x.tab_ref,'private',x.created_at,x.expires,x.payload->'carrier'
 from lemma_life.drive_task_transient x join lemma_life.drive_tasks t on t.id=x.task_id
 where x.category='event' and x.expires>clock_timestamp() and x.generation=t.generation and lemma_life.drive_live_session(t)
 and exists(select 1 from lemma_life.drive_task_transient tab where tab.task_id=t.id and tab.category='tab'
  and tab.ref=x.tab_ref and tab.expires>clock_timestamp() and tab.payload->>'profile'='private'
  and (x.payload#>>'{body,kind}' not in ('question','answer')
   or x.payload->>'carrier_version'=tab.payload->>'tab_version'));

-- Empty recipients means task-wide for non-workers. A worker's own messages
-- always belong to that worker's job and cannot be routed to another worker.
create function public.drive_task_events_read(p_owner uuid,p_task text,p_client uuid,p_after bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_client is not null then
  actor:=lemma_life.drive_task_actor(t.id,p_client);
  -- Security receives cases only through the dedicated review channel.
  if actor.role='security' then return '[]'::jsonb; end if;
 end if;
 return (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'task',t.ref,'sequence',sequence,'from',sender,'to',recipients,'kind',kind,'body',body,
  'tab_ref',tab_ref,'profile',profile,'transient',coalesce(profile='private',false),
  'created_at',created_at,'expires',expires,
  'carrier',case when p_client is null or kind='answer' then carrier end)) order by sequence),'[]'::jsonb)
 from (select * from lemma_life.drive_event_feed e where task_id=t.id and sequence>p_after
  and (p_client is not null or kind<>'question' or (
   exists(select 1 from lemma_life.drive_task_participants a where a.task_id=t.id and a.ref=e.sender and a.state='active')
   and not exists(select 1 from lemma_life.drive_event_feed answer where answer.task_id=t.id and answer.kind='answer'
    and answer.body->>'answer_to'=e.body->>'id')))
  and (p_client is null or actor.ref=any(recipients) or actor.ref=sender
   or (cardinality(recipients)=0 and actor.role<>'worker'))
  order by sequence limit 100) visible);
end
$$;
revoke all on function public.drive_task_events_read(uuid,text,uuid,bigint) from public,anon,authenticated;
grant execute on function public.drive_task_events_read(uuid,text,uuid,bigint) to service_role;

create function public.drive_task_event_post(p_owner uuid,p_task text,p_client uuid,p_body jsonb,
 p_mentions text[],p_tab text,p_profile text,p_generation integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; question record;
 targets text[]:='{}'; candidates text[]; mention text; source text:='owner';
 seq bigint; deadline timestamptz; k text:=p_body->>'kind'; snapshot jsonb; tab_instance uuid; delivery jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 -- Part M delivers one ask_owner step to the Owner. A Drive worker
 -- has no authority over Main's attachment. Use the task's signed
 -- phone feed and keep its delivery in the same store as the event.
 if k='ask_owner' then
  if (p_body->>'tab_ref') is distinct from p_tab or
   p_body-array['kind','id','question','choices','allow_text','expires_in','tab_ref']<>'{}' or
   not (p_body ?& array['id','question','choices','allow_text','expires_in']) or
   jsonb_typeof(p_body->'choices')<>'array' or jsonb_typeof(p_body->'allow_text')<>'boolean' or
   jsonb_typeof(p_body->'question')<>'string' or btrim(p_body->>'question')='' or
   (p_body->>'id')::uuid::text is distinct from (p_body->>'id') or p_body->>'id' is null
  then raise exception 'Invalid Companion question'; end if;
  delivery:=jsonb_build_object('kind','waiting_for_owner','payload',p_body);
  k:='question';
  p_body:=(p_body-'tab_ref')||jsonb_build_object('kind',k);
 elsif k='question' then
  raise exception 'Expected Companion step';
 end if;
 if p_client is not null then
  actor:=lemma_life.drive_task_actor(t.id,p_client);
  source:=actor.ref;
  if actor.role='security' or k not in ('message','question','report','handover')
   or (k='handover' and actor.role<>'main') then raise exception 'Not allowed' using errcode='42501'; end if;
 end if;
 if k is null or k not in ('message','question','answer','report','participant','security_status','assessment','handover')
 or p_mentions is null or cardinality(p_mentions)>32 then raise exception 'Invalid event'; end if;
 deadline:=t.retention_until;
 if p_tab is not null then
  if p_generation is distinct from t.generation or not lemma_life.drive_live_session(t) then raise exception 'Stale session'; end if;
  select payload,instance_id into snapshot,tab_instance from lemma_life.drive_task_transient where task_id=t.id and category='tab'
   and ref=p_tab and generation=p_generation and expires>clock_timestamp();
  if not found or snapshot->>'profile' is distinct from p_profile then raise exception 'Stale tab'; end if;
 elsif p_profile is not null or p_generation is not null then raise exception 'Missing tab';
 end if;
 foreach mention in array p_mentions loop
  select array_agg(m.ref) into candidates from lemma_life.drive_task_participants m where m.task_id=t.id
   and m.state='active' and (m.ref=mention or m.display_name=mention or m.role=mention);
  if cardinality(candidates) is distinct from 1 or exists(select 1 from lemma_life.drive_task_participants m
    where m.ref=candidates[1] and (m.role='security' or (actor.role='worker' and m.id<>actor.reports_to)))
  then raise exception 'Choose one active participant' using errcode='42501'; end if;
  if not candidates[1]=any(targets) then targets:=array_append(targets,candidates[1]); end if;
 end loop;
 if actor.role='worker' and cardinality(targets)=0 then
  targets:=array(select ref from lemma_life.drive_task_participants where id=actor.reports_to and state='active');
  if cardinality(targets)=0 then raise exception 'Worker manager unavailable'; end if;
 end if;
 if k='question' then
  if p_client is null or cardinality(p_mentions)>0 or char_length(p_body->>'question') not between 1 and 200
   or (p_body->>'expires_in')::integer not between 1 and 1800 or jsonb_array_length(p_body->'choices')>3
   or (jsonb_array_length(p_body->'choices')=0 and not (p_body->>'allow_text')::boolean)
   or exists(select 1 from lemma_life.drive_event_feed where task_id=t.id and kind='question' and body->>'id'=p_body->>'id')
   or exists(select 1 from lemma_life.drive_task_events where task_id=t.id and kind='question' and body->>'id'=p_body->>'id')
  then raise exception 'Invalid question'; end if;
  targets:=array['owner'];
  deadline:=least(deadline,clock_timestamp()+make_interval(secs=>(p_body->>'expires_in')::int));
 elsif k='answer' then
  select * into question from lemma_life.drive_event_feed where task_id=t.id and kind='question'
   and body->>'id'=p_body->>'answer_to';
  if not found or p_client is not null or question.tab_ref is distinct from p_tab or question.profile is distinct from p_profile
   or question.carrier->>'kind' is distinct from 'waiting_for_owner'
   or question.carrier#>>'{payload,id}' is distinct from p_body->>'answer_to'
   or not exists(select 1 from lemma_life.drive_task_participants a where a.task_id=t.id and a.ref=question.sender and a.state='active')
   or (cardinality(targets)>0 and targets<>array[question.sender])
   or (not (question.body->>'allow_text')::boolean and not exists(select 1 from jsonb_array_elements(question.body->'choices') c where c->>'label'=p_body->>'text'))
   or exists(select 1 from lemma_life.drive_event_feed where task_id=t.id and kind='answer' and body->>'answer_to'=p_body->>'answer_to')
  then raise exception 'Question unavailable'; end if;
  targets:=array[question.sender];
  delivery:=jsonb_build_object('kind','owner_message','payload',
   jsonb_build_object('text',p_body->>'text','answer_to',p_body->>'answer_to','capture_ids','[]'::jsonb));
 end if;
 seq:=nextval('lemma_life.drive_event_cursor');
 if p_profile='private' then
  deadline:=least(deadline,clock_timestamp()+interval '30 minutes');
  insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,payload,expires)
   values(t.id,t.generation,p_tab,'event',seq::text,jsonb_build_object('sender',source,'recipients',targets,'body',p_body,
    'carrier',delivery,'carrier_version',snapshot->'tab_version'),deadline);
 else
  insert into lemma_life.drive_task_events(task_id,sequence,sender,recipients,kind,body,tab_ref,profile,expires,carrier,
    carrier_generation,carrier_version,carrier_tab)
   values(t.id,seq,source,targets,k,p_body,p_tab,p_profile,deadline,delivery,
    case when delivery is not null then p_generation end,
    case when delivery is not null then (snapshot->>'tab_version')::bigint end,
    case when delivery is not null then tab_instance end);
 end if;
 return jsonb_build_object('task',t.ref,'sequence',seq,'from',source,'to',targets,'kind',k,'body',p_body,
  'tab_ref',p_tab,'profile',p_profile,'transient',coalesce(p_profile='private',false),'expires',deadline);
end
$$;
revoke all on function public.drive_task_event_post(uuid,text,uuid,jsonb,text[],text,text,integer) from public,anon,authenticated;
grant execute on function public.drive_task_event_post(uuid,text,uuid,jsonb,text[],text,text,integer) to service_role;
