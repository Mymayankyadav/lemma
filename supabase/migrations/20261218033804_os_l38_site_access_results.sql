create function lemma_life.site_access_audit_signature(p_signature text)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
  der bytea;
begin
  if octet_length(p_signature) not between 12 and 96 or p_signature !~ '^[A-Za-z0-9+/]+={0,2}$' then return false; end if;
  der := decode(p_signature,'base64');
  return lemma_life.is_a5_result_signature(der) and replace(encode(der,'base64'),chr(10),'') = p_signature;
exception when invalid_parameter_value then
  return false;
end
$$;
revoke all on function lemma_life.site_access_audit_signature(text) from public, anon, authenticated, service_role;

-- The gateway verifies B27's two signatures. This transaction rechecks the
-- pinned enrollment and revocation tombstones before storing signed evidence.
create function lemma_life.mirror_verified_site_grant(p_owner uuid,p_phone uuid,p_origin text,p_session text,
  p_not_before timestamptz,p_result jsonb,p_completed_at timestamptz)
returns boolean language plpgsql set search_path = '' as $$
declare
  proof jsonb := p_result->'proof';
  verification jsonb := p_result->'_site_grant_authority';
  statement text := proof->>'statement';
  fields text[] := string_to_array(statement,chr(10));
  level_name text := p_result->>'level';
  duration_name text := p_result->>'duration';
  grant_ref text := p_result->>'grant_id';
  granted_at timestamptz;
  expires_at timestamptz;
  authority jsonb;
begin
  if p_result - array['request_id','status','origin','level','duration','grant_id','proof','_site_grant_authority'] <> '{}'::jsonb
    or jsonb_typeof(proof) is distinct from 'object'
    or proof - array['statement','signature_base64','passkey_signature_base64','approval_key_id'] <> '{}'::jsonb
    or octet_length(statement) not between 1 and 1024 or cardinality(fields) is distinct from 12 or fields[12] <> ''
    or fields[1] <> 'org.lemma.browser.rules/site-grant/v1' or fields[2] is distinct from grant_ref
    or (grant_ref collate pg_catalog."C" ~ '^[a-z0-9_-]{1,64}$') is not true
    or fields[3] <> p_owner::text or fields[4] <> p_phone::text or fields[5] <> p_origin
    or fields[6] is distinct from (case level_name when 'read-only' then 'reference' when 'everyday' then 'general' end)
    or (duration_name in ('session','until-revoked')) is not true or fields[7] <> duration_name
    or fields[8] <> (case when duration_name = 'session' then p_session else '' end)
    or (duration_name = 'session' and (p_session collate pg_catalog."C" ~ '^[a-z0-9_-]{1,64}$') is not true)
    or fields[9] !~ '^(0|[1-9][0-9]{0,11})$' or fields[10] !~ '^(0|[1-9][0-9]{0,11})$'
    or lemma_life.site_access_audit_signature(proof->>'signature_base64') is not true
    or lemma_life.site_access_audit_signature(proof->>'passkey_signature_base64') is not true then return false; end if;

  authority := lemma_life.site_access_grant_authority(p_owner,p_phone);
  if authority is null or fields[11] is distinct from authority->>'defaultsRevision'
    or proof->>'approval_key_id' is distinct from authority->>'approvalKeyId'
    or (verification->>'rulesKeyId',verification->>'approvalKeyId',verification->>'approvalEnrollmentId') is distinct from
      (authority->>'rulesKeyId',authority->>'approvalKeyId',authority->>'approvalEnrollmentId') then return false; end if;
  granted_at := to_timestamp(fields[9]::bigint);
  expires_at := to_timestamp(fields[10]::bigint);
  if granted_at not between date_trunc('second',p_not_before) and date_trunc('second',p_completed_at)
    or granted_at > clock_timestamp() or expires_at <= clock_timestamp() or expires_at <= granted_at
    or (duration_name = 'session' and expires_at - granted_at > interval '24 hours')
    or (duration_name = 'until-revoked' and fields[10] <> '253402300799')
    or exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id::text) = (p_owner,p_session)
      and (s.device_id <> p_phone or s.ended_at is not null or s.expires_at <= clock_timestamp()))
    or exists (select 1 from lemma_life.site_access_revocations r where (r.user_id,r.origin) = (p_owner,p_origin)
      and (r.grant_id = grant_ref or (r.grant_id is null and not lemma_life.site_access_restored(p_owner,p_origin,r.revoked_at))
        or r.revoked_at >= granted_at)) then return false; end if;

  insert into public.life_site_grants(user_id,grant_id,origin,phone_id,session_id,level,duration,granted_at,expires_at,
    signed_statement,rules_signature,approval_signature,rules_key_id,approval_key_id)
    values (p_owner,grant_ref,p_origin,p_phone,case when duration_name = 'session' then p_session end,
      level_name,duration_name,granted_at,expires_at,statement,proof->>'signature_base64',proof->>'passkey_signature_base64',
      authority->>'rulesKeyId',authority->>'approvalKeyId') on conflict (user_id,grant_id) do nothing;
  if found then
    if not p_result ? 'request_id' then
      insert into lemma_life.site_access_audit(user_id,operation,outcome,origin,source,tool,summary,level,duration)
        values (p_owner,'grant','allowed',p_origin,'phone','browser_request_site','Granted site access',level_name,duration_name);
    end if;
    return true;
  end if;
  -- A full snapshot can repeat the same active grant, but never revive its ID.
  return exists (select 1 from public.life_site_grants g where (g.user_id,g.grant_id,g.phone_id,g.signed_statement) =
    (p_owner,grant_ref,p_phone,statement) and g.revoked_at is null);
