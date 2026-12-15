-- Only Personal requests enter the durable relations. Private revisions and
-- their outcomes share the tab's teardown and unlogged storage from Part A.
create table lemma_life.drive_task_requests (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 ref text not null, revision int not null check(revision>0), digest text not null check(digest ~ '^[0-9a-f]{64}$'),
 tier text not null check(tier in ('tap_once','screen_lock')), effect text not null,
 artifact jsonb, binding jsonb not null check(binding->>'profile'='personal'), consequence text not null,
 actor text not null, expires timestamptz not null, created_at timestamptz not null default clock_timestamp(),
 state text not null check(state in ('classifying','waiting','approved','denied','cancelled','replaced','expired','stale','claimed','done','uncertain')),
 review text not null default 'unneeded' check(review in ('unneeded','held','satisfied','blocked')),
 primary key(task_id,ref,revision)
);
revoke insert, update, delete, truncate on lemma_life.drive_task_requests from anon, authenticated;
alter table lemma_life.drive_task_requests enable row level security;

create table lemma_life.drive_task_decisions (
 task_id uuid not null, ref text not null, revision int not null, digest text not null,
 outcome text not null check(outcome in ('approved','denied')), statement_id uuid not null unique,
 device_id uuid not null, enrollment_id uuid not null, approval_key_id text not null, created_at timestamptz not null default clock_timestamp(),
 primary key(task_id,ref,revision), foreign key(task_id,ref,revision)
 references lemma_life.drive_task_requests(task_id,ref,revision) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.drive_task_decisions from anon, authenticated;
alter table lemma_life.drive_task_decisions enable row level security;

create table lemma_life.drive_task_claims (
 task_id uuid not null, ref text not null, revision int not null, claim uuid not null unique, released timestamptz,
 device_id uuid not null, created_at timestamptz not null default clock_timestamp(),
 primary key(task_id,ref,revision), foreign key(task_id,ref,revision)
 references lemma_life.drive_task_decisions(task_id,ref,revision) on delete cascade
);
revoke insert, update, delete, truncate on lemma_life.drive_task_claims from anon, authenticated;
alter table lemma_life.drive_task_claims enable row level security;

create table lemma_life.drive_task_receipts (
 claim uuid primary key references lemma_life.drive_task_claims(claim) on delete cascade,
 evidence jsonb, policy_facts jsonb, outcome text not null check(outcome in ('confirmed','failed','uncertain')),
 created_at timestamptz not null default clock_timestamp(), reconciled_at timestamptz
);
revoke insert, update, delete, truncate on lemma_life.drive_task_receipts from anon, authenticated;
alter table lemma_life.drive_task_receipts enable row level security;

-- A durable audit is metadata only. The v2 binding's site is a full
-- origin. There is no signed Gecko registrable domain in the current host.
create table lemma_life.drive_action_audit (
 task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
 kind text not null check(kind in ('send','save','read_access','add','export')),
 outcome text not null check(outcome in ('approved','denied','claimed','confirmed','failed','uncertain')),
 created_at timestamptz not null default clock_timestamp(), registrable_domain text
);
revoke insert, update, delete, truncate on lemma_life.drive_action_audit from anon, authenticated;
alter table lemma_life.drive_action_audit enable row level security;

create view lemma_life.drive_requests_all with (security_invoker=true) as
 select task_id,ref,revision,digest,tier,effect,binding,consequence,actor,expires,created_at,state,review,artifact
 from lemma_life.drive_task_requests
 union all
 select task_id,ref,revision,payload->>'digest',payload->>'tier',payload->>'effect',payload->'binding',
 payload->>'consequence',payload->>'actor',expires,created_at,payload->>'state',payload->>'review',payload->'artifact'
 from lemma_life.drive_task_transient where category='request';

create function lemma_life.drive_request_state(r lemma_life.drive_requests_all,p_state text,p_review text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 if r.binding->>'profile'='private' then
  update lemma_life.drive_task_transient set payload=payload||jsonb_build_object('state',p_state,'review',coalesce(p_review,r.review))
   where task_id=r.task_id and category='request' and ref=r.ref and revision=r.revision;
 else
  update lemma_life.drive_task_requests set state=p_state,review=coalesce(p_review,r.review)
   where task_id=r.task_id and ref=r.ref and revision=r.revision;
 end if;
end
$$;
revoke all on function lemma_life.drive_request_state(lemma_life.drive_requests_all,text,text) from public,anon,authenticated,service_role;

-- Policy information travels only through the signed tab snapshot. A
-- missing result is distinct from a positive classification with no blockers.
create function lemma_life.drive_tab_policy(t lemma_life.drive_tasks,r lemma_life.drive_requests_all)
returns jsonb language sql security definer set search_path='' as $$
 select x.payload->'policy_facts' from lemma_life.drive_task_transient x
 where x.task_id=t.id and x.generation=t.generation and x.category='tab'
  and x.current_tab and x.ref=r.binding->>'tab_ref'
  and x.payload->'policy_request'=jsonb_build_object('ref',r.ref,'revision',r.revision,'digest',r.digest) and x.expires>clock_timestamp()
  and x.payload @> (r.binding-array['tab_ref','generation','file_ref','file_version'])
  and (r.binding->>'generation')::int=t.generation and lemma_life.drive_live_session(t)
$$;
revoke all on function lemma_life.drive_tab_policy(lemma_life.drive_tasks,lemma_life.drive_requests_all) from public,anon,authenticated,service_role;

-- Check the live target before issue, approval AND dispatch. A later admitted
-- artifact, a removed grant or a revoked caller invalidates the binding.
-- The original participant scopes remain valid for OS-L63. A signed task
-- attachment is separate from an agent opening a browser command channel.
alter table lemma_life.drive_task_sessions add column owner_signed boolean not null default false;
alter table lemma_life.drive_task_grants add column file_version integer
 check(file_version is null or (resource='file' and access in ('read','upload') and file_version>0));

create function lemma_life.drive_owner_browser(t lemma_life.drive_tasks,p_phone uuid,p_browser text)
returns public.life_browser_sessions language plpgsql security definer set search_path='' as $$
declare b public.life_browser_sessions;
begin
 select * into b from public.life_browser_sessions
 where user_id=t.user_id and device_id=p_phone and id::text=p_browser and mode='drive'
  and state='active' and ended_at is null and expires_at>clock_timestamp() for update;
 if not found or b.device_key_id is distinct from lemma_life.require_active_device(t.user_id,p_phone,b.generation)
 then raise exception 'Owner Drive unavailable' using errcode='42501'; end if;
 return b;
end
$$;
revoke all on function lemma_life.drive_owner_browser(lemma_life.drive_tasks,uuid,text)
 from public,anon,authenticated,service_role;

create function lemma_life.drive_phone_session(t lemma_life.drive_tasks,p_phone uuid,op text,a jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.life_browser_sessions; next_generation integer;
begin
 if (a->>'generation')::int is distinct from t.generation then
  raise exception 'Stale task generation' using errcode='42501';
 end if;
 b:=lemma_life.drive_owner_browser(t,p_phone,a->>'browser_session_ref');
 if op='session_start' and t.state in ('planning','paused') and not exists(
  select 1 from lemma_life.drive_task_sessions where browser_session_ref=b.id::text and ended is null)
 then
  next_generation:=public.drive_task_session_start(t.user_id,t.ref,null,b.id::text);
  update lemma_life.drive_task_sessions set owner_signed=true where task_id=t.id and generation=next_generation;
  return jsonb_build_object('generation',next_generation,'state','active');
 elsif op='session_end' and t.state='active' and exists(
  select 1 from lemma_life.drive_task_sessions where task_id=t.id and generation=t.generation
   and browser_session_ref=b.id::text and owner_signed and ended is null)
 then
  if public.drive_task_session_end(t.user_id,t.ref,null,'Owner ended') then
   return jsonb_build_object('generation',t.generation+1,'state','paused');
  end if;
 end if;
 raise exception 'Owner Drive unavailable' using errcode='42501';
end
$$;
revoke all on function lemma_life.drive_phone_session(lemma_life.drive_tasks,uuid,text,jsonb)
 from public,anon,authenticated,service_role;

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

create function lemma_life.drive_site_scope_live(t lemma_life.drive_tasks,p_actor uuid,p_session uuid,p_site text)
returns boolean language sql security definer set search_path='' as $$
 select lemma_life.drive_site_scope_ref(t,p_actor,p_session,p_site) is not null
$$;
revoke all on function lemma_life.drive_site_scope_live(lemma_life.drive_tasks,uuid,uuid,text)
 from public,anon,authenticated,service_role;

create function lemma_life.drive_file_scope_live(t lemma_life.drive_tasks,p_actor uuid,p_version uuid,p_access text)
returns boolean language sql security definer set search_path='' as $$
 select p_access in ('read','upload') and exists(
  select 1 from lemma_life.drive_task_participants m
  join public.life_clients c on c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active'
  join lemma_life.drive_task_grants g on g.task_id=t.id and g.participant_id=m.id and g.resource='file'
   and g.generation=t.generation and g.access=p_access and g.revoked is null and g.expires>clock_timestamp()
  join lemma_life.drive_task_files f on f.task_id=t.id and f.ref=g.resource_ref and f.state='admitted'
  join lemma_life.drive_task_file_versions v on v.task_id=t.id and v.file_id=f.id and v.id=p_version
   and v.admitted is not null and v.deleted is null and v.expires>clock_timestamp()
  where m.task_id=t.id and m.id=p_actor and m.state='active' and t.retention_until>clock_timestamp()
   and (g.file_version is null or (g.file_version=v.version and lemma_life.drive_live_session(t))))
$$;
revoke all on function lemma_life.drive_file_scope_live(lemma_life.drive_tasks,uuid,uuid,text)
 from public,anon,authenticated,service_role;

create function lemma_life.drive_owner_scope(t lemma_life.drive_tasks,m lemma_life.drive_task_participants,
 p_phone uuid,s jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a jsonb:=s->'scope'; b public.life_browser_sessions; ds lemma_life.drive_task_sessions;
 tab lemma_life.drive_task_transient; target text:=a->>'resource_ref'; permission text:=a->>'access';
 deadline timestamptz; receipt text; version_number integer;
begin
 select * into ds from lemma_life.drive_task_sessions where task_id=t.id and generation=t.generation
  and owner_signed and ended is null;
 if not found or m.task_id is distinct from t.id or m.state is distinct from 'active'
  or m.role='security' or m.principal='owner' or t.state<>'active'
 then raise exception 'Active participant required' using errcode='42501'; end if;
 b:=lemma_life.drive_owner_browser(t,p_phone,ds.browser_session_ref);
 deadline:=least(t.retention_until,b.expires_at);
 if a->>'resource'='site' and permission='read_page' and target=b.id::text
  and a-array['resource','resource_ref','access','site']='{}'::jsonb then
  select * into tab from lemma_life.drive_task_transient x where x.task_id=t.id and x.generation=t.generation
   and x.category='tab' and x.current_tab and x.expires>clock_timestamp()
   and x.payload->>'site'=a->>'site' and x.payload->>'site' like 'https://%';
  if not found then raise exception 'Live origin required' using errcode='42501'; end if;
 elsif a->>'resource'='file' and permission in ('read','upload') and jsonb_typeof(a->'file_version')='number'
  and a-array['resource','resource_ref','access','file_version']='{}'::jsonb then
  version_number:=(a->>'file_version')::int;
  -- stageFile can approve an Owner upload before the manager admits it.
  -- No file operation can read or send a staged version.
  if not exists(select 1 from lemma_life.drive_task_files f
    join lemma_life.drive_task_file_versions v on v.file_id=f.id and v.task_id=t.id
    join lemma_life.drive_task_participants author on author.id=v.offered_by and author.task_id=t.id
    where f.task_id=t.id and f.ref=target and v.version=version_number
     and v.deleted is null and v.cleanup_claim is null and v.expires>clock_timestamp()
     and (v.admitted is not null or (author.principal='owner' and v.generation=t.generation))
     and not exists(select 1 from lemma_life.drive_task_file_versions newer
      where newer.file_id=f.id and newer.version>v.version and newer.admitted is not null)
    for share of v)
  then raise exception 'File version unavailable' using errcode='42501'; end if;
 else raise exception 'Invalid participant scope' using errcode='42501';
 end if;
 insert into lemma_life.drive_transport_nonces(device_id,nonce,expires)
  values(p_phone,(s->>'statement_id')::uuid,(s->>'expires_at')::timestamptz);
 receipt:=public.drive_task_grant(t.user_id,t.ref,m.ref,t.generation,a->>'resource',target,permission,deadline);
 if version_number is not null then
  update lemma_life.drive_task_grants set file_version=version_number where ref=receipt;
 else
  insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,payload,expires)
   values(t.id,t.generation,tab.tab_ref,'scope',receipt,jsonb_build_object('site',a->>'site'),deadline);
 end if;
 return jsonb_build_object('accepted',true,'ref',m.ref,'grant',receipt,'expires_at',deadline);
end
$$;
revoke all on function lemma_life.drive_owner_scope(lemma_life.drive_tasks,lemma_life.drive_task_participants,uuid,jsonb)
 from public,anon,authenticated,service_role;

-- These compatible replacements retain OS-L63’s existing service-only ACLs.
create or replace function public.drive_file_offer(p_owner uuid,p_task text,p_client uuid,p_name text,p_hash text,p_size integer,p_mime text,p_purpose text,p_file text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; f lemma_life.drive_task_files; v lemma_life.drive_task_file_versions; ts timestamptz; path text; next_version integer; grant_expiry timestamptz;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 if p_file is null then
  if m.output_kind is distinct from p_purpose or m.output_generation is distinct from t.generation then raise exception 'Offer not approved' using errcode='42501'; end if;
  insert into lemma_life.drive_task_files(task_id,name) values(t.id,p_name) returning * into f;
  next_version:=1;
  grant_expiry:=t.retention_until;
 else
  select * into f from lemma_life.drive_task_files where task_id=t.id and ref=p_file;
  if not found then raise exception 'Offer not approved' using errcode='42501'; end if;
  select max(g.expires) into grant_expiry from lemma_life.drive_task_grants g
   where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref
   and g.file_version is null and g.access in ('upload','offer') and g.generation=t.generation and g.revoked is null and g.expires>clock_timestamp();
  if grant_expiry is null then raise exception 'Offer not approved' using errcode='42501'; end if;
  -- The task row lock serializes all offers, including simultaneous appends.
  select coalesce(max(version),0)+1 into next_version from lemma_life.drive_task_file_versions where file_id=f.id;
 end if;
 ts:=clock_timestamp();
 path:=t.ref||'/'||f.ref||'/'||replace(gen_random_uuid()::text,'-','');
 insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,expires)
 values(t.id,f.id,next_version,p_hash,p_size,p_mime,p_purpose,m.id,t.generation,'staging/'||path,'admitted/'||path,ts,ts+interval '15 minutes') returning * into v;
 return jsonb_build_object('file',f.ref,'version',v.ref,'path',v.staging_path,'expires',v.expires,'authorization_expires',least(v.expires,t.retention_until,grant_expiry));
end
$$;
grant execute on function public.drive_file_offer(uuid,text,uuid,text,text,integer,text,text,text) to service_role;

create or replace function public.drive_file_read(p_owner uuid,p_task text,p_client uuid,p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; result jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 select jsonb_build_object('path',v.object_path,'expires',least(v.expires,t.retention_until,max(g.expires))) into result
 from lemma_life.drive_task_file_versions v join lemma_life.drive_task_files f on f.id=v.file_id
 join lemma_life.drive_task_grants g on g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref and g.access='read' and g.generation=t.generation
   and (g.file_version is null or (g.file_version=v.version and lemma_life.drive_live_session(t))) and g.revoked is null and g.expires>clock_timestamp()
 where v.task_id=t.id and v.ref=p_version and v.admitted is not null and v.deleted is null and v.expires>clock_timestamp()
 group by v.object_path,v.expires;
 return result;
end
$$;
grant execute on function public.drive_file_read(uuid,text,uuid,text) to service_role;

create or replace function public.drive_file_list(p_owner uuid,p_task text,p_client uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; result jsonb;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 m:=lemma_life.drive_task_actor(t.id,p_client);
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind','file_version','ref',v.ref,'file',f.ref,'task',t.ref,'name',f.name,'version',v.version,'sha256',v.sha256,'size',v.size,'mime',v.mime,'purpose',v.purpose,'staged',v.staged,'admitted',v.admitted,'admitted_by',manager.ref,'expires',v.expires,'delete_attempts',v.delete_attempts)) order by v.staged),'[]'::jsonb) into result
 from lemma_life.drive_task_file_versions v join lemma_life.drive_task_files f on f.id=v.file_id left join lemma_life.drive_task_participants manager on manager.id=v.admitted_by
 where v.task_id=t.id and v.expires>clock_timestamp() and v.deleted is null and
 ((v.admitted is null and v.generation=t.generation and (v.offered_by=m.id or m.role='workspace')) or
 (v.admitted is not null and exists(select 1 from lemma_life.drive_task_grants g where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref and g.access='read' and g.generation=t.generation
   and (g.file_version is null or (g.file_version=v.version and lemma_life.drive_live_session(t))) and g.revoked is null and g.expires>clock_timestamp())));
 return result;
end
$$;
grant execute on function public.drive_file_list(uuid,text,uuid) to service_role;

create function lemma_life.drive_proposal_live(t lemma_life.drive_tasks,p_actor text,b jsonb)
returns boolean language sql security definer set search_path='' as $$
 select (b->>'generation')::int=t.generation and lemma_life.drive_live_session(t)
 and exists(select 1 from lemma_life.drive_task_transient tab where tab.task_id=t.id
  and tab.generation=t.generation and tab.category='tab' and tab.current_tab
  and tab.ref=b->>'tab_ref' and tab.expires>clock_timestamp()
  -- Only document identity is known before a native classification.
  -- Each new operation still needs its exact drive_tab_policy match.
  and tab.payload @> (b-array['tab_ref','generation','file_ref','file_version','frame','field','recipient']))
 and exists(select 1 from lemma_life.drive_task_participants p
  join public.life_clients c on c.user_id=t.user_id and c.oauth_client_id::text=p.principal and c.status='active'
  join lemma_life.drive_task_sessions ds on ds.task_id=t.id and ds.generation=t.generation
   and ds.owner_signed and ds.ended is null
  where p.task_id=t.id and p.ref=p_actor and p.state='active' and p.role in ('main','workspace')
  and lemma_life.drive_site_scope_live(t,p.id,ds.browser_session_ref::uuid,b->>'site')
  and (not b?'file_ref' or exists(
    select 1 from lemma_life.drive_task_files f
    join lemma_life.drive_task_file_versions v on v.task_id=t.id and v.file_id=f.id
    join lemma_life.drive_task_grants g on g.task_id=t.id and g.participant_id=p.id
     and g.resource='file' and g.resource_ref=f.ref and g.access='upload' and g.generation=t.generation
     and g.file_version=v.version
     and g.revoked is null and g.expires>clock_timestamp()
    where f.task_id=t.id and f.ref=b->>'file_ref' and f.state='admitted'
     and v.version=(b->>'file_version')::int and v.admitted is not null and v.deleted is null and v.expires>clock_timestamp()
     and not exists(select 1 from lemma_life.drive_task_file_versions newer where newer.file_id=f.id
      and newer.version>v.version and newer.admitted is not null))))
$$;
revoke all on function lemma_life.drive_proposal_live(lemma_life.drive_tasks,text,jsonb) from public,anon,authenticated,service_role;

-- Classification belongs to this request's operation and digest. A neutral
-- page observation cannot authorize an upload or another revision.
create function lemma_life.drive_request_live(t lemma_life.drive_tasks,r lemma_life.drive_requests_all)
returns boolean language sql security definer set search_path='' as $$
 select lemma_life.drive_proposal_live(t,r.actor,r.binding)
  and lemma_life.drive_tab_policy(t,r) is not distinct from '[]'::jsonb
$$;
revoke all on function lemma_life.drive_request_live(lemma_life.drive_tasks,lemma_life.drive_requests_all)
 from public,anon,authenticated,service_role;

-- The phone attests the target and the twelve adverse facts. The service
-- derives the transfer from that exact profile and operation. Saving or
-- adding Private content to a durable workspace is itself a transfer.
create function lemma_life.drive_private_transfer(r lemma_life.drive_requests_all)
returns boolean language sql immutable set search_path='' as $$
 select r.binding->>'profile'='private' and r.effect in ('send','save','add','export')
$$;
revoke all on function lemma_life.drive_private_transfer(lemma_life.drive_requests_all) from public,anon,authenticated,service_role;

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

create function lemma_life.drive_classify(t lemma_life.drive_tasks,p_tab text,x jsonb)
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
revoke all on function lemma_life.drive_classify(lemma_life.drive_tasks,text,jsonb) from public,anon,authenticated,service_role;

create function lemma_life.drive_invalidate_requests() returns trigger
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
revoke all on function lemma_life.drive_invalidate_requests() from public,anon,authenticated,service_role;
create trigger drive_tab_changed after update or delete on lemma_life.drive_task_transient
 for each row execute function lemma_life.drive_invalidate_requests();
create trigger drive_file_changed after insert or update of admitted,deleted on lemma_life.drive_task_file_versions
 for each row execute function lemma_life.drive_invalidate_requests();
create trigger drive_task_changed after update of generation on lemma_life.drive_tasks
 for each row execute function lemma_life.drive_invalidate_requests();
create trigger drive_actor_changed after update of state on lemma_life.drive_task_participants
 for each row execute function lemma_life.drive_invalidate_requests();
create trigger drive_grant_changed after update of revoked on lemma_life.drive_task_grants
 for each row execute function lemma_life.drive_invalidate_requests();

-- Bind the name, bytes and immutable version independently of any signer
-- input. Storage verifies this SHA-256 on admission. The device verifies it
-- again on download before passing bytes to the guarded field.
create function lemma_life.drive_artifact(t lemma_life.drive_tasks,b jsonb)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('file_ref',f.ref,'file_version',v.version,'version_ref',v.ref,'sha256',v.sha256,
  'name',f.name,'size',v.size,'mime',v.mime)
 from lemma_life.drive_task_files f join lemma_life.drive_task_file_versions v on v.file_id=f.id and v.task_id=t.id
 where f.task_id=t.id and f.ref=b->>'file_ref' and f.state='admitted' and v.version=(b->>'file_version')::int
  and v.admitted is not null and v.deleted is null and v.cleanup_claim is null and v.expires>clock_timestamp()
$$;
revoke all on function lemma_life.drive_artifact(lemma_life.drive_tasks,jsonb) from public,anon,authenticated,service_role;

create function public.drive_task_request(p_owner uuid,p_task text,p_client uuid,p_binding jsonb,p_effect text,
 p_tier text,p_expires timestamptz,p_replace text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 t lemma_life.drive_tasks; actor lemma_life.drive_task_participants; previous lemma_life.drive_requests_all;
 request_ref text:=replace(gen_random_uuid()::text,'-',''); rev integer:=1;
 consequence text; body jsonb; digest text;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 actor:=lemma_life.drive_task_actor(t.id,p_client);
 consequence:=case p_effect when 'send' then 'Send this file to the named site.'
  when 'save' then 'Save this file in the task workspace.' when 'read_access' then 'Allow read-only access.'
  when 'add' then 'Add this file to the task.' when 'export' then 'Keep this copy after the tab closes.' end;
 if consequence is null or p_tier not in ('tap_once','screen_lock') or p_tier is null
  or (p_effect='send' and (p_tier<>'screen_lock' or not p_binding?'file_ref'))
  or not p_binding ?& array['tab_ref','profile','tab_version','site','frame','field','recipient','generation']
  or p_binding-array['tab_ref','profile','tab_version','site','frame','field','recipient','generation','file_ref','file_version']<>'{}'
  or (p_binding?'file_ref')<>(p_binding?'file_version') or jsonb_strip_nulls(p_binding)<>p_binding
  or p_expires is null or p_expires<=clock_timestamp() or p_expires>least(t.retention_until,clock_timestamp()+interval '30 minutes')
  or lemma_life.drive_proposal_live(t,actor.ref,p_binding) is not true
 then raise exception 'Target unavailable' using errcode='42501'; end if;
 if p_replace is not null then
  select * into previous from lemma_life.drive_requests_all where task_id=t.id and ref=p_replace order by revision desc limit 1;
  if not found or previous.actor<>actor.ref or previous.state not in ('classifying','waiting','stale','cancelled','expired')
   or previous.binding->>'profile'<>p_binding->>'profile' or previous.binding->>'tab_ref'<>p_binding->>'tab_ref'
  then raise exception 'Replacement refused'; end if;
  perform lemma_life.drive_request_state(previous,'replaced');
  request_ref:=previous.ref; rev:=previous.revision+1;
 end if;
 -- The request itself identifies the approved recipient. Neither an agent
 -- nor an earlier observation can choose a recipient for a new send.
 if p_effect='send' then p_binding:=jsonb_set(p_binding,'{recipient}',to_jsonb(request_ref)); end if;
 -- PostgreSQL's JSONB representation fixes key order. The phone signs the
 -- server-supplied digest verbatim. Dates use UTC regardless of session zone.
 body:=jsonb_build_object('task',t.ref,'ref',request_ref,'revision',rev,'actor',actor.ref,'binding',p_binding,
  'effect',p_effect,'tier',p_tier,'consequence',consequence,'expires_at',to_char(p_expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
 if p_binding?'file_ref' then
  body:=body||jsonb_build_object('artifact',lemma_life.drive_artifact(t,p_binding));
  if jsonb_typeof(body->'artifact')<>'object' then raise exception 'Artifact unavailable' using errcode='42501'; end if;
 end if;
 digest:=encode(sha256(convert_to(body::text,'UTF8')),'hex');
 body:=body||jsonb_build_object('digest',digest,'state','classifying','review','unneeded');
 if p_binding->>'profile'='private' then
  insert into lemma_life.drive_task_transient(task_id,generation,tab_ref,category,ref,revision,payload,expires)
   values(t.id,t.generation,p_binding->>'tab_ref','request',request_ref,rev,body,p_expires);
 else
  insert into lemma_life.drive_task_requests(task_id,ref,revision,digest,tier,effect,binding,consequence,actor,expires,state,artifact)
   values(t.id,request_ref,rev,digest,p_tier,p_effect,p_binding,consequence,actor.ref,p_expires,'classifying',body->'artifact');
 end if;
 return jsonb_build_object('ref',request_ref,'revision',rev,'digest',digest);
end
$$;
revoke all on function public.drive_task_request(uuid,text,uuid,jsonb,text,text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.drive_task_request(uuid,text,uuid,jsonb,text,text,timestamptz,text) to service_role;

-- First-party session only. Approval and transport keys are distinct even
-- when enrolled on the same device. Re-read the key under lock on commit.
create function public.drive_device_authority(p_owner uuid,p_auth_session uuid,p_device uuid,p_enrollment uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare point bytea; result jsonb;
begin
 if not exists(select 1 from auth.sessions s where s.id=p_auth_session and s.user_id=p_owner
    and s.oauth_client_id is null and (s.not_after is null or s.not_after>clock_timestamp()))
  or not exists(select 1 from public.settings where user_id=p_owner and flags->'driveTasks'='true'::jsonb)
 then return null; end if;
 select jsonb_build_object('publicKey',encode(k.public_key,'hex'),'keyId',k.key_id)
 into result from public.app_devices d join public.life_device_keys k on k.user_id=d.user_id and k.app_device_id=d.id
 where d.user_id=p_owner and d.id=p_device and d.platform='android' and k.purpose='device' and k.revoked_at is null
 for share of k;
 if result is null or p_enrollment is null then return result; end if;
 select decode(translate(substr(a.approval_key,8),'-_','+/'),'base64') into point
 from public.app_device_approval_keys a where a.id=p_enrollment and a.device_id=p_device and a.user_id=p_owner
  and a.retired_at is null for share;
 if point is null or encode(point,'hex')=result->>'publicKey' then return null; end if;
 return jsonb_build_object('publicKey',encode(point,'hex'),'keyId',lemma_life.compressed_p256_key_id(point));
end
$$;
revoke all on function public.drive_device_authority(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.drive_device_authority(uuid,uuid,uuid,uuid) to service_role;

create function lemma_life.drive_require_device(p_owner uuid,p_auth_session uuid,p_statement jsonb,p_approval boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare authority jsonb; phone uuid:=(p_statement->>'device_id')::uuid; supported boolean:=false;
begin
 if p_approval is distinct from (p_statement->>'enrollment_id' is not null)
 or p_statement->>'action' is null or p_statement->>'statement_id' is null
 or ((p_statement->>'expires_at')::timestamptz>clock_timestamp()) is not true
 then raise exception 'Statement unavailable' using errcode='42501'; end if;
 authority:=public.drive_device_authority(p_owner,p_auth_session,phone,(p_statement->>'enrollment_id')::uuid);
 if authority is null or authority->>'keyId' is distinct from p_statement->>'key_id' then
  raise exception 'Device unavailable' using errcode='42501'; end if;
 -- A signed emergency Stop never starts work and must remain available
 -- after a capability downgrade. All other operations require Drive task support
 -- from this device's current transport key, including approval-key calls.
 if not p_approval and p_statement->>'domain'='lemma.drive-device.v1' and p_statement->>'action'='stop'
 then return phone; end if;
 if to_regclass('lemma_life.drive_device_capabilities') is not null then
  execute 'select exists(select 1 from lemma_life.drive_device_capabilities c join public.life_device_keys k
   on k.id=c.device_key_id and k.user_id=c.user_id and k.app_device_id=c.device_id
   where c.user_id=$1 and c.device_id=$2 and k.purpose=''device'' and k.revoked_at is null
   and c.capabilities @> array[''drive_task_v1''] for share of c)' into supported using p_owner,phone;
 end if;
 if supported is not true then raise exception 'Phone update required' using errcode='42501'; end if;
 return phone;
end
$$;
revoke all on function lemma_life.drive_require_device(uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;

-- Only this phone can recover an in-flight assignment. A status response
-- never revives authority after the approved scope, artifact or key changes.
create function lemma_life.drive_execution_live(t lemma_life.drive_tasks,r lemma_life.drive_requests_all,phone uuid,sid uuid)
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
revoke all on function lemma_life.drive_execution_live(lemma_life.drive_tasks,lemma_life.drive_requests_all,uuid,uuid)
 from public,anon,authenticated,service_role;

create function lemma_life.drive_record_action(t lemma_life.drive_tasks,r lemma_life.drive_requests_all,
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
revoke all on function lemma_life.drive_record_action(lemma_life.drive_tasks,lemma_life.drive_requests_all,uuid,jsonb)
 from public,anon,authenticated,service_role;

-- The reference alone conveys no authority. Resolve the participant's exact
-- immutable invitation scope and epoch under the same lock as confirmation.
create function lemma_life.drive_participant_digest(t lemma_life.drive_tasks,p lemma_life.drive_task_participants)
returns text language sql security definer set search_path='' as $$
 select encode(sha256(convert_to(jsonb_build_object('task',t.ref,'generation',t.generation,'ref',p.ref,
  'principal',p.principal,'role',p.role,'epoch',p.epoch,'reports_to',p.reports_to,'inputs',i.input_file_refs,
  'output',i.output_kind,'expires',extract(epoch from i.expires))::text,'UTF8')),'hex')
 from lemma_life.drive_task_invitations i where i.task_id=t.id and i.reserved_by=p.id and i.retired is null
 union all
 -- OS-L65 creates Main directly from a verified OAuth chat. Never use this
 -- branch to substitute for a consumed, stale or retired invitation.
 select encode(sha256(convert_to(jsonb_build_object('task',t.ref,'generation',t.generation,'ref',p.ref,
  'principal',p.principal,'role',p.role,'epoch',p.epoch,'joined',extract(epoch from p.joined),
  'reports_to',p.reports_to,'output',p.output_kind,'output_generation',p.output_generation,
  'expires',extract(epoch from t.retention_until))::text,'UTF8')),'hex')
 where p.task_id=t.id and p.role='main' and p.state='active' and p.joined is not null
  and not exists(select 1 from lemma_life.drive_task_invitations i where i.task_id=t.id and i.reserved_by=p.id)
  and exists(select 1 from public.life_clients c where c.user_id=t.user_id and c.oauth_client_id::text=p.principal
   and c.status='active')
$$;
revoke all on function lemma_life.drive_participant_digest(lemma_life.drive_tasks,lemma_life.drive_task_participants)
 from public,anon,authenticated,service_role;

create function public.drive_owner_apply(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; r lemma_life.drive_requests_all; actor lemma_life.drive_task_participants;
 phone uuid; act text:=p_statement->>'action'; accepted boolean;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,true);
 if (p_statement->>'generation')::int is distinct from t.generation then raise exception 'Expired generation'; end if;
 if p_statement->>'domain'='drive-decision-v1' and act in ('approve','deny') then
  select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_statement->>'ref' order by revision desc limit 1;
  return lemma_life.drive_record_action(t,r,phone,p_statement);
 elsif p_statement->>'domain'='drive-participant-v1' and act in ('confirm','decline','revoke','grant_scope') then
  select * into actor from lemma_life.drive_task_participants where task_id=t.id and ref=p_statement->>'ref';
  if not found or actor.role='security' or actor.epoch is distinct from (p_statement->>'revision')::int
   or p_statement->>'digest' is null or p_statement->>'digest' is distinct from lemma_life.drive_participant_digest(t,actor)
  then raise exception 'Participant scope changed'; end if;
  if act='grant_scope' then return lemma_life.drive_owner_scope(t,actor,phone,p_statement); end if;
  if act='revoke' then accepted:=public.drive_task_revoke(t.user_id,t.ref,actor.ref);
  else accepted:=public.drive_task_confirm_participant(t.user_id,t.ref,actor.ref,act='confirm'); end if;
  return jsonb_build_object('accepted',accepted,'ref',actor.ref);
 end if;
 raise exception 'Operation unavailable' using errcode='42501';
end
$$;
revoke all on function public.drive_owner_apply(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_owner_apply(uuid,uuid,jsonb) to service_role;

-- The executing phone uses its ordinary transport key for a claim or receipt.
-- These calls cannot sign an approval, even with a valid owner session.
create function public.drive_phone_execution(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; r lemma_life.drive_requests_all; phone uuid;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
 if p_statement->>'domain' is distinct from 'lemma.drive-device.v1' or p_statement->>'action' not in ('claim','receipt','reconcile')
 then raise exception 'Execution statement required' using errcode='42501'; end if;
 select * into r from lemma_life.drive_requests_all where task_id=t.id and ref=p_statement->>'ref' order by revision desc limit 1;
 if (p_statement->>'action'='claim' or p_statement->>'outcome'='confirmed')
  and lemma_life.drive_execution_live(t,r,phone,p_auth_session) is not true
 then raise exception 'Execution authority expired' using errcode='42501'; end if;
 return lemma_life.drive_record_action(t,r,phone,p_statement);
end
$$;
revoke all on function public.drive_phone_execution(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_phone_execution(uuid,uuid,jsonb) to service_role;

-- An Owner staging a source needs no OAuth client. Other uploads keep the
-- exact client check, generation, purpose, grant and cleanup restrictions.
create or replace function public.drive_file_upload_target(p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; m lemma_life.drive_task_participants; v lemma_life.drive_task_file_versions;
 f lemma_life.drive_task_files; grant_expiry timestamptz;
begin
 select d.* into t from lemma_life.drive_tasks d join lemma_life.drive_task_file_versions w on w.task_id=d.id where w.ref=p_version;
 if not found then return null; end if;
 t:=lemma_life.drive_task_lock(t.user_id,t.ref);
 select * into v from lemma_life.drive_task_file_versions where task_id=t.id and ref=p_version and generation=t.generation
  and admitted is null and deleted is null and cleanup_claim is null and expires>clock_timestamp();
 if not found then return null; end if;
 select * into m from lemma_life.drive_task_participants where id=v.offered_by and task_id=t.id and state='active';
 if not found then return null; end if;
 if m.principal<>'owner' and not exists(select 1 from public.life_clients c where c.user_id=t.user_id and c.oauth_client_id::text=m.principal and c.status='active') then return null; end if;
 if v.version=1 then
  if m.output_kind is distinct from v.purpose or m.output_generation is distinct from t.generation then return null; end if;
  grant_expiry:=t.retention_until;
 else
  select * into f from lemma_life.drive_task_files where id=v.file_id and task_id=t.id;
  select max(g.expires) into grant_expiry from lemma_life.drive_task_grants g
   where g.task_id=t.id and g.participant_id=m.id and g.resource='file' and g.resource_ref=f.ref
   and g.file_version is null and g.access in ('upload','offer') and g.generation=t.generation and g.revoked is null and g.expires>clock_timestamp();
  if grant_expiry is null then return null; end if;
 end if;
 return jsonb_build_object('path',v.staging_path,'expires',least(v.expires,t.retention_until,grant_expiry),'size',v.size,'mime',v.mime);
end
$$;

create function lemma_life.drive_owner_offer(t lemma_life.drive_tasks,a jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m lemma_life.drive_task_participants; f lemma_life.drive_task_files; v lemma_life.drive_task_file_versions;
 path text; ts timestamptz:=clock_timestamp();
begin
 select * into m from lemma_life.drive_task_participants where task_id=t.id and principal='owner' and state='active';
 if not found then
  insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined,output_kind,output_generation)
   values(t.id,'owner','workspace','Owner','active',ts,'source',t.generation) returning * into m;
 else
  update lemma_life.drive_task_participants set output_kind='source',output_generation=t.generation where id=m.id;
 end if;
 insert into lemma_life.drive_task_files(task_id,name) values(t.id,a->>'name') returning * into f;
 path:=t.ref||'/'||f.ref||'/'||replace(gen_random_uuid()::text,'-','');
 insert into lemma_life.drive_task_file_versions(task_id,file_id,version,sha256,size,mime,purpose,offered_by,generation,staging_path,object_path,staged,expires)
  values(t.id,f.id,1,a->>'sha256',(a->>'size')::int,a->>'mime','source',m.id,t.generation,
  'staging/'||path,'admitted/'||path,ts,ts+interval '15 minutes') returning * into v;
 return jsonb_build_object('file',f.ref,'version',v.ref,'expires',least(v.expires,t.retention_until));
end
$$;
revoke all on function lemma_life.drive_owner_offer(lemma_life.drive_tasks,jsonb) from public,anon,authenticated,service_role;

-- This call is made twice by the trusted device relay. The first pass
-- authorizes URL creation. The second rechecks all facts after the Storage
-- call and consumes the single release under the same task lock.
create function public.drive_claim_file(p_owner uuid,p_auth_session uuid,p_statement jsonb,p_release boolean)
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
revoke all on function public.drive_claim_file(uuid,uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.drive_claim_file(uuid,uuid,jsonb,boolean) to service_role;

create function lemma_life.drive_phone_status(t lemma_life.drive_tasks,phone uuid,sid uuid)
returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('task',t.ref,'generation',t.generation,'state',t.state,
  'browser_session_ref',(select ds.browser_session_ref from lemma_life.drive_task_sessions ds
    where ds.task_id=t.id and ds.generation=t.generation and ds.ended is null and lemma_life.drive_live_session(t)),
  'participants',coalesce((select jsonb_agg(jsonb_build_object('ref',p.ref,'role',p.role,'revision',p.epoch,
    'display_name',p.display_name,'state',p.state,'digest',lemma_life.drive_participant_digest(t,p),
    'expires_at',case when p.state='requested' then i.expires else t.retention_until end,
    'inputs',i.input_file_refs,'output',i.output_kind))
   from lemma_life.drive_task_participants p left join lemma_life.drive_task_invitations i on i.task_id=t.id and i.reserved_by=p.id
   where p.task_id=t.id and p.state in ('requested','active') and p.principal<>'owner'
    and (p.state='active' or (i.retired is null and i.expires>clock_timestamp()))),'[]'::jsonb),
  'pending_classifications',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('ref',r.ref,'revision',r.revision,
    'digest',r.digest,'effect',r.effect,'binding',r.binding,'expires_at',r.expires,'file',r.artifact->'name',
    'sha256',r.artifact->'sha256','size',r.artifact->'size','mime',r.artifact->'mime')) order by r.created_at)
   from lemma_life.drive_requests_all r where r.task_id=t.id and r.state='classifying'
    and r.expires>clock_timestamp() and lemma_life.drive_proposal_live(t,r.actor,r.binding)
    and r.artifact is not distinct from lemma_life.drive_artifact(t,r.binding)),'[]'::jsonb),
  'requests',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('task',t.ref,'ref',r.ref,'revision',r.revision,
    'actor',r.actor,'digest',r.digest,'tier',r.tier,'effect',r.effect,'binding',r.binding,
    'file',r.artifact->'name','sha256',r.artifact->'sha256','size',r.artifact->'size','mime',r.artifact->'mime',
    'consequence',r.consequence,'expires_at',r.expires,
    'state',case when r.state in ('waiting','approved') and r.expires<=clock_timestamp() then 'expired'
     when r.state='waiting' and not lemma_life.drive_request_live(t,r) then 'stale'
     when r.state in ('approved','claimed','uncertain') and not authority.live then 'stale'
     else r.state end,'transient',r.binding->>'profile'='private','review',r.review,
    'claim',case when authority.live then
     coalesce(c.claim::text,y.payload->>'claim') end,
    'released',case when authority.live then
     case when c.claim is not null then c.released is not null when y.payload is not null then y.payload?'released' end end,
    'receipt',case when r.binding->>'profile'='private' then x.payload when d.claim is not null
     then jsonb_build_object('claim',d.claim,'outcome',d.outcome,'evidence',d.evidence) end)) order by r.created_at desc)
   from lemma_life.drive_requests_all r
   cross join lateral (select case when r.state in ('approved','claimed','uncertain') then
     lemma_life.drive_execution_live(t,r,phone,sid) is true else false end as live) authority
   left join lemma_life.drive_task_claims c on c.task_id=t.id and c.ref=r.ref and c.revision=r.revision
   left join lemma_life.drive_task_receipts d on d.claim=c.claim
   left join lemma_life.drive_task_transient y on y.task_id=t.id and y.ref=r.ref and y.revision=r.revision
    and y.category='claim' and y.expires>clock_timestamp()
   left join lemma_life.drive_task_transient x on x.task_id=t.id and x.ref=r.ref and x.revision=r.revision
    and x.category='receipt' and x.expires>clock_timestamp()
   where r.task_id=t.id and r.state<>'classifying' and (r.binding->>'profile'='personal' or (lemma_life.drive_live_session(t)
    and r.expires>clock_timestamp() and exists(select 1 from lemma_life.drive_task_transient tab
    where tab.task_id=t.id and tab.ref=r.binding->>'tab_ref' and tab.category='tab' and tab.expires>clock_timestamp())))),'[]'::jsonb))
$$;
revoke all on function lemma_life.drive_phone_status(lemma_life.drive_tasks,uuid,uuid) from public,anon,authenticated,service_role;

-- A replay cannot repeat a side effect. Keep only a random transport nonce
-- and expiry, never Private arguments, signed bytes, target or outcome.
create unlogged table lemma_life.drive_transport_nonces (
 device_id uuid not null references public.app_devices(id) on delete cascade,
 nonce uuid not null, expires timestamptz not null, primary key(device_id,nonce)
);
revoke insert, update, delete, truncate on lemma_life.drive_transport_nonces from anon, authenticated;
alter table lemma_life.drive_transport_nonces enable row level security;

create function public.drive_phone_action(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t lemma_life.drive_tasks; phone uuid; op text:=p_statement->>'action'; a jsonb:=p_statement->'args';
 result jsonb;
begin
 phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,false);
 if p_statement->>'domain' is distinct from 'lemma.drive-device.v1' then raise exception 'Invalid channel'; end if;
 delete from lemma_life.drive_transport_nonces where expires<=clock_timestamp();
 insert into lemma_life.drive_transport_nonces(device_id,nonce,expires)
  values(phone,(p_statement->>'statement_id')::uuid,(p_statement->>'expires_at')::timestamptz);
 if op='stop' then return to_jsonb(public.drive_task_stop(p_owner,p_statement->>'task','Owner stopped')); end if;
 if op='create' then
  return jsonb_build_object('ref',public.drive_task_create(p_owner,a->>'title',a->>'goal',a->>'brief',clock_timestamp()+interval '24 hours'));
 end if;
 t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
 if t.state='active' and not exists(select 1 from lemma_life.drive_task_sessions s join public.life_browser_sessions b
  on b.id::text=s.browser_session_ref and b.user_id=t.user_id and b.device_id=phone
  where s.task_id=t.id and s.ended is null and s.generation=t.generation) then raise exception 'Wrong phone'; end if;
 if op in ('session_start','session_end') then return lemma_life.drive_phone_session(t,phone,op,a); end if;
 if op='offer' then return lemma_life.drive_owner_offer(t,a); end if;
 if op='tab' then
  return to_jsonb(public.drive_task_tab(p_owner,t.ref,(a->>'generation')::int,a->>'tab_ref',nullif(a->'snapshot','null'::jsonb)));
 elsif op='events' then
  return public.drive_task_events_read(p_owner,t.ref,null,coalesce((a->>'after')::bigint,0));
 elsif op='status' then
  return lemma_life.drive_phone_status(t,phone,p_auth_session);
 elsif op='say' then
  if a#>>'{body,kind}'='answer' and exists(select 1 from lemma_life.drive_task_transient x
    where x.task_id=t.id and x.category='case' and x.payload->>'answer_to'=a#>>'{body,answer_to}') then
   return lemma_life.drive_security_answer(t,phone,a);
  end if;
  result:=public.drive_task_event_post(p_owner,t.ref,null,a->'body',array(select jsonb_array_elements_text(a->'to')),
    a->>'tab_ref',a->>'profile',(a->>'generation')::int);
  return result;
 end if;
 raise exception 'Invalid operation' using errcode='42501';
end
$$;
revoke all on function public.drive_phone_action(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drive_phone_action(uuid,uuid,jsonb) to service_role;


-- The stable, device-only sidecar exposes a live reference and no body.
-- Private responses never enter the Inbox's history sources.
create function public.drive_inbox_rows()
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
revoke all on function public.drive_inbox_rows() from public,anon,authenticated,service_role;
grant execute on function public.drive_inbox_rows() to authenticated;

-- Preserve F11's view signature and its existing six arms verbatim.
create or replace view public.approval_inbox with (security_invoker=true) as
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
  case when p.ai_category_undone_at is not null then 'rejected' when p.status='accepted' then 'approved'
    when p.status in ('withdrawn','superseded') or (p.status='pending' and p.expires_at<=statement_timestamp()) then 'expired'
    else p.status end,
  false,p.expires_at,p.decided_by,case when p.ai_category_undone_at is null and p.ai_category_undo_until>statement_timestamp() then p.ai_category_undo_until end,p.created_at,
  jsonb_build_object('family','money','kind',p.kind,'id',p.id,'patch',p.patch,'effects',p.effects,'citations',p.citations,
    'version',p.version) || case when p.kind='categorise' then jsonb_build_object('transactions',coalesce((
      select jsonb_agg(jsonb_build_object(
        'entry_no',e.entry_no,'merchant',coalesce(e.merchant_text,cp.name_text,''),'value_on',e.value_on,
        'amount_minor',posting.amount_minor,'currency',posting.currency,
        'categories',case when item.value ? 'splits' then coalesce((
          select jsonb_agg(jsonb_build_object('label',category.label_text,
            'amount_minor',split.value->'amountBaseMinor') order by split.ordinal)
          from jsonb_array_elements(case when jsonb_typeof(item.value->'splits')='array'
            then item.value->'splits' else '[]'::jsonb end) with ordinality split(value,ordinal)
          left join public.money_categories category on category.user_id=p.user_id
            and category.id::text=split.value->>'categoryId'
        ),'[]'::jsonb) else jsonb_build_array(jsonb_build_object('label',(
          select category.label_text from public.money_categories category
            where category.user_id=p.user_id and category.key=item.value->>'categoryKey'
        ),'amount_minor',null)) end
      ) order by item.ordinal)
      from jsonb_array_elements(case when jsonb_typeof(p.patch->'items')='array'
        then p.patch->'items' else '[]'::jsonb end) with ordinality item(value,ordinal)
      -- Preserve an unresolved item as null facts. Never cast untrusted references
      -- or silently omit one item and leave an apparently complete batch preview.
      left join public.money_entries e on e.user_id=p.user_id and e.entry_no::text=item.value->>'entryNo'
      left join public.money_counterparties cp on cp.user_id=p.user_id and cp.id=e.counterparty_id
      -- Match the existing entry read model: the account posting is the amount;
      -- the balanced sum of all ledger postings would hide the transaction as zero.
      left join lateral (select amount_minor,currency from public.money_postings posting
        where posting.user_id=p.user_id and posting.entry_id=e.id and posting.account_id is not null
        order by posting.amount_minor,posting.id limit 1) posting on true
    ),'[]'::jsonb)) else '{}'::jsonb end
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
from public.ai_browser_approval_rows() b
union all
select 'drive_request:'||d.ref||':'||d.revision,'drive_request','drive_request','Review on your phone',
  'Open the pending Drive card.',null,'Drive',null,null,null,
  'pending',true,d.expires,null,null,d.created_at,
  jsonb_build_object('family','drive_request','kind','drive_request','id',d.ref,'task',d.task,
    'revision',d.revision,'digest',d.digest,'action','open_phone')
from public.drive_inbox_rows() d;
