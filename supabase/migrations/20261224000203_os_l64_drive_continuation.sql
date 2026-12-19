-- Preserve the published event, decision and Security migrations.
-- The lifetime UUID changes only when a new observation row is inserted.
-- A prior carrier with no lifetime cannot authorize delivery to a reused tab.
alter table lemma_life.drive_task_events add column carrier_tab uuid;
alter table lemma_life.drive_task_transient add column instance_id uuid not null default gen_random_uuid();

create or replace view lemma_life.drive_event_feed with (security_invoker=true) as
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

create or replace function public.drive_task_event_post(p_owner uuid,p_task text,p_client uuid,p_body jsonb,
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

-- Never persist a Private origin in a grant or the audit. A grant's durable
-- resource is a session UUID. The origin is held in that tab's transient
-- state and dies on close, profile change, rotation, Stop or crash.
-- Return the oldest matching live authorization so a pending operation
-- can bind to this specific grant. A fresh grant cannot stand in for it.
create function lemma_life.drive_site_scope_ref(t lemma_life.drive_tasks,p_actor uuid,p_session uuid,p_site text)
returns text language sql security definer set search_path='' as $$
 select g.ref from lemma_life.drive_task_sessions s
  join public.life_browser_sessions b on b.user_id=t.user_id and b.id::text=s.browser_session_ref
   and b.state='active' and b.mode='drive' and b.ended_at is null and b.expires_at>clock_timestamp()
  join public.life_policy policy on policy.user_id=t.user_id and policy.enabled and policy.generation=b.generation
  join public.life_device_keys k on k.id=b.device_key_id and k.user_id=t.user_id
   and k.app_device_id=b.device_id and k.purpose='device' and k.revoked_at is null
  join lemma_life.drive_task_participants m on m.task_id=s.task_id and m.state='active' and m.id=p_actor
  join public.life_clients c on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
  join lemma_life.drive_task_grants g on g.task_id=s.task_id and g.participant_id=m.id and g.resource='site'
   and g.resource_ref=s.browser_session_ref and g.access='read_page' and g.generation=s.generation
   and g.revoked is null and g.expires>clock_timestamp()
  join lemma_life.drive_task_transient scope on scope.task_id=s.task_id and scope.category='scope'
   and scope.ref=g.ref and scope.generation=s.generation and scope.expires>clock_timestamp()
  join lemma_life.drive_task_transient tab on tab.task_id=s.task_id and tab.category='tab'
   and tab.current_tab and tab.generation=s.generation and tab.tab_ref=scope.tab_ref and tab.expires>clock_timestamp()
  where s.task_id=t.id and s.generation=t.generation and s.browser_session_ref=p_session::text
   and s.owner_signed and s.ended is null and scope.payload->>'site'=p_site and tab.payload->>'site'=p_site
   and lemma_life.drive_live_session(t)
  order by scope.created_at,g.ref limit 1
$$;
revoke all on function lemma_life.drive_site_scope_ref(lemma_life.drive_tasks,uuid,uuid,text)
 from public,anon,authenticated,service_role;

create or replace function lemma_life.drive_site_scope_live(t lemma_life.drive_tasks,p_actor uuid,p_session uuid,p_site text)
returns boolean language sql security definer set search_path='' as $$
 select lemma_life.drive_site_scope_ref(t,p_actor,p_session,p_site) is not null
$$;

-- The phone attests the target and the twelve adverse facts. The service
-- derives the transfer from that exact profile and operation. Saving or
-- adding Private content to a durable workspace is itself a transfer.
create function lemma_life.drive_private_transfer(r lemma_life.drive_requests_all)
returns boolean language sql immutable set search_path='' as $$
 select r.binding->>'profile'='private' and r.effect in ('send','save','add','export')
$$;
revoke all on function lemma_life.drive_private_transfer(lemma_life.drive_requests_all) from public,anon,authenticated,service_role;

-- After the transient case has gone, recheck the accepted outcome for
-- this exact operation. Its digest includes the revision and all bindings.
create function lemma_life.drive_security_satisfied(t lemma_life.drive_tasks,r lemma_life.drive_requests_all)
returns boolean language sql security definer set search_path='' as $$
 select exists(
  select 1 from lemma_life.drive_security_nominations n
  join lemma_life.drive_security_appointments a using(task_id,epoch)
  join lemma_life.drive_security_cases k using(task_id,epoch)
  join lemma_life.drive_security_claims x using(task_id,epoch,revision)
  join lemma_life.drive_security_audit log on log.task_id=n.task_id and log.epoch=n.epoch
   and log.actor_ref=n.candidate and log.receipt_ref=x.receipt_ref and log.goal_revision=t.goal_revision
   and log.rule_version=1 and log.decision='no_objection'
  join lemma_life.drive_task_participants p on p.task_id=t.id and p.ref=n.candidate
   and p.principal=n.principal::text and p.role='security' and p.state='closed'
  join public.life_clients l on l.user_id=t.user_id and l.oauth_client_id=n.principal and l.status='active'
  where n.task_id=t.id and r.task_id=t.id and n.generation=t.generation and n.goal_revision=t.goal_revision
   and n.binding_hash=lemma_life.drive_security_hash(to_jsonb(r.digest)) and n.purpose=r.effect
   and (not lemma_life.drive_private_transfer(r) or n.trigger_reason='private_transfer')
   and n.state='ended' and a.state='ended' and k.state='ended' and a.participant=n.candidate
   and a.principal=n.principal and x.principal=n.principal)
$$;
revoke all on function lemma_life.drive_security_satisfied(lemma_life.drive_tasks,lemma_life.drive_requests_all)
 from public,anon,authenticated,service_role;

-- One gate for decisions, execution, byte release and Inbox projection.
-- A signed retry never removes a hold or supplies the accepted assessment.
create function lemma_life.drive_review_allows(t lemma_life.drive_tasks,r lemma_life.drive_requests_all)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if r.review='unneeded' then return lemma_life.drive_private_transfer(r) is false; end if;
 if r.review is distinct from 'satisfied' then return false; end if;
 return lemma_life.drive_security_satisfied(t,r);
end
$$;
revoke all on function lemma_life.drive_review_allows(lemma_life.drive_tasks,lemma_life.drive_requests_all)
 from public,anon,authenticated,service_role;

create or replace function lemma_life.drive_classify(t lemma_life.drive_tasks,p_tab text,x jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r lemma_life.drive_requests_all; proof jsonb:=x->'policy_request';
begin
 select * into r from lemma_life.drive_requests_all
  where task_id=t.id and ref=proof->>'ref' order by revision desc limit 1;
 if not found or r.state not in ('classifying','waiting','approved','claimed')
  or r.expires<=clock_timestamp() or jsonb_typeof(x->'policy_facts') is distinct from 'array'
  or proof is distinct from jsonb_build_object('ref',r.ref,'revision',r.revision,'digest',r.digest)
  or r.binding->>'tab_ref' is distinct from p_tab
  or not x @> (r.binding-array['tab_ref','generation','file_ref','file_version'])
  or lemma_life.drive_proposal_live(t,r.actor,r.binding) is not true
 then raise exception 'Classification target changed' using errcode='42501'; end if;
 if r.state='classifying' then
  if x->'policy_facts'<>'[]'::jsonb then
   perform lemma_life.drive_request_state(r,'stale');
  elsif lemma_life.drive_private_transfer(r) then
   perform lemma_life.drive_request_state(r,'waiting','held');
  else
   perform lemma_life.drive_request_state(r,'waiting');
  end if;
 end if;
end
$$;

create or replace function lemma_life.drive_invalidate_requests() returns trigger
language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; r lemma_life.drive_requests_all;
begin
 if tg_table_name='drive_task_transient' then
  if coalesce(new.category,old.category)<>'tab' then return null; end if;
 end if;
 if tg_table_name='drive_tasks' then t:=new;
 else select * into t from lemma_life.drive_tasks where id=coalesce(new.task_id,old.task_id);
 end if;
 -- Losing a binding while classification is pending also retires the
 -- proposal. A new tab or a fresh grant must never resurrect it.
 for r in select * from lemma_life.drive_requests_all where task_id=t.id and state in ('classifying','waiting','approved') loop
  if (case when r.state='classifying' then lemma_life.drive_proposal_live(t,r.actor,r.binding)
           else lemma_life.drive_request_live(t,r) end) is not true then
   perform lemma_life.drive_request_state(r,case when t.state in ('paused','closed') then 'cancelled' else 'stale' end);
  end if;
 end loop;
 return null;
end
$$;

create or replace function lemma_life.drive_execution_live(t lemma_life.drive_tasks,r lemma_life.drive_requests_all,phone uuid,sid uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare verified uuid; approval text;
begin
 if r.expires<=clock_timestamp() or lemma_life.drive_review_allows(t,r) is not true
  or lemma_life.drive_request_live(t,r) is not true
  or r.artifact is distinct from lemma_life.drive_artifact(t,r.binding) then return false; end if;
 if r.binding->>'profile'='private' then
  select (x.payload->>'enrollment_id')::uuid,x.payload->>'approval_key_id' into verified,approval
   from lemma_life.drive_task_transient x where x.task_id=t.id and x.category='decision'
    and x.ref=r.ref and x.revision=r.revision and x.generation=t.generation and x.expires>clock_timestamp()
    and x.payload->>'outcome'='approved' and x.payload->>'device_id'=phone::text;
 else
  select d.enrollment_id,d.approval_key_id into verified,approval from lemma_life.drive_task_decisions d
   where d.task_id=t.id and d.ref=r.ref and d.revision=r.revision and d.outcome='approved'
    and d.device_id=phone and d.digest=r.digest;
 end if;
 return verified is not null and approval is not null
  and public.drive_device_authority(t.user_id,sid,phone,verified)->>'keyId' is not distinct from approval;
end
$$;

create or replace function lemma_life.drive_record_action(t lemma_life.drive_tasks,r lemma_life.drive_requests_all,
 p_device uuid,s jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare action text:=s->>'action'; decision jsonb; receipt jsonb; ticket jsonb;
 transient boolean:=r.binding->>'profile'='private'; outcome text; category text; item jsonb; next_state text;
begin
 if r.ref is null or r.revision is distinct from (s->>'revision')::int or r.digest is distinct from s->>'digest'
  or t.generation is distinct from (s->>'generation')::int or r.state in ('stale','cancelled','replaced','expired')
  or not exists(select 1 from lemma_life.drive_task_sessions ds join public.life_browser_sessions b
   on b.id::text=ds.browser_session_ref and b.user_id=t.user_id
   where ds.task_id=t.id and ds.generation=t.generation and ds.ended is null and b.device_id=p_device)
 then raise exception 'Stale request' using errcode='42501'; end if;
 if transient then
  select payload into decision from lemma_life.drive_task_transient x
   where x.task_id=t.id and x.ref=r.ref and x.revision=r.revision and x.category='decision';
  select payload into ticket from lemma_life.drive_task_transient x
   where x.task_id=t.id and x.ref=r.ref and x.revision=r.revision and x.category='claim';
  select payload into receipt from lemma_life.drive_task_transient x
   where x.task_id=t.id and x.ref=r.ref and x.revision=r.revision and x.category='receipt';
 else
  select jsonb_build_object('outcome',d.outcome,'statement_id',d.statement_id,'device_id',d.device_id) into decision
   from lemma_life.drive_task_decisions d where d.task_id=t.id and d.ref=r.ref and d.revision=r.revision;
  select jsonb_build_object('claim',c.claim,'device_id',c.device_id,'released',c.released) into ticket from lemma_life.drive_task_claims c
   where c.task_id=t.id and c.ref=r.ref and c.revision=r.revision;
  select jsonb_build_object('claim',x.claim,'outcome',x.outcome) into receipt from lemma_life.drive_task_receipts x
   where x.claim=(ticket->>'claim')::uuid;
 end if;
 if action in ('approve','deny','claim') then
  if r.expires<=clock_timestamp() or lemma_life.drive_request_live(t,r) is not true
    or r.artifact is distinct from lemma_life.drive_artifact(t,r.binding) then
   raise exception 'Target changed' using errcode='42501'; end if;
  if action<>'claim' and decision is not null then return decision; end if;
  if action<>'deny' and lemma_life.drive_review_allows(t,r) is not true then raise exception 'Review required'; end if;
 end if;
 if action in ('approve','deny') and r.state='waiting' then
  next_state:=case when action='approve' then 'approved' else 'denied' end;
  category:='decision';
  item:=jsonb_build_object('outcome',next_state,'statement_id',s->>'statement_id','device_id',p_device,
   'enrollment_id',s->>'enrollment_id','approval_key_id',s->>'key_id');
  if not transient then
   insert into lemma_life.drive_task_decisions(task_id,ref,revision,digest,outcome,statement_id,device_id,enrollment_id,approval_key_id)
    values(t.id,r.ref,r.revision,r.digest,next_state,(s->>'statement_id')::uuid,p_device,(s->>'enrollment_id')::uuid,s->>'key_id');
  end if;
 elsif action='claim' and r.state='approved' and decision->>'outcome'='approved'
  and (decision->>'device_id')::uuid=p_device and ticket is null then
  category:='claim'; next_state:='claimed';
  item:=jsonb_build_object('claim',gen_random_uuid(),'device_id',p_device);
  if not transient then
   insert into lemma_life.drive_task_claims(task_id,ref,revision,claim,device_id)
    values(t.id,r.ref,r.revision,(item->>'claim')::uuid,p_device);
  end if;
 elsif action in ('receipt','reconcile') and ticket->>'claim'=s->>'claim'
  and (ticket->>'device_id')::uuid=p_device and s->>'outcome' in ('confirmed','failed','uncertain') then
  outcome:=s->>'outcome';
  if r.effect='send' and outcome='confirmed' and (
    ticket->>'released' is null or s->'policy_facts' is distinct from '[]'::jsonb
    or s#>>'{evidence,name}' is distinct from r.artifact->>'name'
    or s#>'{evidence,size}' is distinct from r.artifact->'size'
    or (s->'evidence')-array['name','size','acknowledgement']<>'{}'::jsonb
    or char_length(s#>>'{evidence,acknowledgement}')>500)
  then raise exception 'Upload evidence required' using errcode='42501'; end if;
  if receipt->>'outcome'=outcome then return receipt; end if;
  category:='receipt'; next_state:=case when outcome='uncertain' then 'uncertain' else 'done' end;
  item:=jsonb_strip_nulls(jsonb_build_object('claim',ticket->>'claim','outcome',outcome,
   'policy_facts',s->'policy_facts','evidence',s->'evidence'));
  if action='receipt' and r.state='claimed' and receipt is null then
   if not transient then
    insert into lemma_life.drive_task_receipts(claim,outcome,policy_facts,evidence)
     values((ticket->>'claim')::uuid,outcome,s->'policy_facts',s->'evidence');
   end if;
  elsif action='reconcile' and r.state='uncertain' and receipt->>'outcome'='uncertain' and outcome<>'uncertain' then
   if transient then
    update lemma_life.drive_task_transient x set payload=item
     where x.task_id=t.id and x.ref=r.ref and x.revision=r.revision and x.category='receipt';
   else
    update lemma_life.drive_task_receipts x set outcome=s->>'outcome',policy_facts=s->'policy_facts',evidence=s->'evidence',reconciled_at=clock_timestamp()
     where x.claim=(ticket->>'claim')::uuid;
   end if;
   category:=null;
  else raise exception 'Receipt conflict'; end if;
 else raise exception 'Action unavailable' using errcode='42501'; end if;
 if transient and category is not null then
  insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,revision,payload,expires)
   values(t.id,t.generation,r.binding->>'tab_ref',category,r.ref,r.revision,item,clock_timestamp()+interval '30 minutes');
 end if;
 insert into lemma_life.drive_action_audit(task_id,kind,outcome,registrable_domain)
  values(t.id,r.effect,coalesce(item->>'outcome',next_state),null);
 perform lemma_life.drive_request_state(r,next_state);
 return item;
end
$$;

create or replace function public.drive_claim_file(p_owner uuid,p_auth_session uuid,p_statement jsonb,p_release boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; r lemma_life.drive_requests_all; phone uuid; ticket jsonb;
 verified uuid; approval text; auth jsonb; member uuid; ds lemma_life.drive_task_sessions; b public.life_browser_sessions;
 v lemma_life.drive_task_file_versions; deadline timestamptz; private_tab boolean;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
 select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_statement->>'ref'
  order by revision desc limit 1;
 if not found or p_statement->>'domain' is distinct from 'lemma.drive-device.v1'
  or p_statement->>'action' is distinct from 'read_by_claim' or p_release is null
  or r.state<>'claimed' or r.effect<>'send' or lemma_life.drive_review_allows(t,r) is not true
  or t.generation is distinct from (p_statement->>'generation')::int
  or r.revision is distinct from (p_statement->>'revision')::int or r.digest is distinct from p_statement->>'digest'
  or r.expires<=clock_timestamp() or not lemma_life.drive_request_live(t,r)
  or r.artifact is null or r.artifact is distinct from lemma_life.drive_artifact(t,r.binding)
 then raise exception 'Claim unavailable' using errcode='42501'; end if;
 private_tab:=r.binding->>'profile'='private';
 if private_tab then
  select x.payload into ticket from lemma_life.drive_task_transient x
   where x.task_id=t.id and x.category='claim' and x.ref=r.ref and x.revision=r.revision
    and x.generation=t.generation and x.expires>clock_timestamp();
  select (x.payload->>'enrollment_id')::uuid,x.payload->>'approval_key_id' into verified,approval
   from lemma_life.drive_task_transient x where x.task_id=t.id and x.category='decision'
    and x.ref=r.ref and x.revision=r.revision and x.generation=t.generation and x.expires>clock_timestamp()
    and x.payload->>'outcome'='approved' and x.payload->>'device_id'=phone::text;
 else
  select jsonb_build_object('claim',c.claim,'device_id',c.device_id,'released',c.released),
   d.enrollment_id,d.approval_key_id into ticket,verified,approval
   from lemma_life.drive_task_claims c join lemma_life.drive_task_decisions d using(task_id,ref,revision)
   where c.task_id=t.id and c.ref=r.ref and c.revision=r.revision and d.outcome='approved'
    and d.device_id=phone and d.digest=r.digest;
 end if;
 if ticket is null or ticket->>'claim' is distinct from p_statement->>'claim' or ticket->>'released' is not null
  or (ticket->>'device_id')::uuid is distinct from phone or verified is null or approval is null
 then raise exception 'Claim unavailable' using errcode='42501'; end if;
 auth:=public.drive_device_authority(p_owner,p_auth_session,phone,verified);
 if auth->>'keyId' is distinct from approval then raise exception 'Approval enrollment expired' using errcode='42501'; end if;
 select * into ds from lemma_life.drive_task_sessions
  where task_id=t.id and generation=t.generation and ended is null and owner_signed;
 if not found then raise exception 'Owner Drive unavailable' using errcode='42501'; end if;
 b:=lemma_life.drive_owner_browser(t,phone,ds.browser_session_ref);
 select id into member from lemma_life.drive_task_participants
  where task_id=t.id and ref=r.actor and state='active' and role in ('main','workspace');
 if not found or not lemma_life.drive_site_scope_live(t,member,b.id,r.binding->>'site')
  or not exists(select 1 from lemma_life.drive_task_transient x
   where x.task_id=t.id and x.category='tab' and x.current_tab and x.tab_ref=r.binding->>'tab_ref'
    and x.generation=t.generation and x.expires>clock_timestamp())
 then raise exception 'Target unavailable' using errcode='42501'; end if;
 select * into v from lemma_life.drive_task_file_versions where task_id=t.id and ref=r.artifact->>'version_ref'
  and sha256=r.artifact->>'sha256' and admitted is not null and deleted is null
  and cleanup_claim is null and expires>clock_timestamp() for share;
 if not found then raise exception 'Version unavailable' using errcode='42501'; end if;
 select max(g.expires) into deadline from lemma_life.drive_task_grants g where g.task_id=t.id and g.participant_id=member
  and g.generation=t.generation and g.revoked is null and g.resource='file' and g.resource_ref=r.binding->>'file_ref'
  and g.file_version=v.version and g.access='upload' and g.expires>clock_timestamp();
 if deadline is null then raise exception 'Upload grant unavailable' using errcode='42501'; end if;
 deadline:=least(deadline,b.expires_at,r.expires,t.retention_until,v.expires,(p_statement->>'expires_at')::timestamptz);
 if deadline<=clock_timestamp() then raise exception 'Claim expired' using errcode='42501'; end if;
 if p_release then
  if private_tab then
   update lemma_life.drive_task_transient x set payload=x.payload||jsonb_build_object('released',clock_timestamp())
    where x.task_id=t.id and x.category='claim' and x.ref=r.ref and x.revision=r.revision;
  else
   update lemma_life.drive_task_claims set released=clock_timestamp() where claim=(ticket->>'claim')::uuid;
  end if;
 end if;
 return r.artifact||jsonb_build_object('path',v.object_path,'expires',deadline);
end
$$;

create or replace function public.drive_inbox_rows()
returns table(task text,ref text,revision int,digest text,expires timestamptz,created_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare owner_id uuid:=lemma_life.first_party_owner();
begin
 if current_setting('role',true) is distinct from 'authenticated' or owner_id is null
 or not exists(select 1 from public.settings s where s.user_id=owner_id and s.flags->'driveTasks'='true'::jsonb)
 then return; end if;
 return query select t.ref,r.ref,r.revision,r.digest,r.expires,r.created_at
 from lemma_life.drive_tasks t join lemma_life.drive_requests_all r on r.task_id=t.id
 where t.user_id=owner_id and r.state='waiting' and lemma_life.drive_review_allows(t,r)
 and r.expires>clock_timestamp() and lemma_life.drive_request_live(t,r);
end
$$;

-- drive_task_actor has matched the active OAuth client to the task owner.
-- Only the Owner's Main conversation may raise owner_request. The separate
-- transfer reason is independently checked against the exact live binding.
create function lemma_life.drive_security_requester(p_role text,p_trigger text)
returns boolean language sql immutable set search_path='' as $$
 select p_role in ('main','reviewer','workspace','worker') and
  (p_trigger in ('combined_disclosure','untrusted_influence','conflicting_evidence','private_transfer')
   or (p_trigger='owner_request' and p_role='main'))
$$;
revoke all on function lemma_life.drive_security_requester(text,text) from public,anon,authenticated,service_role;

create or replace function lemma_life.drive_security_end(n lemma_life.drive_security_nominations,why text)
returns void language plpgsql security definer set search_path='' as $$
declare r lemma_life.drive_requests_all;
begin
 update lemma_life.drive_security_nominations set state=why where ref=n.ref and state in ('invited','reserved','confirmed');
 if not found then return; end if;
 r:=lemma_life.drive_security_request(n);
 if r.state='waiting' and r.review='held' then perform lemma_life.drive_request_state(r,'waiting','blocked'); end if;
 update lemma_life.drive_security_appointments set state=why where task_id=n.task_id and epoch=n.epoch;
 update lemma_life.drive_security_cases set state=why where task_id=n.task_id and epoch=n.epoch;
 update lemma_life.drive_task_participants set state=case when why='expired' then 'expired' when why='ended' then 'closed' else 'revoked' end,
  ended=clock_timestamp(),epoch=epoch+1 where task_id=n.task_id and ref=n.candidate and state in ('active','requested');
 delete from lemma_life.drive_task_transient where task_id=n.task_id and category='case' and ref=n.ref;
 perform lemma_life.drive_security_log(n,coalesce(n.candidate,n.requester),why);
end
$$;

create or replace function public.drive_security_policy(p_owner uuid,p_task text,p_client uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; r lemma_life.drive_requests_all;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_task_actor(t.id,p_client);
 select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_request->>'ref' order by revision desc limit 1;
 if not found or lemma_life.drive_security_requester(actor.role,p_request->>'trigger') is not true or r.state<>'waiting'
  or r.revision is distinct from (p_request->>'revision')::int or r.digest is distinct from p_request->>'digest'
  or r.expires<=clock_timestamp() then raise exception 'Review unavailable' using errcode='42501'; end if;
 return jsonb_build_object('policy_facts',lemma_life.drive_tab_policy(t,r),
  'derived_trigger',case when lemma_life.drive_private_transfer(r) then 'private_transfer' end);
end
$$;

create or replace function public.drive_security_nominate(p_owner uuid,p_task text,p_client uuid,p_request jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; n lemma_life.drive_security_nominations;
 r lemma_life.drive_requests_all; token text; next_epoch int; trigger_name text:=p_request->>'trigger';
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_task_actor(t.id,p_client);
 select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_request->>'ref' order by revision desc limit 1;
 if not found or lemma_life.drive_security_requester(actor.role,trigger_name) is not true or p_request->>'kind' is distinct from 'request_security'
  or r.revision is distinct from (p_request->>'revision')::int or r.digest is distinct from p_request->>'digest'
  or p_request-array['kind','ref','revision','digest','trigger']<>'{}'
  or r.state<>'waiting' or r.expires<=clock_timestamp() or r.review='satisfied'
  or lemma_life.drive_request_live(t,r) is not true
 then raise exception 'Review unavailable' using errcode='42501'; end if;
 -- Signed Deny and Owner-only facts already failed drive_request_live.
 -- No validated request can relabel the server-derived transfer reason.
 if lemma_life.drive_private_transfer(r) then trigger_name:='private_transfer';
 elsif trigger_name='private_transfer' then raise exception 'Review unavailable' using errcode='42501';
 end if;
 select * into n from lemma_life.drive_security_nominations where task_id=t.id and state in ('invited','reserved','confirmed');
 if found then
  if not lemma_life.drive_security_live(t,n) then perform lemma_life.drive_security_end(n,'expired');
  elsif n.binding_hash=lemma_life.drive_security_hash(to_jsonb(r.digest)) and n.trigger_reason=trigger_name
   and n.purpose=r.effect and n.phase='before_dispatch' and n.provider='verified_chat'
   and n.evidence_classes=array[trigger_name] and n.goal_revision=t.goal_revision then
   return jsonb_build_object('ref',n.ref,'state',n.state,'epoch',n.epoch);
  else raise exception 'End the existing review first'; end if;
 end if;
 select coalesce(max(epoch),0)+1 into next_epoch from lemma_life.drive_security_nominations where task_id=t.id;
 token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
 insert into lemma_life.drive_security_nominations(task_id,epoch,generation,goal_revision,requester,trigger_reason,purpose,
  evidence_classes,invitation_hash,binding_hash,expires,state)
 values(t.id,next_epoch,t.generation,t.goal_revision,actor.ref,trigger_name,r.effect,array[trigger_name],
  sha256(convert_to(token,'UTF8')),lemma_life.drive_security_hash(to_jsonb(r.digest)),
  least(r.expires,clock_timestamp()+interval '5 minutes'),'invited') returning * into n;
 insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,payload,expires)
 values(t.id,t.generation,r.binding->>'tab_ref','case',n.ref,
  jsonb_build_object('request',r.ref,'revision',r.revision,'digest',r.digest),r.expires);
 perform lemma_life.drive_request_state(r,'waiting','held');
 perform lemma_life.drive_security_log(n,actor.ref,'invited');
 return jsonb_build_object('ref',n.ref,'invitation',token,'expires_at',n.expires,'state',n.state,'epoch',n.epoch);
end
$$;

-- Read-only lookup for a lost response. The caller holds drive_task_lock.
-- Closed participants have no membership. Only the assessor of this exact
-- case and epoch may recover the opaque receipt during the same live Drive.
create function lemma_life.drive_security_receipt(t lemma_life.drive_tasks,p_client uuid,p_answer jsonb,p_completed_only boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prior lemma_life.drive_security_claims;
begin
 if p_answer is null or not lemma_life.drive_live_session(t) then return null; end if;
 select x.* into prior from lemma_life.drive_security_claims x
 join lemma_life.drive_security_cases k using(task_id,epoch)
 join lemma_life.drive_security_appointments a using(task_id,epoch)
 join lemma_life.drive_security_nominations n using(task_id,epoch)
 join lemma_life.drive_task_participants p on p.task_id=t.id and p.ref=n.candidate
 join public.life_clients l on l.user_id=t.user_id and l.oauth_client_id=p_client and l.status='active'
 where x.task_id=t.id and k.ref=p_answer->>'ref' and x.revision=(p_answer->>'revision')::int
  and x.principal=p_client and a.principal=p_client and n.principal=p_client and a.participant=p.ref
  and p.principal=p_client::text and p.role='security' and n.generation=t.generation and n.goal_revision=t.goal_revision
  and ((n.state='ended' and a.state='ended' and k.state='ended' and p.state='closed'
    -- An Owner takeover or a negative answer can also end the case.
    -- A need_fact claim is for the preceding revision, never the final one.
    and x.revision=k.revision
    and not exists(select 1 from lemma_life.drive_task_participants other where other.task_id=t.id
     and other.principal=p.principal and other.id<>p.id and (other.state in ('requested','active') or other.ended>=p.ended)))
   or (not p_completed_only and n.state='confirmed' and p.state='active' and lemma_life.drive_security_live(t,n)))
 for share of p,l;
 if not found then return null; end if;
 if prior.answer_hash<>lemma_life.drive_security_hash(p_answer) then raise exception 'Assessment conflict' using errcode='23505'; end if;
 return jsonb_build_object('receipt_ref',prior.receipt_ref);
end
$$;
revoke all on function lemma_life.drive_security_receipt(lemma_life.drive_tasks,uuid,jsonb,boolean) from public,anon,authenticated,service_role;

create or replace function public.drive_security_review(p_owner uuid,p_task text,p_client uuid,p_answer jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; n lemma_life.drive_security_nominations; r lemma_life.drive_requests_all;
 c lemma_life.drive_security_cases; a lemma_life.drive_security_appointments;
 prior jsonb; preview jsonb; result text:=p_answer->>'assessment'; answer_ref text;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if not exists(select 1 from public.life_clients where user_id=t.user_id and oauth_client_id=p_client and status='active')
 then raise exception 'Unverified client' using errcode='42501'; end if;
 prior:=lemma_life.drive_security_receipt(t,p_client,p_answer,false);
 if prior is not null then return prior; end if;
 select * into n from lemma_life.drive_security_nominations where task_id=t.id and state='confirmed' and principal=p_client;
 if not found or not lemma_life.drive_security_live(t,n) then raise exception 'Review unavailable' using errcode='42501'; end if;
 r:=lemma_life.drive_security_request(n);
 select * into strict c from lemma_life.drive_security_cases where task_id=t.id and epoch=n.epoch for update;
 select * into strict a from lemma_life.drive_security_appointments where task_id=t.id and epoch=n.epoch;
 select payload->'preview' into preview from lemma_life.drive_task_transient
  where task_id=t.id and category='case' and ref=n.ref and expires>clock_timestamp();
 if c.state<>'released' or c.deadline<=clock_timestamp() or preview is null
  or c.binding_hash is distinct from lemma_life.drive_security_binding(t,n,r,preview,c.deadline)
 then raise exception 'No live released case' using errcode='42501'; end if;
 if p_answer is null then return jsonb_build_object('ref',c.ref,'revision',c.revision,'case',preview); end if;
 if p_answer->>'kind' is distinct from 'assess' or c.ref is distinct from p_answer->>'ref'
  or c.revision is distinct from (p_answer->>'revision')::int or result is null
  or result not in ('no_objection','need_fact','concern','owner_only')
  or (result='need_fact')<>(p_answer?'fact') or p_answer-array['kind','ref','revision','assessment','fact']<>'{}'
  or (result='need_fact' and (c.revision<>1 or (p_answer->>'fact' in ('destination','scope','purpose')) is not true))
 then raise exception 'Invalid assessment'; end if;
 insert into lemma_life.drive_security_claims(task_id,epoch,revision,principal,answer_hash)
 values(t.id,n.epoch,c.revision,p_client,lemma_life.drive_security_hash(p_answer)) returning receipt_ref into answer_ref;
 perform lemma_life.drive_security_log(n,n.candidate,result,answer_ref);
 if result='need_fact' then
  preview:=preview||jsonb_build_object('unknowns',jsonb_build_array(p_answer->>'fact'));
  update lemma_life.drive_task_transient set payload=payload||jsonb_build_object('preview',preview,'answer_to',gen_random_uuid())
   where task_id=t.id and category='case' and ref=n.ref;
  update lemma_life.drive_security_cases set state='clarification',revision=2,released_at=null,deadline=null,
   preview_digest=lemma_life.drive_security_hash(preview),binding_hash=lemma_life.drive_security_binding(t,n,r,preview,a.expires)
   where task_id=t.id and epoch=n.epoch;
 else
  if result='no_objection' then perform lemma_life.drive_request_state(r,'waiting','satisfied');
  else perform lemma_life.drive_request_state(r,'cancelled','blocked'); end if;
  perform lemma_life.drive_security_end(n,'ended');
 end if;
 return jsonb_build_object('receipt_ref',answer_ref);
end
$$;
