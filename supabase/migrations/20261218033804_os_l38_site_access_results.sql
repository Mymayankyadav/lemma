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

-- The gateway verifies both P-256 signatures over the B27 statement. The
-- recording transaction pins the same enrollment and binds the signed claims
-- to the queued request before committing either the mirror or its answer.
create function lemma_life.mirror_verified_site_grant(p_request lemma_life.site_access_requests,p_phone uuid,
  p_result jsonb,p_completed_at timestamptz)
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
  if p_result - array['request_id','status','level','duration','grant_id','proof','_site_grant_authority'] <> '{}'::jsonb
    or jsonb_typeof(proof) is distinct from 'object'
    or proof - array['statement','signature_base64','passkey_signature_base64','approval_key_id'] <> '{}'::jsonb
    or octet_length(statement) not between 1 and 1024 or cardinality(fields) is distinct from 12 or fields[12] <> ''
    or fields[1] <> 'org.lemma.browser.rules/site-grant/v1' or fields[2] is distinct from grant_ref
    or (grant_ref collate pg_catalog."C" ~ '^[a-z0-9_-]{1,64}$') is not true
    or fields[3] <> p_request.user_id::text or fields[4] <> p_phone::text or fields[5] <> p_request.origin
    or fields[6] is distinct from (case level_name when 'read-only' then 'reference' when 'everyday' then 'general' end)
    or (duration_name in ('session','until-revoked')) is not true or fields[7] <> duration_name
    or fields[8] <> (case when duration_name = 'session' then p_request.session_id::text else '' end)
    or fields[9] !~ '^(0|[1-9][0-9]{0,11})$' or fields[10] !~ '^(0|[1-9][0-9]{0,11})$'
    or lemma_life.site_access_audit_signature(proof->>'signature_base64') is not true
    or lemma_life.site_access_audit_signature(proof->>'passkey_signature_base64') is not true then return false; end if;

  authority := lemma_life.site_access_grant_authority(p_request.user_id,p_phone);
  if authority is null or fields[11] is distinct from authority->>'defaultsRevision'
    or proof->>'approval_key_id' is distinct from authority->>'approvalKeyId'
    or (verification->>'rulesKeyId',verification->>'approvalKeyId',verification->>'approvalEnrollmentId') is distinct from
      (authority->>'rulesKeyId',authority->>'approvalKeyId',authority->>'approvalEnrollmentId') then return false; end if;
  granted_at := to_timestamp(fields[9]::bigint);
  expires_at := to_timestamp(fields[10]::bigint);
  if granted_at not between date_trunc('second',p_request.requested_at) and date_trunc('second',p_completed_at)
    or expires_at <= clock_timestamp()
    or (duration_name = 'session' and expires_at - granted_at > interval '24 hours')
    or (duration_name = 'until-revoked' and fields[10] <> '253402300799')
    or exists (select 1 from lemma_life.site_access_revocations r
      where (r.user_id,r.origin) = (p_request.user_id,p_request.origin)
        and (r.grant_id is null or r.revoked_at >= p_request.requested_at)) then return false; end if;

  insert into public.life_site_grants(user_id,grant_id,origin,phone_id,session_id,level,duration,granted_at,expires_at,
    signed_statement,rules_signature,approval_signature,rules_key_id,approval_key_id)
    values (p_request.user_id,grant_ref,p_request.origin,p_phone,
      case when duration_name = 'session' then p_request.session_id end,level_name,duration_name,granted_at,expires_at,
      statement,proof->>'signature_base64',proof->>'passkey_signature_base64',authority->>'rulesKeyId',authority->>'approvalKeyId')
    on conflict (user_id,grant_id) do nothing;
  return found;
end
$$;
revoke all on function lemma_life.mirror_verified_site_grant(lemma_life.site_access_requests,uuid,jsonb,timestamptz)
  from public, anon, authenticated, service_role;

create function lemma_life.record_site_access_result()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  request lemma_life.site_access_requests;
  revocation lemma_life.site_access_revocations;
  site_answer jsonb := new.payload;
  granted boolean := new.outcome = 'done' and site_answer->>'status' = 'granted';
  phone uuid;
begin
  select * into request from lemma_life.site_access_requests r
    where (r.user_id,r.command_id) = (new.user_id,new.command_id);
  if not found then
    select * into revocation from lemma_life.site_access_revocations r
      where (r.user_id,r.command_id) = (new.user_id,new.command_id);
  end if;
  if request.command_id is null and revocation.command_id is null then return null; end if;
  if current_setting('role',true) is distinct from 'service_role' or new.result_sha256 is null or new.signature is null then
    raise exception 'Verified phone result required' using errcode = '42501';
  end if;

  select c.device_id into phone from public.life_device_commands c
    where (c.user_id,c.id,c.status) = (new.user_id,new.command_id,'claimed');
  if not found then raise exception 'A claimed site access command is required' using errcode = '42501'; end if;

  if revocation.command_id is not null then
    if new.outcome <> 'done' or site_answer is distinct from jsonb_build_object('operation_id',revocation.id,'status','revoked')
      or revocation.confirmed_at is not null then raise exception 'Invalid site access revoke result' using errcode = '22023'; end if;
    update lemma_life.site_access_revocations r set confirmed_at = greatest(r.revoked_at,new.completed_at),
      result_sha256 = new.result_sha256, signature = new.signature
      where (r.user_id,r.id) = (new.user_id,revocation.id);
    return null;
  end if;

  if site_answer->>'request_id' is distinct from request.request_id::text or request.answer is not null then
    raise exception 'Invalid site access request result' using errcode = '22023';
  end if;
  if granted then
    if not lemma_life.mirror_verified_site_grant(request,phone,site_answer,new.completed_at) then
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