end
$$;
revoke all on function lemma_life.mirror_verified_site_grant(uuid,uuid,text,text,timestamptz,jsonb,timestamptz)
  from public, anon, authenticated, service_role;

create function lemma_life.record_site_access_snapshot(p_sync lemma_life.site_access_syncs,p_payload jsonb,
  p_completed_at timestamptz,p_digest bytea,p_signature bytea)
returns void language plpgsql set search_path = '' as $$
declare
  pin jsonb := p_payload->'_site_inventory_authority';
  item jsonb;
  signed_session text;
begin
  if p_payload - array['defaults_revision','installed','grants','_site_inventory_authority'] <> '{}'::jsonb
    or p_payload->>'defaults_revision' is distinct from p_sync.defaults_revision
    or (pin->>'rulesKeyId',pin->>'defaultsRevision') is distinct from (p_sync.rules_key_ref,p_sync.defaults_revision)
    or jsonb_typeof(p_payload->'installed') is distinct from 'array' or jsonb_typeof(p_payload->'grants') is distinct from 'array'
    or jsonb_array_length(p_payload->'installed') > 500 or jsonb_array_length(p_payload->'grants') > 100
    or not exists (select 1 from public.life_device_keys r where (r.user_id,r.id,r.purpose) = (p_sync.user_id,p_sync.rules_key_id,'rules')
      and r.revoked_at is null and r.key_id = p_sync.rules_key_ref and r.installed_defaults_revision = p_sync.defaults_revision)
    or exists (select 1 from jsonb_array_elements(p_payload->'installed') v group by v->>'origin' having count(*) > 1)
    or exists (select 1 from jsonb_array_elements(p_payload->'grants') v group by v->>'grant_id' having count(*) > 1) then
    raise exception 'Invalid signed site inventory' using errcode = '42501';
  end if;
  perform 1 from public.life_device_keys r where (r.user_id,r.id,r.purpose) = (p_sync.user_id,p_sync.rules_key_id,'rules')
    and r.revoked_at is null and r.key_id = p_sync.rules_key_ref and r.installed_defaults_revision = p_sync.defaults_revision for share;
  if not found then raise exception 'Site inventory enrollment changed' using errcode = '42501'; end if;
  for item in select value from jsonb_array_elements(p_payload->'grants')
  loop
    signed_session := (string_to_array(item#>>'{proof,statement}',chr(10)))[8];
    if not lemma_life.mirror_verified_site_grant(p_sync.user_id,p_sync.phone_id,item->>'origin',signed_session,'epoch',item,p_completed_at) then
      raise exception 'Invalid signed local site grant' using errcode = '42501';
    end if;
  end loop;
  delete from lemma_life.site_access_inventory where (user_id,phone_id) = (p_sync.user_id,p_sync.phone_id);
  for item in select value from jsonb_array_elements(p_payload->'installed')
  loop
    if item - array['origin','level','since'] <> '{}'::jsonb or lemma_life.site_access_exact_origin(item->>'origin') is not true
      or (item->>'level' in ('read-only','everyday','transaction')) is not true
      or (item->>'since')::timestamptz > p_completed_at then raise exception 'Invalid installed origin' using errcode = '22023'; end if;
    insert into lemma_life.site_access_inventory(user_id,phone_id,origin,level,since,observed_at,defaults_revision)
      values (p_sync.user_id,p_sync.phone_id,item->>'origin',item->>'level',(item->>'since')::timestamptz,p_completed_at,p_sync.defaults_revision);
  end loop;
  -- The signed snapshot is the phone's complete active store. Omitted session
  -- grants have ended; omission only tightens and retains the original proof.
  update public.life_site_grants g set revoked_at = greatest(g.granted_at,p_completed_at),revoked_from = 'phone'
    where (g.user_id,g.phone_id) = (p_sync.user_id,p_sync.phone_id) and g.revoked_at is null
      and not exists (select 1 from jsonb_array_elements(p_payload->'grants') v where v->>'grant_id' = g.grant_id);
  update lemma_life.site_access_syncs set received_at = greatest(p_sync.requested_at,p_completed_at),
    result_sha256 = p_digest,signature = p_signature where (user_id,phone_id) = (p_sync.user_id,p_sync.phone_id);
end
$$;
revoke all on function lemma_life.record_site_access_snapshot(lemma_life.site_access_syncs,jsonb,timestamptz,bytea,bytea)
  from public, anon, authenticated, service_role;

create function lemma_life.record_site_access_result()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  request lemma_life.site_access_requests;
  revocation lemma_life.site_access_revocations;
  delivery lemma_life.site_access_revoke_deliveries;
  sync lemma_life.site_access_syncs;
  site_answer jsonb := new.payload;
  granted boolean := new.outcome = 'done' and site_answer->>'status' = 'granted';
  phone uuid;
begin
  select * into request from lemma_life.site_access_requests r where (r.user_id,r.command_id) = (new.user_id,new.command_id);
  select * into delivery from lemma_life.site_access_revoke_deliveries d where (d.user_id,d.command_id) = (new.user_id,new.command_id);
  select * into sync from lemma_life.site_access_syncs s where (s.user_id,s.command_id) = (new.user_id,new.command_id);
  if request.command_id is null and delivery.command_id is null and sync.command_id is null then return null; end if;
  if current_setting('role',true) is distinct from 'service_role' or new.result_sha256 is null or new.signature is null then
    raise exception 'Verified phone result required' using errcode = '42501';
  end if;
  select c.device_id into phone from public.life_device_commands c join public.app_devices d on (d.user_id,d.id) = (c.user_id,c.device_id)
    where (c.user_id,c.id,c.status) = (new.user_id,new.command_id,'claimed') and d.platform = 'android';
  if not found then raise exception 'A claimed site access command is required' using errcode = '42501'; end if;

  if sync.command_id is not null then
    if new.outcome <> 'done' then raise exception 'Invalid inventory result' using errcode = '22023'; end if;
    perform lemma_life.record_site_access_snapshot(sync,site_answer,new.completed_at,new.result_sha256,new.signature);
    return null;
  end if;
  if delivery.command_id is not null then
    select r.* into revocation from lemma_life.site_access_revocations r where (r.user_id,r.id) = (new.user_id,delivery.operation_id);
    if new.outcome <> 'done' or site_answer is distinct from jsonb_build_object('operation_id',revocation.id,'status','revoked')
      or delivery.confirmed_at is not null then raise exception 'Invalid site access revoke result' using errcode = '22023'; end if;
    update lemma_life.site_access_revoke_deliveries d set confirmed_at = greatest(revocation.revoked_at,new.completed_at),
      result_sha256 = new.result_sha256,signature = new.signature
      where (d.user_id,d.operation_id,d.phone_id) = (new.user_id,revocation.id,phone);
    perform lemma_life.queue_site_access_revoke(new.user_id,revocation.id);
    if not exists (select 1 from lemma_life.site_access_revoke_deliveries d where (d.user_id,d.operation_id) = (new.user_id,revocation.id)
      and d.confirmed_at is null) then
      update lemma_life.site_access_revocations r set confirmed_at = (select max(d.confirmed_at)
        from lemma_life.site_access_revoke_deliveries d where (d.user_id,d.operation_id) = (new.user_id,revocation.id))
        where (r.user_id,r.id) = (new.user_id,revocation.id);
    end if;
    return null;
  end if;

  if site_answer->>'request_id' is distinct from request.request_id::text or request.answer is not null then
    raise exception 'Invalid site access request result' using errcode = '22023';
  end if;
  if granted then
    if not lemma_life.mirror_verified_site_grant(request.user_id,phone,request.origin,request.session_id::text,
      request.requested_at,site_answer,new.completed_at) then
      raise exception 'Site grant does not match its request or enrolled phone' using errcode = '42501';
    end if;
    site_answer := site_answer - array['proof','_site_grant_authority'];
  elsif new.outcome <> 'refused' or site_answer->>'status' is distinct from 'refused'
    or (site_answer->>'reason' in ('declined','timeout','never-ask','invalid')) is not true
    or site_answer - array['request_id','status','reason'] <> '{}'::jsonb then
    raise exception 'Invalid site access refusal' using errcode = '22023';
  end if;
  update lemma_life.site_access_requests r set answer = site_answer,answered_at = greatest(r.requested_at,new.completed_at)
    where (r.user_id,r.command_id) = (new.user_id,new.command_id);
  insert into lemma_life.site_access_audit(user_id,client_id,session_id,operation,outcome,origin,source,tool,summary,level,duration)
    values (new.user_id,request.client_id,request.session_id,case when granted then 'grant' else 'refusal' end,
      case when granted then 'allowed' else 'refused' end,request.origin,'phone','browser_request_site',
      case when granted then 'Granted site access' else 'Refused site access' end,site_answer->>'level',site_answer->>'duration');
  return null;
end
$$;
revoke all on function lemma_life.record_site_access_result() from public, anon, authenticated, service_role;
create trigger life_device_results_site_access after insert on public.life_device_results
  for each row execute function lemma_life.record_site_access_result();
