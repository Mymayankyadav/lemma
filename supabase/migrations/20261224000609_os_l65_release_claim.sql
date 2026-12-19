-- A released profile-aware action has no second execution path. Keep only
-- the verification facts required for its original claim. No command text,
-- URL, snapshot, raw target, response body or image enters this table.
create unlogged table lemma_life.drive_browser_claims (
 user_id uuid not null, command_id uuid not null, request_key uuid not null, expires_at timestamptz not null,
 step_count integer not null check(step_count between 1 and 5), target_hashes text[] not null,
 task_ref text, generation integer, binding text,
 primary key(user_id,command_id), unique(user_id,request_key),
 foreign key(user_id,command_id) references lemma_life.browser_v3_commands(user_id,command_id) on delete cascade,
 check ((task_ref is null)=(generation is null) and (task_ref is null)=(binding is null))
);
revoke insert, update, delete, truncate on lemma_life.drive_browser_claims from anon, authenticated;
alter table lemma_life.drive_browser_claims enable row level security;
create index drive_browser_claims_expiry on lemma_life.drive_browser_claims(expires_at);

-- life_browser_release marks the wait before it releases the call, then
-- retires its task binding and scrubs the original unlogged handoff.
create function lemma_life.drive_retain_claim() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into lemma_life.drive_browser_claims(user_id,command_id,request_key,expires_at,step_count,target_hashes,
   task_ref,generation,binding)
 select v.user_id,v.command_id,v.request_key,least(w.owner_until,c.expires_at),jsonb_array_length(h.args->'steps'),
  array(select encode(sha256(convert_to(step->>'target_ref','UTF8')),'hex')
     from jsonb_array_elements(h.args->'steps') step where step ? 'target_ref'),
  h.args->>'task_ref',(h.args->>'generation')::integer,d.binding
 from lemma_life.browser_v3_commands v join lemma_life.drive_browser_handoff h using(user_id,command_id)
 join lemma_life.browser_owner_waits w using(user_id,request_key)
 left join lemma_life.drive_browser_bindings d using(user_id,request_key)
 join public.life_device_commands c on (c.user_id,c.id)=(v.user_id,v.command_id)
 where (v.user_id,v.command_id,v.request_key)=(new.user_id,new.command_id,new.request_key)
  and v.tab_profiles and v.private_step and h.payload is null and w.waiting and w.delivered_at is null
  and w.progress_at is null and least(w.owner_until,c.expires_at)>clock_timestamp()
  and c.status='claimed' and c.kind='act' and c.args->'drive_protocol'='3'
  and jsonb_array_length(h.args->'steps')=cardinality(new.step_kinds)
  and not exists(select 1 from jsonb_array_elements(h.args->'steps') step where step->>'kind'='secure_fill');
 return new;
end
$$;
revoke all on function lemma_life.drive_retain_claim() from public,anon,authenticated,service_role;
create trigger drive_retain_claim after update of released_at on lemma_life.browser_calls
 for each row when (old.released_at is null and new.released_at is not null and new.operation='act')
 execute function lemma_life.drive_retain_claim();

-- Acquire the task lock before the Life locks as at admission and release.
-- Recheck after waiting. The underlying live_phone_command also revalidates
-- the original command, grant, client, key, session, generation and attachment.
create function lemma_life.drive_claim_access(p_owner uuid,p_command uuid,p_url text)
returns boolean language plpgsql security definer set search_path='' as $$
declare claim record; permission jsonb;
begin
 select h.*,b.session_id,a.oauth_client_id into claim
 from lemma_life.drive_browser_claims h join lemma_life.browser_calls b using(user_id,request_key,command_id)
 join public.life_clients a on (a.user_id,a.id)=(b.user_id,b.client_id)
 join lemma_life.browser_bindings d on (d.user_id,d.session_id,d.client_id,d.grant_id,d.attachment_version)=
    (b.user_id,b.session_id,b.client_id,b.grant_id,b.attachment_version)
 join lemma_life.browser_owner_waits w on (w.user_id,w.request_key)=(b.user_id,b.request_key)
 where (h.user_id,h.command_id)=(p_owner,p_command) and b.released_at is not null and w.waiting
  and w.delivered_at is null and least(w.owner_until,h.expires_at)>clock_timestamp();
 if not found then return false; end if;
 if claim.task_ref is null then return lemma_life.drive_browser_unlinked(p_owner,claim.session_id,p_command); end if;
 permission:=lemma_life.drive_browser_access(p_owner,claim.oauth_client_id,claim.session_id,
    jsonb_build_object('task_ref',claim.task_ref,'generation',claim.generation));
 return permission->>'code'='allowed' and claim.binding=permission->>'binding'
   and (p_url is null or substring(p_url from '^https://[^/?#]+')=permission->>'site');
