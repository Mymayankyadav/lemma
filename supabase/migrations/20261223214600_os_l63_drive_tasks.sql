-- OS-L63: independent task records. All write entrypoints are service-only.
create table lemma_life.drive_tasks (
 id uuid primary key default gen_random_uuid(),
 ref text not null unique default replace(gen_random_uuid()::text,'-','') check(ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 user_id uuid not null references auth.users(id),
 title text not null check(char_length(title) between 1 and 80),
 goal text not null check(char_length(goal) between 1 and 500),
 public_brief text check(char_length(public_brief)<=500),
 goal_revision integer not null default 1 check(goal_revision>0),
 state text not null default 'planning' check(state in ('planning','active','paused','closed')),
 generation integer not null default 0 check(generation>=0),
 retention_until timestamptz not null check(isfinite(retention_until)),
 closed_reason text check(char_length(closed_reason) between 1 and 500),
 check((state='closed')=(closed_reason is not null))
);
revoke insert, update, delete, truncate on lemma_life.drive_tasks from anon, authenticated;
create table lemma_life.drive_task_sessions (
 id uuid primary key default gen_random_uuid(), task_id uuid not null references lemma_life.drive_tasks(id),
 generation integer not null check(generation>=0),
 browser_session_ref text not null check(browser_session_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 started timestamptz not null default clock_timestamp(), ended timestamptz, end_reason text,
 check((ended is null)=(end_reason is null))
);
revoke insert, update, delete, truncate on lemma_life.drive_task_sessions from anon, authenticated;
create unique index drive_task_one_session on lemma_life.drive_task_sessions(task_id) where ended is null;
create table lemma_life.drive_task_participants (
 id uuid primary key default gen_random_uuid(),
 ref text not null unique default replace(gen_random_uuid()::text,'-','') check(ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 task_id uuid not null references lemma_life.drive_tasks(id),
 principal text not null check(principal='owner' or principal ~ '^[A-Za-z0-9_-]{8,96}$'),
 role text not null check(role in ('main','reviewer','workspace','security','worker')),
 display_name text not null check(char_length(display_name) between 1 and 40 and btrim(display_name)<>''),
 reports_to uuid,
 host_capabilities text[] not null default '{}' check(cardinality(host_capabilities)<=32),
 output_kind text check(output_kind in ('source','derived','checkpoint','export')),
 output_generation integer check(output_generation>=0),
 state text not null default 'requested' check(state in ('requested','active','revoked','closed','expired')),
 epoch integer not null default 1 check(epoch>0), joined timestamptz, ended timestamptz,
 unique(task_id,id), unique(task_id,display_name),
 foreign key(task_id,reports_to) references lemma_life.drive_task_participants(task_id,id),
 check(role<>'worker' or reports_to is not null),
 check(state<>'active' or (joined is not null and ended is null))
);
revoke insert, update, delete, truncate on lemma_life.drive_task_participants from anon, authenticated;
create unique index drive_task_live_principal on lemma_life.drive_task_participants(task_id,principal) where state in ('requested','active');
create unique index drive_task_live_main on lemma_life.drive_task_participants(task_id) where role='main' and state in ('requested','active');
create table lemma_life.drive_task_grants (
 id uuid primary key default gen_random_uuid(),
 ref text not null unique default replace(gen_random_uuid()::text,'-','') check(ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 task_id uuid not null references lemma_life.drive_tasks(id), participant_id uuid not null,
 resource text not null check(resource in ('file','site','case')),
 resource_ref text not null check(resource_ref ~ '^[A-Za-z0-9_-]{8,96}$'),
 access text not null check(access in ('read','upload','offer','read_page')),
 expires timestamptz not null check(isfinite(expires)), revoked timestamptz,
 check((resource='file' and access in ('read','upload','offer')) or (resource='site' and access='read_page') or (resource='case' and access='read')),
 generation integer not null check(generation>=0),
 foreign key(task_id,participant_id) references lemma_life.drive_task_participants(task_id,id)
);
revoke insert, update, delete, truncate on lemma_life.drive_task_grants from anon, authenticated;
create index drive_task_grant_lookup on lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access) where revoked is null;
create table lemma_life.drive_task_invitations (
 id uuid primary key default gen_random_uuid(),
 task_id uuid not null references lemma_life.drive_tasks(id),
 generation integer not null check(generation>=0),
 role text not null check(role in ('main','reviewer','workspace','security','worker')),
 input_file_refs text[] not null default '{}' check(cardinality(input_file_refs)<=100),
 output_kind text check(output_kind in ('source','derived','checkpoint','export')),
 reports_to uuid, reference_hash bytea not null unique check(octet_length(reference_hash)=32),
 expires timestamptz not null default (clock_timestamp()+interval '5 minutes') check(isfinite(expires)),
 reserved_by uuid, consumed timestamptz, retired timestamptz,
 foreign key(task_id,reports_to) references lemma_life.drive_task_participants(task_id,id),
 foreign key(task_id,reserved_by) references lemma_life.drive_task_participants(task_id,id),
 check(role<>'worker' or reports_to is not null)
);
revoke insert, update, delete, truncate on lemma_life.drive_task_invitations from anon, authenticated;
create index drive_task_invitation_expiry on lemma_life.drive_task_invitations(task_id,expires) where retired is null;
alter table lemma_life.drive_tasks enable row level security;
grant select on lemma_life.drive_tasks to authenticated;
create policy drive_tasks_owner on lemma_life.drive_tasks for select to authenticated using (user_id = (select lemma_life.first_party_owner()));
alter table lemma_life.drive_task_sessions enable row level security;
grant select on lemma_life.drive_task_sessions to authenticated;
create policy drive_task_sessions_owner on lemma_life.drive_task_sessions for select to authenticated using (exists(select 1 from lemma_life.drive_tasks t where t.id=task_id and t.user_id=(select lemma_life.first_party_owner())));
alter table lemma_life.drive_task_participants enable row level security;
grant select on lemma_life.drive_task_participants to authenticated;
create policy drive_task_participants_owner on lemma_life.drive_task_participants for select to authenticated using (exists(select 1 from lemma_life.drive_tasks t where t.id=task_id and t.user_id=(select lemma_life.first_party_owner())));
alter table lemma_life.drive_task_grants enable row level security;
grant select on lemma_life.drive_task_grants to authenticated;
create policy drive_task_grants_owner on lemma_life.drive_task_grants for select to authenticated using (exists(select 1 from lemma_life.drive_tasks t where t.id=task_id and t.user_id=(select lemma_life.first_party_owner())));
alter table lemma_life.drive_task_invitations enable row level security;
grant select on lemma_life.drive_task_invitations to authenticated;
create policy drive_task_invitations_owner on lemma_life.drive_task_invitations for select to authenticated using (exists(select 1 from lemma_life.drive_tasks t where t.id=task_id and t.user_id=(select lemma_life.first_party_owner())));

create function lemma_life.drive_task_lock(p_owner uuid,p_task text) returns lemma_life.drive_tasks
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks;
begin
 select * into t from lemma_life.drive_tasks where user_id=p_owner and ref=p_task for update;
 if not found or t.state='closed' or t.retention_until<=clock_timestamp() then raise exception 'Task unavailable' using errcode='42501'; end if;
 return t;
end
$$;
revoke all on function lemma_life.drive_task_lock(uuid,text) from public, anon, authenticated, service_role;

create function lemma_life.drive_task_actor(p_task uuid,p_client uuid) returns lemma_life.drive_task_participants
language plpgsql security definer set search_path = '' as $$
declare p lemma_life.drive_task_participants;
begin
 select m.* into p from lemma_life.drive_task_participants m join lemma_life.drive_tasks t on t.id=m.task_id
 where m.task_id=p_task and m.principal=p_client::text and m.state='active'
 and exists(select 1 from public.life_clients c where c.user_id=t.user_id and c.oauth_client_id=p_client and c.status='active');
 if not found then raise exception 'Task membership required' using errcode='42501'; end if;
 return p;
end
$$;
revoke all on function lemma_life.drive_task_actor(uuid,uuid) from public, anon, authenticated, service_role;

create function public.drive_task_create(p_owner uuid,p_title text,p_goal text,p_brief text,p_retention timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks;
begin
 if p_retention<=clock_timestamp() then raise exception 'Invalid retention'; end if;
 insert into lemma_life.drive_tasks(user_id,title,goal,public_brief,retention_until)
 values(p_owner,p_title,p_goal,p_brief,p_retention) returning * into t;
 return t.ref;
end
$$;
revoke all on function public.drive_task_create(uuid,text,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_create(uuid,text,text,text,timestamptz) to service_role;

create function public.drive_task_session_start(p_owner uuid,p_task text,p_client uuid,p_browser text) returns integer
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; p lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_client is not null then p:=lemma_life.drive_task_actor(t.id,p_client); if p.role<>'main' then raise exception 'Main required' using errcode='42501'; end if; end if;
 if not exists(select 1 from public.life_browser_sessions s where s.user_id=p_owner and s.id::text=p_browser and s.mode='drive' and s.state='active' and s.expires_at>clock_timestamp()
 and (p_client is null or exists(select 1 from public.life_clients c where c.user_id=p_owner and c.id=s.client_id and c.oauth_client_id=p_client and c.status='active'))) then raise exception 'Browser unavailable' using errcode='42501'; end if;
 update lemma_life.drive_tasks set generation=generation+1,state='active' where id=t.id returning * into t;
 insert into lemma_life.drive_task_sessions(task_id,generation,browser_session_ref) values(t.id,t.generation,p_browser);
 update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=t.id and revoked is null;
 update lemma_life.drive_task_invitations set retired=clock_timestamp() where task_id=t.id and retired is null and consumed is null;
 update lemma_life.drive_task_participants set state='expired',ended=clock_timestamp(),epoch=epoch+1 where task_id=t.id and state='requested';
 return t.generation;
end
$$;
revoke all on function public.drive_task_session_start(uuid,text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_session_start(uuid,text,uuid,text) to service_role;

create function public.drive_task_session_end(p_owner uuid,p_task text,p_client uuid,p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; p lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_client is not null then p:=lemma_life.drive_task_actor(t.id,p_client); if p.role<>'main' then raise exception 'Main required' using errcode='42501'; end if; end if;
 update lemma_life.drive_task_sessions set ended=clock_timestamp(),end_reason=p_reason where task_id=t.id and ended is null;
 if not found then return false; end if;
 update lemma_life.drive_tasks set state='paused',generation=generation+1 where id=t.id;
 update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=t.id and revoked is null;
 update lemma_life.drive_task_invitations set retired=clock_timestamp() where task_id=t.id and retired is null and consumed is null;
 update lemma_life.drive_task_participants set state='expired',ended=clock_timestamp(),epoch=epoch+1 where task_id=t.id and state='requested';
 return true;
end
$$;
revoke all on function public.drive_task_session_end(uuid,text,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_session_end(uuid,text,uuid,text) to service_role;

create function public.drive_task_invite(p_owner uuid,p_task text,p_client uuid,p_role text,p_inputs text[],p_output text,p_reports text) returns text
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; p lemma_life.drive_task_participants; manager uuid; token text;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_client is not null then p:=lemma_life.drive_task_actor(t.id,p_client); if p.role<>'main' or p_role='main' then raise exception 'Main required' using errcode='42501'; end if; end if;
 if p_inputs is null or cardinality(p_inputs)>100 or exists(select 1 from unnest(p_inputs) r where r is null or r !~ '^[A-Za-z0-9_-]{8,96}$') then raise exception 'Invalid input scope'; end if;
 if p_reports is not null then
 select id into manager from lemma_life.drive_task_participants where task_id=t.id and ref=p_reports and role='main' and state='active';
 if not found then raise exception 'Main unavailable'; end if;
 end if;
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 insert into lemma_life.drive_task_invitations(task_id,generation,role,input_file_refs,output_kind,reports_to,reference_hash)
 values(t.id,t.generation,p_role,p_inputs,p_output,manager,sha256(convert_to(token,'UTF8')));
 return token;
end
$$;
revoke all on function public.drive_task_invite(uuid,text,uuid,text,text[],text,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_invite(uuid,text,uuid,text,text[],text,text) to service_role;

create function public.drive_task_join(p_owner uuid,p_task text,p_client uuid,p_token text,p_name text,p_capabilities text[]) returns text
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; i lemma_life.drive_task_invitations; p lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 -- Retire outstanding expired invitations before allocating either live index.
 -- The task lock also serializes confirmation and other membership changes.
 with expired as (
  update lemma_life.drive_task_invitations set retired=clock_timestamp()
  where task_id=t.id and retired is null and consumed is null and expires<=clock_timestamp()
  returning reserved_by
 )
 update lemma_life.drive_task_participants m set state='expired',ended=clock_timestamp(),epoch=epoch+1
 where m.task_id=t.id and m.state='requested' and m.id in (select reserved_by from expired);
 if not exists(select 1 from public.life_clients c where c.user_id=p_owner and c.oauth_client_id=p_client and c.status='active') then raise exception 'Verified client required' using errcode='42501'; end if;
 if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,96}$' or p_capabilities is null or cardinality(p_capabilities)>32 or exists(select 1 from unnest(p_capabilities) c where c is null or char_length(c) not between 1 and 80) then raise exception 'Invalid invitation'; end if;
 select * into i from lemma_life.drive_task_invitations where task_id=t.id and reference_hash=sha256(convert_to(p_token,'UTF8')) for update;
 if not found or i.retired is not null or i.consumed is not null or i.reserved_by is not null then return null; end if;
 if i.generation<>t.generation or i.expires<=clock_timestamp() then update lemma_life.drive_task_invitations set retired=clock_timestamp() where id=i.id; return null; end if;
 insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,reports_to,host_capabilities,output_kind)
 values(t.id,p_client::text,i.role,p_name,i.reports_to,p_capabilities,i.output_kind) returning * into p;
 update lemma_life.drive_task_invitations set reserved_by=p.id where id=i.id;
 return p.ref;
end
$$;
revoke all on function public.drive_task_join(uuid,text,uuid,text,text,text[]) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_join(uuid,text,uuid,text,text,text[]) to service_role;

create function public.drive_task_confirm_participant(p_owner uuid,p_task text,p_participant text,p_approve boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; p lemma_life.drive_task_participants; i lemma_life.drive_task_invitations;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 select * into p from lemma_life.drive_task_participants where task_id=t.id and ref=p_participant and state='requested';
 if not found then return false; end if;
 select * into i from lemma_life.drive_task_invitations where task_id=t.id and reserved_by=p.id and retired is null and consumed is null;
 if not found then return false; end if;
 if p_approve is distinct from true or i.generation<>t.generation or i.expires<=clock_timestamp() or not exists(select 1 from public.life_clients c where c.user_id=p_owner and c.oauth_client_id::text=p.principal and c.status='active') or (p.reports_to is not null and not exists(select 1 from lemma_life.drive_task_participants m where m.id=p.reports_to and m.state='active' and m.role='main')) then
 update lemma_life.drive_task_invitations set retired=clock_timestamp() where id=i.id;
 update lemma_life.drive_task_participants set state=case when i.expires<=clock_timestamp() then 'expired' else 'revoked' end,ended=clock_timestamp(),epoch=epoch+1 where id=p.id;
 return false;
 end if;
 update lemma_life.drive_task_invitations set consumed=clock_timestamp() where id=i.id;
 update lemma_life.drive_task_participants set state='active',joined=clock_timestamp(),output_generation=case when output_kind is not null then t.generation end where id=p.id;
 insert into lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access,expires,generation)
 select t.id,p.id,'file',r,'read',t.retention_until,t.generation from unnest(i.input_file_refs) r;
 return true;
end
$$;
revoke all on function public.drive_task_confirm_participant(uuid,text,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_confirm_participant(uuid,text,text,boolean) to service_role;

create function public.drive_task_revoke(p_owner uuid,p_task text,p_participant text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; p lemma_life.drive_task_participants;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 select * into p from lemma_life.drive_task_participants where task_id=t.id and ref=p_participant and state in ('active','requested');
 if not found then return false; end if;
 update lemma_life.drive_task_participants set state='revoked',ended=clock_timestamp(),epoch=epoch+1 where task_id=t.id and (id=p.id or reports_to=p.id) and state in ('active','requested');
 update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=t.id and revoked is null and participant_id in(select id from lemma_life.drive_task_participants where task_id=t.id and state='revoked');
 update lemma_life.drive_task_invitations set retired=clock_timestamp() where task_id=t.id and retired is null and (reports_to=p.id or reserved_by in(select id from lemma_life.drive_task_participants where task_id=t.id and state='revoked'));
 return true;
end
$$;
revoke all on function public.drive_task_revoke(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_revoke(uuid,text,text) to service_role;

create function public.drive_task_stop(p_owner uuid,p_task text,p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks;
begin
 select * into t from lemma_life.drive_tasks where user_id=p_owner and ref=p_task and state<>'closed' for update;
 if not found then raise exception 'Task unavailable' using errcode='42501'; end if;
 update lemma_life.drive_tasks set state='closed',generation=generation+1,closed_reason=p_reason where id=t.id;
 update lemma_life.drive_task_sessions set ended=clock_timestamp(),end_reason=p_reason where task_id=t.id and ended is null;
 update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=t.id and revoked is null;
 update lemma_life.drive_task_participants set state='closed',ended=clock_timestamp(),epoch=epoch+1 where task_id=t.id and state in ('active','requested');
 update lemma_life.drive_task_invitations set retired=clock_timestamp() where task_id=t.id and retired is null;
 return true;
end
$$;
revoke all on function public.drive_task_stop(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_stop(uuid,text,text) to service_role;

create function public.drive_task_member(p_owner uuid,p_task text,p_client uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p lemma_life.drive_task_participants;
begin
 select m.* into p from lemma_life.drive_task_participants m join lemma_life.drive_tasks t on t.id=m.task_id
 where t.user_id=p_owner and t.ref=p_task and t.state<>'closed' and t.retention_until>clock_timestamp() and m.principal=p_client::text and m.state='active'
 and exists(select 1 from public.life_clients c where c.user_id=p_owner and c.oauth_client_id=p_client and c.status='active');
 if not found then return null; end if;
 return jsonb_strip_nulls(jsonb_build_object('kind','participant','ref',p.ref,'task',p_task,'role',p.role,'display_name',p.display_name,'state',p.state,'epoch',p.epoch,'host_capabilities',p.host_capabilities,'joined',p.joined,'reports_to',(select ref from lemma_life.drive_task_participants where id=p.reports_to)));
end
$$;
revoke all on function public.drive_task_member(uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_member(uuid,text,uuid) to service_role;

-- Device-channel-only grant decisions. The signed owner statement must carry
-- the generation displayed on the phone; a later session never inherits it.
create function public.drive_task_grant(p_owner uuid,p_task text,p_participant text,p_generation integer,
 p_resource text,p_resource_ref text,p_access text,p_expires timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks; p lemma_life.drive_task_participants; result text;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_generation is distinct from t.generation or p_expires is null or not isfinite(p_expires)
 or p_expires<=clock_timestamp() or p_expires>t.retention_until then raise exception 'Grant unavailable' using errcode='42501'; end if;
 select * into p from lemma_life.drive_task_participants m where m.task_id=t.id and m.ref=p_participant and m.state='active'
 and exists(select 1 from public.life_clients c where c.user_id=p_owner and c.oauth_client_id::text=m.principal and c.status='active');
 if not found then raise exception 'Participant unavailable' using errcode='42501'; end if;
 insert into lemma_life.drive_task_grants(task_id,participant_id,resource,resource_ref,access,expires,generation)
 values(t.id,p.id,p_resource,p_resource_ref,p_access,p_expires,t.generation) returning ref into result;
 return result;
end
$$;
revoke all on function public.drive_task_grant(uuid,text,text,integer,text,text,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_grant(uuid,text,text,integer,text,text,text,timestamptz) to service_role;

create function public.drive_task_revoke_grant(p_owner uuid,p_task text,p_grant text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=t.id and ref=p_grant and revoked is null;
 return found;
end
$$;
revoke all on function public.drive_task_revoke_grant(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_revoke_grant(uuid,text,text) to service_role;

create function public.drive_task_approve_output(p_owner uuid,p_task text,p_participant text,p_generation integer,p_kind text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare t lemma_life.drive_tasks;
begin
 t:=lemma_life.drive_task_lock(p_owner,p_task);
 if p_generation is distinct from t.generation then raise exception 'Task generation changed' using errcode='42501'; end if;
 update lemma_life.drive_task_participants m set output_kind=p_kind,output_generation=case when p_kind is not null then t.generation end
 where m.task_id=t.id and m.ref=p_participant and m.state='active'
 and exists(select 1 from public.life_clients c where c.user_id=p_owner and c.oauth_client_id::text=m.principal and c.status='active');
 return found;
end
$$;
revoke all on function public.drive_task_approve_output(uuid,text,text,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_task_approve_output(uuid,text,text,integer,text) to service_role;
