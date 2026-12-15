-- Security is a separate, single-case reviewer. No ambient browser or file
-- rights. All transitions serialize with task Stop and device decisions.
create table lemma_life.drive_security_nominations (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 ref text primary key default replace(gen_random_uuid()::text,'-',''),
 epoch integer not null, generation integer not null, goal_revision integer not null,
 requester text not null, trigger_reason text not null check(trigger_reason in
 ('private_transfer','combined_disclosure','untrusted_influence','conflicting_evidence','owner_request')),
 purpose text not null, phase text not null default 'before_dispatch', provider text not null default 'verified_chat',
 evidence_classes text[] not null, invitation_hash bytea not null unique, binding_hash text not null,
 candidate text, principal uuid, created_at timestamptz not null default clock_timestamp(),
 expires timestamptz not null, unique(task_id,epoch),
 state text not null check(state in ('invited','reserved','confirmed','ended','expired','replaced','revoked'))
);
revoke insert, update, delete, truncate on lemma_life.drive_security_nominations from anon, authenticated;
alter table lemma_life.drive_security_nominations enable row level security;
create unique index drive_security_one_nomination on lemma_life.drive_security_nominations(task_id)
 where state in ('invited','reserved','confirmed');

create table lemma_life.drive_security_appointments (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 epoch int not null, participant text not null, principal uuid not null,
 activated_at timestamptz not null, expires timestamptz not null,
 state text not null check(state in ('active','paused','ended','revoked','expired','replaced')),
 primary key(task_id,epoch), check(expires<=activated_at+interval '15 minutes'),
 foreign key(task_id,epoch) references lemma_life.drive_security_nominations(task_id,epoch) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.drive_security_appointments from anon, authenticated;
alter table lemma_life.drive_security_appointments enable row level security;
create unique index drive_security_one_assignment on lemma_life.drive_security_appointments(task_id)
 where state in ('active','paused');

create table lemma_life.drive_security_cases (
 task_id uuid not null, epoch int not null, ref text not null unique, revision integer not null check(revision in (1,2)),
 preview_digest text not null, binding_hash text not null, released_at timestamptz, deadline timestamptz,
 state text not null check(state in ('preview','released','clarification','ended','expired','revoked','replaced')),
 primary key(task_id,epoch), foreign key(task_id,epoch) references lemma_life.drive_security_appointments(task_id,epoch) on delete cascade,
 check(deadline is null or (released_at is not null and deadline<=released_at+interval '2 minutes'))
);
revoke insert, update, delete, truncate on lemma_life.drive_security_cases from anon, authenticated;
alter table lemma_life.drive_security_cases enable row level security;

create table lemma_life.drive_security_claims (
 task_id uuid not null, epoch int not null, revision int not null,
 receipt_ref text not null unique default replace(gen_random_uuid()::text,'-',''),
 principal uuid not null, answer_hash text not null, accepted_at timestamptz not null default clock_timestamp(),
 primary key(task_id,epoch,revision), foreign key(task_id,epoch) references lemma_life.drive_security_cases(task_id,epoch) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.drive_security_claims from anon, authenticated;
alter table lemma_life.drive_security_claims enable row level security;

create table lemma_life.drive_security_audit (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade, epoch int not null,
 actor_ref text not null, goal_revision int not null, rule_version int not null default 1,
 scope_class text not null default 'single_case', reason text not null, decision text not null,
 receipt_ref text, created_at timestamptz not null default clock_timestamp()
);
revoke insert, update, delete, truncate on lemma_life.drive_security_audit from anon, authenticated;
alter table lemma_life.drive_security_audit enable row level security;

create function lemma_life.drive_security_log(n lemma_life.drive_security_nominations,actor text,result text,receipt text default null)
returns void language sql security definer set search_path='' as $$
 insert into lemma_life.drive_security_audit(task_id,epoch,actor_ref,goal_revision,reason,decision,receipt_ref)
 values(n.task_id,n.epoch,actor,n.goal_revision,n.trigger_reason,result,receipt)
$$;
revoke all on function lemma_life.drive_security_log(lemma_life.drive_security_nominations,text,text,text) from public,anon,authenticated,service_role;

create function lemma_life.drive_security_hash(p jsonb) returns text
language sql immutable set search_path='' as $$select encode(sha256(convert_to(p::text,'UTF8')),'hex')$$;
revoke all on function lemma_life.drive_security_hash(jsonb) from public,anon,authenticated,service_role;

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

-- Materialize the live binding only in this transaction. Request references,
-- revisions, recipients and targets for a Private case never enter a logged row.
create function lemma_life.drive_security_binding(t lemma_life.drive_tasks,n lemma_life.drive_security_nominations,
 r lemma_life.drive_requests_all,preview jsonb,deadline timestamptz) returns text
language sql security definer set search_path='' as $$
 select lemma_life.drive_security_hash(jsonb_build_object('owner',t.user_id,'task',t.id,'goal_revision',t.goal_revision,
  'epoch',n.epoch,'principal',n.principal,'provider',n.provider,'scope',n.evidence_classes,'purpose',n.purpose,'phase',n.phase,
  'request_digest',r.digest,'revision',r.revision,'target',r.binding,'generation',t.generation,'policy_version',1,
  'evidence_digest',lemma_life.drive_security_hash(preview),'deadline',extract(epoch from deadline)))
$$;
revoke all on function lemma_life.drive_security_binding(lemma_life.drive_tasks,lemma_life.drive_security_nominations,
 lemma_life.drive_requests_all,jsonb,timestamptz) from public,anon,authenticated,service_role;

create function lemma_life.drive_security_request(n lemma_life.drive_security_nominations)
returns lemma_life.drive_requests_all language sql security definer set search_path='' as $$
 select r.* from lemma_life.drive_task_transient x join lemma_life.drive_requests_all r
 on r.task_id=x.task_id and r.ref=x.payload->>'request' and r.revision=(x.payload->>'revision')::int and r.digest=x.payload->>'digest'
 where x.task_id=n.task_id and x.category='case' and x.ref=n.ref and x.generation=n.generation
$$;
revoke all on function lemma_life.drive_security_request(lemma_life.drive_security_nominations) from public,anon,authenticated,service_role;

create function lemma_life.drive_security_end(n lemma_life.drive_security_nominations,why text)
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
revoke all on function lemma_life.drive_security_end(lemma_life.drive_security_nominations,text) from public,anon,authenticated,service_role;

create function lemma_life.drive_security_live(t lemma_life.drive_tasks,n lemma_life.drive_security_nominations)
returns boolean language plpgsql security definer set search_path='' as $$
declare r lemma_life.drive_requests_all; ok boolean;
begin
 if n.ref is null or n.state not in ('invited','reserved','confirmed') then return false; end if;
 r:=lemma_life.drive_security_request(n);
 ok:=r.ref is not null and r.review='held' and r.state='waiting' and r.expires>clock_timestamp()
  and n.generation=t.generation and n.goal_revision=t.goal_revision
  and lemma_life.drive_request_live(t,r)
  and (n.state='confirmed' or n.expires>clock_timestamp())
  and (n.principal is null or (
    exists(select 1 from public.life_clients c where c.user_id=t.user_id and c.oauth_client_id=n.principal and c.status='active')
    and exists(select 1 from lemma_life.drive_task_participants p where p.task_id=t.id and p.ref=n.candidate
      and p.principal=n.principal::text and p.role='security' and p.state=case when n.state='reserved' then 'requested' else 'active' end)
    and not exists(select 1 from lemma_life.drive_task_participants p where p.task_id=t.id and p.principal=n.principal::text
      and p.role in ('main','reviewer','workspace'))))
  and (n.state<>'confirmed' or exists(select 1 from lemma_life.drive_security_appointments a
    join lemma_life.drive_security_cases c on c.task_id=t.id and c.epoch=n.epoch
    where a.task_id=t.id and a.epoch=n.epoch and a.state='active' and a.expires>clock_timestamp()
    and (c.deadline is null or c.deadline>clock_timestamp())));
 return coalesce(ok,false);
end
$$;
revoke all on function lemma_life.drive_security_live(lemma_life.drive_tasks,lemma_life.drive_security_nominations) from public,anon,authenticated,service_role;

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

-- The service reads the native classification only for this exact revision.
-- Nomination independently rechecks the same live state under the task lock.
create function public.drive_security_policy(p_owner uuid,p_task text,p_client uuid,p_request jsonb)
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
revoke all on function public.drive_security_policy(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_security_policy(uuid,text,uuid,jsonb) to service_role;

create function public.drive_security_nominate(p_owner uuid,p_task text,p_client uuid,p_request jsonb)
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
revoke all on function public.drive_security_nominate(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_security_nominate(uuid,text,uuid,jsonb) to service_role;

create function public.drive_security_join(p_owner uuid,p_task text,p_client uuid,p_ref text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; n lemma_life.drive_security_nominations; candidate_ref text;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 select * into n from lemma_life.drive_security_nominations where task_id=t.id and invitation_hash=sha256(convert_to(p_ref,'UTF8')) for update;
 if not found or n.state<>'invited' or not lemma_life.drive_security_live(t,n)
  or not exists(select 1 from public.life_clients where user_id=p_owner and oauth_client_id=p_client and status='active')
  or exists(select 1 from lemma_life.drive_task_participants where task_id=t.id and principal=p_client::text
   and (role in ('main','reviewer','workspace') or state in ('active','requested'))) then return null; end if;
 insert into lemma_life.drive_task_participants(task_id,principal,role,display_name)
 values(t.id,p_client::text,'security','Security '||n.epoch::text) returning ref into candidate_ref;
 update lemma_life.drive_security_nominations set candidate=candidate_ref,principal=p_client,state='reserved'
 where ref=n.ref returning * into n;
 perform lemma_life.drive_security_log(n,candidate_ref,'reserved');
 return jsonb_build_object('ref',n.ref,'state','reserved');
end
$$;
revoke all on function public.drive_security_join(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.drive_security_join(uuid,text,uuid,text) to service_role;

-- Projection has no string input from the page, file, goal or participant.
create function lemma_life.drive_security_preview(n lemma_life.drive_security_nominations,r lemma_life.drive_requests_all)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('goal','other',
  'operation',case r.effect when 'send' then 'upload' when 'read_access' then 'read' else 'save' end,
  'sources',jsonb_build_array('task'),'target_relation','unknown',
  'data_class',case when r.binding->>'profile'='private' or n.trigger_reason='private_transfer' then 'private' else 'personal' end,
  'scope_match','unknown','observations',jsonb_build_array(n.trigger_reason),'unknowns',jsonb_build_array('scope'))
$$;
revoke all on function lemma_life.drive_security_preview(lemma_life.drive_security_nominations,lemma_life.drive_requests_all)
 from public,anon,authenticated,service_role;

create function lemma_life.drive_appointment_digest(n lemma_life.drive_security_nominations)
returns text language sql immutable set search_path='' as $$
 select lemma_life.drive_security_hash(jsonb_build_object('task',n.task_id,'ref',n.ref,'epoch',n.epoch,
  'generation',n.generation,'candidate',n.candidate,'principal',n.principal,'goal_revision',n.goal_revision,
  'purpose',n.purpose,'phase',n.phase,'provider',n.provider,'evidence_classes',n.evidence_classes,
  'binding',n.binding_hash,'expires',extract(epoch from n.expires)))
$$;
revoke all on function lemma_life.drive_appointment_digest(lemma_life.drive_security_nominations) from public,anon,authenticated,service_role;

create function public.drive_security_status(p_owner uuid,p_task text,p_phone uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; n lemma_life.drive_security_nominations; c lemma_life.drive_security_cases;
 a lemma_life.drive_security_appointments; preview jsonb; question text; r lemma_life.drive_requests_all;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 select * into n from lemma_life.drive_security_nominations where task_id=t.id and state in ('invited','reserved','confirmed');
 if not found then return null; end if;
 if not lemma_life.drive_security_live(t,n) then perform lemma_life.drive_security_end(n,'expired'); return null; end if;
 if not exists(select 1 from public.life_browser_sessions b join lemma_life.drive_task_sessions ds
  on ds.browser_session_ref=b.id::text and ds.task_id=t.id and ds.ended is null
  where b.user_id=p_owner and b.device_id=p_phone) then return null; end if;
 select * into a from lemma_life.drive_security_appointments where task_id=t.id and epoch=n.epoch;
 select * into c from lemma_life.drive_security_cases where task_id=t.id and epoch=n.epoch;
 if c.ref is not null then
  select payload->'preview',payload->>'answer_to' into preview,question from lemma_life.drive_task_transient
   where task_id=t.id and category='case' and ref=n.ref;
 end if;
 r:=lemma_life.drive_security_request(n);
 return jsonb_strip_nulls(jsonb_build_object('kind','appointment_status','ref',n.ref,'epoch',n.epoch,'state',n.state,
  'request',jsonb_build_object('ref',r.ref,'revision',r.revision,'digest',r.digest),
  'revision',n.epoch,'digest',lemma_life.drive_appointment_digest(n),'candidate',n.candidate,'provider',n.provider,
  'purpose',n.purpose,'evidence_classes',n.evidence_classes,'expires_at',coalesce(a.expires,n.expires),
  'case',case when c.ref is not null then jsonb_build_object('ref',c.ref,'revision',c.revision,
   'digest',c.preview_digest,'preview',preview,'state',c.state,'answer_to',question,'expires_at',coalesce(c.deadline,a.expires)) end));
end
$$;
revoke all on function public.drive_security_status(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.drive_security_status(uuid,text,uuid) to service_role;

create function public.drive_security_apply(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; n lemma_life.drive_security_nominations; r lemma_life.drive_requests_all;
 c lemma_life.drive_security_cases; a lemma_life.drive_security_appointments;
 phone uuid; act text:=p_statement->>'action'; preview jsonb; started timestamptz; until_at timestamptz;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,true);
 select * into n from lemma_life.drive_security_nominations where task_id=t.id and state in ('invited','reserved','confirmed') for update;
 if not found or not lemma_life.drive_security_live(t,n) or (p_statement->>'generation')::int is distinct from t.generation
 or not exists(select 1 from public.life_browser_sessions b join lemma_life.drive_task_sessions ds
    on ds.browser_session_ref=b.id::text and ds.task_id=t.id and ds.ended is null where b.user_id=t.user_id and b.device_id=phone)
 then raise exception 'Review unavailable' using errcode='42501'; end if;
 r:=lemma_life.drive_security_request(n);
 if p_statement->>'domain'='security-appointment-v1' and n.ref=p_statement->>'ref'
  and n.epoch=(p_statement->>'revision')::int and lemma_life.drive_appointment_digest(n)=p_statement->>'digest' then
  if act in ('decline','revoke','replace') then
   perform lemma_life.drive_security_end(n,case when act='replace' then 'replaced' else 'revoked' end);
   return jsonb_build_object('state','ended');
  end if;
  if n.state<>'reserved' or act<>'confirm' then raise exception 'Invalid confirmation'; end if;
  started:=clock_timestamp();
  until_at:=least(started+interval '15 minutes',r.expires);
  update lemma_life.drive_security_nominations set state='confirmed' where ref=n.ref;
  update lemma_life.drive_task_participants set state='active',joined=started where ref=n.candidate and state='requested';
  insert into lemma_life.drive_security_appointments(task_id,epoch,participant,principal,activated_at,expires,state)
   values(t.id,n.epoch,n.candidate,n.principal,started,until_at,'active');
  preview:=lemma_life.drive_security_preview(n,r);
  update lemma_life.drive_task_transient set payload=payload||jsonb_build_object('preview',preview),expires=until_at
   where task_id=t.id and category='case' and ref=n.ref;
  insert into lemma_life.drive_security_cases(task_id,epoch,ref,revision,preview_digest,binding_hash,state)
   values(t.id,n.epoch,replace(gen_random_uuid()::text,'-',''),1,lemma_life.drive_security_hash(preview),
    lemma_life.drive_security_binding(t,n,r,preview,until_at),'preview');
  perform lemma_life.drive_security_log(n,'owner','confirmed');
 elsif p_statement->>'domain'='security-case-release-v1' and n.state='confirmed' then
  select * into strict c from lemma_life.drive_security_cases where task_id=t.id and epoch=n.epoch for update;
  select * into strict a from lemma_life.drive_security_appointments where task_id=t.id and epoch=n.epoch;
  select payload->'preview' into preview from lemma_life.drive_task_transient where task_id=t.id and category='case' and ref=n.ref;
  if c.ref is distinct from p_statement->>'ref' or c.revision is distinct from (p_statement->>'revision')::int
   or c.preview_digest is distinct from p_statement->>'digest' or c.preview_digest is distinct from lemma_life.drive_security_hash(preview)
   or c.binding_hash is distinct from lemma_life.drive_security_binding(t,n,r,preview,coalesce(c.deadline,a.expires))
  then raise exception 'Preview changed'; end if;
  if act='handle_myself' then
   perform lemma_life.drive_request_state(r,'cancelled','blocked');
   perform lemma_life.drive_security_end(n,'ended');
   return jsonb_build_object('state','ended');
  end if;
  if act<>'release' or c.state<>'preview' then raise exception 'Release unavailable'; end if;
  started:=clock_timestamp(); until_at:=least(a.expires,started+interval '2 minutes');
  update lemma_life.drive_security_cases set state='released',released_at=started,deadline=until_at,
   binding_hash=lemma_life.drive_security_binding(t,n,r,preview,until_at) where task_id=t.id and epoch=n.epoch;
  perform lemma_life.drive_security_log(n,'owner','released');
 else raise exception 'Wrong operation' using errcode='42501'; end if;
 return public.drive_security_status(p_owner,t.ref,phone);
end
$$;
revoke all on function public.drive_security_apply(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_security_apply(uuid,uuid,jsonb) to service_role;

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

create function public.drive_security_review(p_owner uuid,p_task text,p_client uuid,p_answer jsonb)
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
revoke all on function public.drive_security_review(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_security_review(uuid,text,uuid,jsonb) to service_role;

-- A signed Owner reply uses the existing answer_to carrier. Never append
-- either the question or the answer to the ordinary participant thread.
create function lemma_life.drive_security_answer(t lemma_life.drive_tasks,phone uuid,args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n lemma_life.drive_security_nominations; r lemma_life.drive_requests_all; c lemma_life.drive_security_cases;
 a lemma_life.drive_security_appointments; preview jsonb; fact text; answer text:=args#>>'{body,text}';
begin
 select * into n from lemma_life.drive_security_nominations where task_id=t.id and state='confirmed' for update;
 if not found or not lemma_life.drive_security_live(t,n) or (answer in ('Yes','No')) is not true
  or args#>>'{body,kind}' is distinct from 'answer'
  or (args->'to'='[]'::jsonb or args->'to'=jsonb_build_array(n.candidate)) is not true
  or not exists(select 1 from public.life_browser_sessions b join lemma_life.drive_task_sessions ds
   on ds.browser_session_ref=b.id::text and ds.task_id=t.id and ds.generation=t.generation and ds.ended is null
   where b.user_id=t.user_id and b.device_id=phone)
 then raise exception 'Clarification unavailable' using errcode='42501'; end if;
 r:=lemma_life.drive_security_request(n);
 select * into strict c from lemma_life.drive_security_cases where task_id=t.id and epoch=n.epoch for update;
 select * into strict a from lemma_life.drive_security_appointments where task_id=t.id and epoch=n.epoch;
 select payload->'preview' into preview from lemma_life.drive_task_transient
  where task_id=t.id and generation=t.generation and category='case' and ref=n.ref and expires>clock_timestamp()
   and payload->>'answer_to'=args#>>'{body,answer_to}';
 if not found or c.state<>'clarification' or c.revision<>2
  or c.preview_digest is distinct from lemma_life.drive_security_hash(preview)
  or c.binding_hash is distinct from lemma_life.drive_security_binding(t,n,r,preview,a.expires)
  or (args?'generation' and (args->>'generation')::integer is distinct from t.generation)
  or (args?'profile' and args->>'profile' is distinct from r.binding->>'profile')
  or (args?'tab_ref' and args->>'tab_ref' is distinct from r.binding->>'tab_ref')
 then raise exception 'Clarification changed' using errcode='42501'; end if;
 if answer='No' then
  perform lemma_life.drive_request_state(r,'cancelled','blocked');
  perform lemma_life.drive_security_end(n,'ended');
  return jsonb_build_object('state','ended');
 end if;
 fact:=preview#>>'{unknowns,0}';
 -- Preserve the other unresolved fact. Never infer scope from destination,
 -- nor a destination from the Owner's confirmation of purpose.
 if fact='destination' then preview:=preview||'{"target_relation":"expected_site","unknowns":["scope"]}';
 elsif fact='scope' then preview:=preview||'{"scope_match":"matches_scope","observations":["matches_scope"],"unknowns":["destination"]}';
 elsif fact='purpose' then preview:=preview||'{"scope_match":"purpose_confirmed","unknowns":["scope"]}';
 else raise exception 'Unknown fact'; end if;
 update lemma_life.drive_task_transient set payload=(payload-'answer_to')||jsonb_build_object('preview',preview)
  where task_id=t.id and category='case' and ref=n.ref;
 update lemma_life.drive_security_cases set state='preview',preview_digest=lemma_life.drive_security_hash(preview),
   binding_hash=lemma_life.drive_security_binding(t,n,r,preview,a.expires) where task_id=t.id and epoch=n.epoch;
 perform lemma_life.drive_security_log(n,'owner','clarified');
 return jsonb_build_object('state','preview');
end
$$;
revoke all on function lemma_life.drive_security_answer(lemma_life.drive_tasks,uuid,jsonb) from public,anon,authenticated,service_role;

create function lemma_life.drive_security_sweep()
returns void language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; n lemma_life.drive_security_nominations;
begin
 for t in select d.* from lemma_life.drive_tasks d where exists(select 1 from lemma_life.drive_security_nominations a
   where a.task_id=d.id and a.state in ('invited','reserved','confirmed')) for update skip locked loop
  select * into n from lemma_life.drive_security_nominations where task_id=t.id and state in ('invited','reserved','confirmed');
  if found and not lemma_life.drive_security_live(t,n) then perform lemma_life.drive_security_end(n,'expired'); end if;
 end loop;
end
$$;
revoke all on function lemma_life.drive_security_sweep() from public,anon,authenticated,service_role;
do $schedule$
begin
 if to_regclass('cron.job') is not null then
  perform cron.schedule('lemma-drive-security','* * * * *','select lemma_life.drive_security_sweep()');
 end if;
end $schedule$;

create function lemma_life.drive_security_cleanup() returns trigger
language plpgsql security definer set search_path='' as $$
declare n lemma_life.drive_security_nominations;
begin
 if tg_op='DELETE' then
  select * into n from lemma_life.drive_security_nominations where ref=old.ref and task_id=old.task_id and state in ('invited','reserved','confirmed');
 else
  select * into n from lemma_life.drive_security_nominations where candidate=new.ref and task_id=new.task_id and state in ('reserved','confirmed');
 end if;
 if found then perform lemma_life.drive_security_end(n,'revoked'); end if;
 return null;
end
$$;
revoke all on function lemma_life.drive_security_cleanup() from public,anon,authenticated,service_role;
create trigger drive_security_tab_ended after delete on lemma_life.drive_task_transient
 for each row when(old.category='case') execute function lemma_life.drive_security_cleanup();
create trigger drive_security_participant_ended after update of state on lemma_life.drive_task_participants
 for each row when(new.role='security' and new.state in ('closed','expired','revoked')) execute function lemma_life.drive_security_cleanup();

-- The phone alone issues L65 worker references. Install in either order:
-- absent proposal storage yields no candidates and no issuance.
create function public.drive_phone_workers(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare phone uuid; t lemma_life.drive_tasks; pending jsonb; invitation text; until_at timestamptz;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
 if p_statement->>'domain' is distinct from 'lemma.drive-device.v1'
 or (t.state='active' and not exists(select 1 from lemma_life.drive_task_sessions s join public.life_browser_sessions b
   on b.id::text=s.browser_session_ref and b.user_id=t.user_id and b.device_id=phone
   where s.task_id=t.id and s.ended is null and s.generation=t.generation))
 then raise exception 'Wrong phone' using errcode='42501'; end if;
 if p_statement->>'action'='status' then
  if to_regprocedure('public.drive_pending_workers(uuid,text)') is not null then
   execute 'select public.drive_pending_workers($1,$2)' into pending using p_owner,t.ref;
  end if;
  return coalesce(pending,'[]'::jsonb);
 end if;
 if p_statement->>'action'<>'invite' then raise exception 'No invitation'; end if;
 insert into lemma_life.drive_transport_nonces(device_id,nonce,expires)
  values(phone,(p_statement->>'statement_id')::uuid,(p_statement->>'expires_at')::timestamptz);
 if p_statement#>>'{args,role}'='main' then
  if p_statement->'args' is distinct from '{"role":"main","inputs":[],"output":null,"reports_to":null}'::jsonb
   or exists(select 1 from lemma_life.drive_task_participants p where p.task_id=t.id and p.role='main'
    and p.state in ('requested','active'))
  then raise exception 'Main unavailable' using errcode='42501'; end if;
  update lemma_life.drive_task_invitations set retired=clock_timestamp()
   where task_id=t.id and role='main' and consumed is null and retired is null;
  invitation:=public.drive_task_invite(p_owner,t.ref,null,'main','{}',null,null);
 else
  if to_regprocedure('public.drive_issue_worker(uuid,text,jsonb)') is null
  then raise exception 'No worker request'; end if;
  execute 'select public.drive_issue_worker($1,$2,$3)' into invitation using p_owner,t.ref,p_statement->'args';
 end if;
 select expires into until_at from lemma_life.drive_task_invitations where task_id=t.id
  and reference_hash=sha256(convert_to(invitation,'UTF8')) and retired is null and consumed is null;
 if until_at is null then raise exception 'No invitation'; end if;
 return jsonb_build_object('invitation',invitation,'expires_at',until_at);
end
$$;
revoke all on function public.drive_phone_workers(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_phone_workers(uuid,uuid,jsonb) to service_role;