end
$$;
revoke all on function lemma_life.drive_claim_access(uuid,uuid,text) from public,anon,authenticated,service_role;

create function lemma_life.drive_retire_claim() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 delete from lemma_life.drive_browser_claims where (user_id,command_id)=(new.user_id,new.id);
 return new;
end
$$;
revoke all on function lemma_life.drive_retire_claim() from public,anon,authenticated,service_role;
create trigger drive_retire_claim after update on public.life_device_commands
 for each row when (old.status='claimed' and new.status in ('cancelled','failed','expired'))
 execute function lemma_life.drive_retire_claim();

-- Settle only an already claimed, released profile-aware v3 act. The v2
-- approval path remains separate: a v3 receipt cannot settle a secure fill,
-- approve a payment or record a passkey event. The edge checks the signed
-- wire bytes against this command and the enrolled P-256 device key first.
create function lemma_life.drive_settle_claim(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
 p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 claim lemma_life.drive_browser_claims;
 command public.life_device_commands;
 reduced jsonb;
 steps jsonb:=p_payload->'results';
 completed timestamptz;
begin
 if not lemma_life.rule_session(p_owner,p_auth_session) then return false; end if;
 select * into claim from lemma_life.drive_browser_claims where (user_id,command_id)=(p_owner,p_command);
 if not found then return false; end if;
 if claim.task_ref is not null and lemma_life.drive_claim_access(p_owner,p_command,p_payload#>>'{page,url}') is not true
 then return false; end if;
 perform 1 from public.life_policy where user_id=p_owner and enabled for update;
 if not found then return false; end if;
 perform 1 from auth.sessions s where (s.user_id,s.id)=(p_owner,p_auth_session)
   and s.oauth_client_id is null and (s.not_after is null or s.not_after>clock_timestamp()) for share;
 if not found then return false; end if;
 command:=lemma_life.live_phone_command(p_owner,p_command,true);
 if command.id is null or command.status<>'claimed' or command.kind<>'act' or command.args->'drive_protocol' is distinct from '3'::jsonb
   or command.version is distinct from p_version or p_completed_at is null or p_signature is null
   or octet_length(p_result_sha256) is distinct from 32 or not lemma_life.is_a5_result_signature(p_signature)
   or p_completed_at not between date_trunc('second',command.claimed_at) and date_trunc('second',clock_timestamp())
   or not exists(select 1 from public.life_device_keys d where (d.user_id,d.id,d.key_id)=(p_owner,command.device_key_id,p_key)
     and d.revoked_at is null)
   or lemma_life.drive_claim_access(p_owner,p_command,p_payload#>>'{page,url}') is not true
 then return false; end if;

 -- The only persisted result is a bounded list of positions and outcomes.
 if p_outcome is null or p_outcome not in ('done','refused','stale_ref','paused') then return false; end if;
 if p_payload->>'kind'='steps' then
  if jsonb_typeof(steps) is distinct from 'array' or jsonb_array_length(steps) not between 1 and claim.step_count
    or (p_outcome='done' and jsonb_array_length(steps)<>claim.step_count)
    or exists(select 1 from jsonb_array_elements(steps) with ordinality a(step,n)
     where step->'step_index' is distinct from to_jsonb(n-1) or
      (step->>'outcome'=case when n<jsonb_array_length(steps) or p_outcome='done' then 'applied' else p_outcome end
       or (p_outcome='paused' and step->>'outcome'='applied')) is not true)
  then return false; end if;
 elsif (p_outcome='refused' and p_payload ? 'code' and p_payload-array['code']='{}') or
    (p_outcome='stale_ref' and p_payload-array['target_ref']='{}' and
      encode(sha256(convert_to(p_payload->>'target_ref','UTF8')),'hex')=any(claim.target_hashes))
 then steps:='[]';
 else return false;
 end if;
 select jsonb_build_object('kind','steps','results',coalesce(jsonb_agg(jsonb_build_object('step_index',n-1,
    'outcome',step->>'outcome') order by n),'[]')) into reduced
 from jsonb_array_elements(steps) with ordinality a(step,n);

 if least(command.expires_at,claim.expires_at)<=clock_timestamp() then return false; end if;
 completed:=greatest(command.claimed_at,p_completed_at);
 insert into public.life_device_results(user_id,command_id,outcome,payload,completed_at,result_sha256,signature)
   values(p_owner,p_command,p_outcome,reduced,completed,p_result_sha256,p_signature) on conflict do nothing;
 if not found then return false; end if;
 update public.life_device_commands set status='done' where (user_id,id)=(p_owner,p_command);
 update lemma_life.mcp_browser_step_receipts r set outcome=step->>'outcome'
 from jsonb_array_elements(reduced->'results') with ordinality a(step,n)
 where (r.user_id,r.request_key,r.position)=(p_owner,claim.request_key,n) and r.outcome='unreported';
 update lemma_life.browser_step_details d set outcome=r.outcome
 from lemma_life.mcp_browser_step_receipts r where (d.user_id,d.request_key,d.position)=(r.user_id,r.request_key,r.position)
  and (r.user_id,r.request_key)=(p_owner,claim.request_key) and d.outcome='unreported';
 if claim.task_ref is null then
  delete from lemma_life.drive_browser_claims where (user_id,command_id)=(p_owner,p_command);
 else
  -- Ordinary next cannot collect a task result even after an unlink. Only
  -- the task-bound reader may consume it under the original binding.
  update lemma_life.browser_owner_waits set waiting=false where (user_id,request_key)=(p_owner,claim.request_key);
  update lemma_life.drive_browser_claims set target_hashes='{}' where (user_id,command_id)=(p_owner,p_command);
 end if;
 perform lemma_life.record_mcp_phone_activity(p_owner,command.device_key_id,completed);
 return true;
end
$$;
revoke all on function lemma_life.drive_settle_claim(uuid,uuid,uuid,text,timestamptz,text,jsonb,bigint,bytea,bytea)
 from public,anon,authenticated,service_role;

-- The calling task-read RPC has already validated and locked the current
-- permissions. Match every original binding before observing or consuming
-- the minimized continuation. An unrelated task sees no row.
create function lemma_life.drive_retained_next(p_owner uuid,p_client uuid,p_auth_session uuid,p_session uuid,
 p_grant uuid,p_attachment bigint,p_task text,p_generation integer,p_binding text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare claim record; projected jsonb;
begin
 select h.*,c.status,r.outcome,r.payload,r.result_sha256,w.owner_until into claim
 from lemma_life.drive_browser_claims h join lemma_life.browser_calls b using(user_id,request_key,command_id)
 join lemma_life.browser_owner_waits w using(user_id,request_key)
 join public.life_device_commands c on (c.user_id,c.id,c.grant_id,c.session_id)=(h.user_id,h.command_id,b.grant_id,b.session_id)
 left join public.life_device_results r on (r.user_id,r.command_id)=(c.user_id,c.id)
 where (b.user_id,b.client_id,b.calling_session,b.session_id,b.grant_id,b.attachment_version)=
    (p_owner,p_client,p_auth_session,p_session,p_grant,p_attachment)
  and (h.task_ref,h.generation,h.binding)=(p_task,p_generation,p_binding)
  and b.released_at is not null and w.delivered_at is null
 order by w.claim_until limit 1 for update of w,h;
 if not found then return null; end if;
 if least(claim.expires_at,claim.owner_until)>clock_timestamp() then
  if claim.status='claimed' then return '{"code":"waiting_for_owner"}'; end if;
  if claim.status='done' and claim.result_sha256 is not null and claim.payload->>'kind'='steps'
   and claim.outcome in ('done','refused','paused','stale_ref') then
   projected:=jsonb_build_object('session',p_session,'untrusted',true,'payload',claim.payload);
  end if;
 end if;
 update lemma_life.browser_owner_waits set delivered_at=clock_timestamp() where (user_id,request_key)=(p_owner,claim.request_key);
 delete from lemma_life.drive_browser_claims where (user_id,command_id)=(p_owner,claim.command_id);
 if projected is null then return '{"code":"expired"}'; end if;
 if claim.outcome='done' then return jsonb_build_object('value',projected||'{"status":"done"}'); end if;
 return jsonb_build_object('code',claim.outcome,'details',projected);
end
$$;
revoke all on function lemma_life.drive_retained_next(uuid,uuid,uuid,uuid,uuid,bigint,text,integer,text)
 from public,anon,authenticated,service_role;

create or replace function public.life_phone_result_authority(p_owner uuid,p_auth_session uuid,p_command uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  command public.life_device_commands;
  enrolled public.life_device_keys;
  result jsonb;
  claim lemma_life.drive_browser_claims;
begin
  if not lemma_life.rule_session(p_owner,p_auth_session) then return null; end if;
  select * into claim from lemma_life.drive_browser_claims where (user_id,command_id)=(p_owner,p_command);
  if claim.task_ref is not null and lemma_life.drive_claim_access(p_owner,p_command,null) is not true then return null; end if;
  command := lemma_life.live_phone_command(p_owner,p_command,true);
  if command.id is null or command.status not in ('claimed','done') then return null; end if;
  select * into enrolled from public.life_device_keys where (user_id,id) = (p_owner,command.device_key_id);
  if claim.command_id is not null then
    if command.status<>'claimed' or lemma_life.drive_claim_access(p_owner,p_command,null) is not true then return null; end if;
    -- This internal witness is never sent as a command to the phone.
    return jsonb_build_object('keyId',enrolled.key_id,'publicKey',encode(enrolled.public_key,'hex'),
      'version',command.version,'tab_profiles',true,
      'retained',jsonb_build_object('count',claim.step_count,'targets',claim.target_hashes),
      'command',jsonb_build_object('kind','act','protocol_version',3,'command_id',command.id,
        'device_id',command.device_id,'session_id',command.session_id,'correlation_id',claim.request_key));
  end if;
  result := jsonb_build_object('command',lemma_life.phone_command_json(command),'keyId',enrolled.key_id,'version',command.version,
    'publicKey',encode(enrolled.public_key,'hex'));
  if exists (select 1 from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (p_owner,p_command)) then
    result := result || (select jsonb_build_object('siteInventory',jsonb_build_object('rulesKeyId',s.rules_key_ref,
      'defaultsRevision',s.defaults_revision)) from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (p_owner,p_command));
  end if;
  if exists (select 1 from lemma_life.site_access_requests r where (r.user_id,r.command_id) = (p_owner,p_command))
    or exists (select 1 from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (p_owner,p_command)) then
    result := result || jsonb_build_object('siteGrant',lemma_life.site_access_grant_authority(p_owner,command.device_id));
  end if;
  if exists(select 1 from lemma_life.browser_v3_commands v where (v.user_id,v.command_id)=(p_owner,p_command)
      and v.tab_profiles) then
    if not exists(select 1 from lemma_life.drive_browser_handoff h where (h.user_id,h.command_id)=(p_owner,p_command)
      and h.payload is null) then return null; end if;
    result:=result || '{"tab_profiles":true}'::jsonb;
  end if;
  return result;
end
$$;

create or replace function public.life_record_browser_v3_result(p_owner uuid,p_auth_session uuid,p_command uuid,p_key text,
  p_completed_at timestamptz,p_outcome text,p_payload jsonb,p_version bigint,p_result_sha256 bytea,p_signature bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  reduced jsonb;
begin
  if not exists (select 1 from lemma_life.browser_v3_commands v
    where (v.user_id,v.command_id) = (p_owner,p_command)) then return false; end if;
  if exists(select 1 from lemma_life.drive_browser_claims where (user_id,command_id)=(p_owner,p_command)) then
    return lemma_life.drive_settle_claim(p_owner,p_auth_session,p_command,p_key,p_completed_at,p_outcome,
      p_payload,p_version,p_result_sha256,p_signature);
  end if;
  reduced := case p_payload->>'kind'
    when 'screenshot' then jsonb_build_object('kind','screenshot','screenshot',
      jsonb_build_object('id',p_payload#>'{screenshot,id}'))
    when 'steps' then jsonb_build_object('kind','steps','results',(select jsonb_agg(
      jsonb_build_object('step_index',s->'step_index','outcome',s->'outcome') order by n)
      from jsonb_array_elements(p_payload->'results') with ordinality a(s,n)))
    else jsonb_build_object('kind',p_payload->'kind') end;
  if public.life_record_phone_result(p_owner,p_auth_session,p_command,p_key,p_completed_at,p_outcome,
      reduced,p_version,p_result_sha256,p_signature) is not true then return false; end if;
  update lemma_life.browser_v3_commands v set payload = p_payload
    where (v.user_id,v.command_id) = (p_owner,p_command) and v.payload is null and exists (
      select 1 from lemma_life.browser_calls b where (b.user_id,b.request_key) = (v.user_id,v.request_key)
        and b.released_at is null);
  return found or exists (select 1 from lemma_life.browser_v3_commands v
    where (v.user_id,v.command_id) = (p_owner,p_command) and v.payload = p_payload);
end
$$;

create or replace function public.life_cobrowse_cleanup(p_secret text,p_finish boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  now_at timestamptz := clock_timestamp();
  paths jsonb := '[]'::jsonb;
  candidate text;
begin
  if current_setting('role',true) is distinct from 'service_role' or not exists (
    select 1 from lemma_life.cobrowse_cleanup_secret k where k.secret = p_secret
  ) then return null; end if;
  perform lemma_life.purge_cobrowse_rows(now_at);
  delete from lemma_life.drive_browser_claims where expires_at<=now_at;
  delete from lemma_life.drive_browser_bindings where created_at<=now_at-interval '3 minutes';
  delete from lemma_life.drive_browser_handoff where created_at<=now_at-interval '3 minutes';
  if p_finish is true or to_regclass('storage.objects') is null then return jsonb_build_object('paths',paths); end if;
  for candidate in select o.name from storage.objects o left join public.life_owner_captures c on c.image_path = o.name
    where o.bucket_id = 'owner-captures'
      and ((o.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and ((not c.pinned and c.expires_at <= now_at) or (c.id is null and o.created_at <= now_at - interval '1 hour'))
      ) or (o.name ~ '^browser-screens/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
        and o.created_at <= now_at - interval '24 hours')
       or (o.name ~ '^browser-private/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'
        and o.created_at <= now_at - interval '3 minutes'))
    order by (o.name like 'browser-private/%') desc,o.created_at,o.name limit 100
  loop
    -- Pair this with the writer's path lock and recheck after acquiring it.
    -- A known old orphan cannot be attached to new metadata by a late retry.
    if pg_try_advisory_xact_lock(hashtextextended('lemma:owner-capture:' || candidate,0))
      and not exists (select 1 from public.life_owner_captures c where c.image_path = candidate
        and (c.pinned or c.expires_at > now_at)) then
      paths := paths || to_jsonb(candidate);
    end if;
  end loop;
  return jsonb_build_object('paths',paths);
end
$$;
