-- OS-F11: persist the signed tab list independently of the existing capture metadata bounds.
alter table public.life_owner_captures add column tabs jsonb;
alter table public.browser_handoff_turns add column tabs jsonb;
grant select (tabs) on public.life_owner_captures, public.browser_handoff_turns to authenticated;

create or replace function public.life_cobrowse_record_capture(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_payload jsonb,p_result_sha256 bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  device record;
  capture public.life_owner_captures;
  capture_id uuid;
  image_path text;
  meta jsonb;
  upload_at timestamptz;
  accepted_at timestamptz;
begin
  perform lemma_life.cobrowse_provenance('phone','capture','Send browser capture');
  if current_setting('role',true) is distinct from 'service_role' then return false; end if;
  select d.* into device from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where d.generation = p_generation and d.attachment_version is not distinct from p_attachment_version;
  if not found or p_key is distinct from device.key_id or octet_length(p_result_sha256) is distinct from 32
    or jsonb_typeof(p_payload) is distinct from 'object' or p_payload->'private' is distinct from 'false'::jsonb
    or p_payload->>'session_id' is distinct from p_session::text
    or pg_input_is_valid(p_payload->>'capture_id','uuid') is not true then return false; end if;
  capture_id := (p_payload->>'capture_id')::uuid;
  select c.* into capture from public.life_owner_captures c where c.id = capture_id;
  if found then return (capture.owner_id,capture.session_id,capture.upload_sha256) is not distinct from (p_owner,p_session,p_result_sha256)
    and (capture.pinned or capture.expires_at > clock_timestamp()); end if;

  upload_at := clock_timestamp();
  if (lemma_life.cobrowse_time(p_payload->>'created_at') between upload_at - interval '5 minutes' and upload_at + interval '1 minute') is not true
    or (p_payload->>'kind' in ('selection','element','image','video_moment','area','page','file')) is not true
    or (char_length(p_payload->>'tab_ref') between 1 and 256) is not true
    or jsonb_typeof(p_payload->'url') is distinct from 'string' or jsonb_typeof(p_payload->'title') is distinct from 'string'
    or p_payload - array['capture_id','session_id','tab_ref','kind','url','title','created_at','expires_at',
      'text','outline','element_ids','image','video','strokes','private','tabs'] <> '{}'::jsonb then return false; end if;
  if p_payload ? 'tabs' and lemma_life.cobrowse_valid_tabs(p_payload->'tabs') is not true then return false; end if;
  meta := p_payload - array['capture_id','session_id','kind','url','title','created_at','expires_at','text','outline','private','tabs'];
  if p_payload ? 'image' then
    image_path := p_owner::text || '/' || capture_id::text;
    if p_payload#>>'{image,blob}' is distinct from image_path or to_regclass('storage.objects') is null then return false; end if;
    -- Expiry cleanup joins only this exact prefix. Older uncommitted objects
    -- may already have been selected for orphan cleanup.
    perform pg_advisory_xact_lock(hashtextextended('lemma:owner-capture:' || image_path,0));
    if not exists (select 1 from storage.objects o where (o.bucket_id,o.name) = ('owner-captures',image_path)
      and o.created_at > clock_timestamp() - interval '1 hour'
      and o.metadata->>'size' = p_payload#>>'{image,bytes}' and o.metadata->>'mimetype' = p_payload#>>'{image,mime}') then return false; end if;
    meta := jsonb_set(meta,'{image}',(meta->'image') - 'blob');
  end if;
  perform lemma_life.cobrowse_bind_upload(p_owner,p_session,p_device,device.device_key_id);
  select greatest(clock_timestamp(),max(c.created_at) + interval '1 microsecond') into accepted_at
    from public.life_owner_captures c where c.owner_id = p_owner;
  insert into public.life_owner_captures(id,owner_id,session_id,kind,url,title,text,outline,meta,image_path,
    created_at,expires_at,attachment_version,upload_sha256,tabs)
    values (capture_id,p_owner,p_session,p_payload->>'kind',p_payload->>'url',p_payload->>'title',p_payload->>'text',
      p_payload->>'outline',meta,image_path,accepted_at,accepted_at+interval '24 hours',p_attachment_version,p_result_sha256,p_payload->'tabs')
    on conflict (id) do nothing;
  return found;
exception when check_violation then return false;
end
$$;

create or replace function public.life_cobrowse_create_turn(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_payload jsonb,p_result_sha256 bytea)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  device record;
  handoff public.browser_handoff_turns;
  turn_id uuid;
  capture_ids uuid[];
  turn_code text;
  opened_at timestamptz;
begin
  perform lemma_life.cobrowse_provenance('phone','handoff_turn','Send browser question');
  if current_setting('role',true) is distinct from 'service_role' then return null; end if;
  select d.* into device from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where d.generation = p_generation and d.attachment_version is not distinct from p_attachment_version;
  if not found or p_key is distinct from device.key_id or octet_length(p_result_sha256) is distinct from 32
    or jsonb_typeof(p_payload) is distinct from 'object' or pg_input_is_valid(p_payload->>'turn_id','uuid') is not true
    or p_payload - array['turn_id','sent_at','question','capture_ids','url','title','tabs'] <> '{}'::jsonb then return null; end if;
  if p_payload ? 'tabs' and lemma_life.cobrowse_valid_tabs(p_payload->'tabs') is not true then return null; end if;
  turn_id := (p_payload->>'turn_id')::uuid;
  select t.* into handoff from public.browser_handoff_turns t where t.id = turn_id;
  if found then
    if (handoff.owner_id,handoff.session_id,handoff.upload_sha256) is distinct from (p_owner,p_session,p_result_sha256)
      or handoff.state <> 'open' or handoff.expires_at <= clock_timestamp() then return null; end if;
    select lemma_life.cobrowse_turn_code(s.secret,turn_id) into turn_code from lemma_life.cobrowse_owner_secrets s where s.owner_id = p_owner;
    return lemma_life.cobrowse_turn_wire(handoff,turn_code);
  end if;
  opened_at := clock_timestamp();
  if (lemma_life.cobrowse_time(p_payload->>'sent_at') between opened_at - interval '5 minutes' and opened_at + interval '1 minute') is not true
    or jsonb_typeof(p_payload->'capture_ids') is distinct from 'array'
    or jsonb_typeof(p_payload->'question') is distinct from 'string'
    or jsonb_typeof(p_payload->'title') is distinct from 'string' or jsonb_typeof(p_payload->'url') is distinct from 'string'
    then return null; end if;
  if jsonb_array_length(p_payload->'capture_ids') > 12 or exists (select 1 from jsonb_array_elements_text(p_payload->'capture_ids') x(id)
    where pg_input_is_valid(x.id,'uuid') is not true) then return null; end if;
  capture_ids := array(select x.id::uuid from jsonb_array_elements_text(p_payload->'capture_ids') with ordinality x(id,n) order by x.n);
  if (select count(*) from public.life_owner_captures c where (c.owner_id,c.session_id) = (p_owner,p_session)
    and c.id = any(capture_ids) and (c.pinned or c.expires_at > opened_at)) <> cardinality(capture_ids) then return null; end if;
  perform lemma_life.cobrowse_bind_upload(p_owner,p_session,p_device,device.device_key_id);
  insert into lemma_life.cobrowse_owner_secrets(owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select lemma_life.cobrowse_turn_code(s.secret,turn_id) into strict turn_code
    from lemma_life.cobrowse_owner_secrets s where s.owner_id = p_owner;
  insert into public.browser_handoff_turns(id,owner_id,session_id,code_hash,question,capture_ids,url,title,created_at,expires_at,upload_sha256,tabs)
    values (turn_id,p_owner,p_session,sha256(convert_to(turn_code,'UTF8')),p_payload->>'question',capture_ids,p_payload->>'url',
      p_payload->>'title',opened_at,opened_at+interval '15 minutes',p_result_sha256,p_payload->'tabs')
    on conflict do nothing returning * into handoff;
  if not found then return null; end if;
  return lemma_life.cobrowse_turn_wire(handoff,turn_code);
exception when check_violation then return null;
end
$$;

create or replace function lemma_life.cobrowse_turn_wire(t public.browser_handoff_turns,p_code text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('code',p_code,'question',t.question,'capture_ids',t.capture_ids,
    'url',t.url,'title',t.title,'state',t.state,'expires_at',lemma_life.cobrowse_wire_time(t.expires_at))
    || case when t.tabs is not null then jsonb_build_object('tabs',t.tabs) else '{}'::jsonb end
$$;

create or replace function lemma_life.cobrowse_capture_wire(c public.life_owner_captures,p_include_image boolean)
returns jsonb language sql stable set search_path = '' as $$
  select (c.meta - 'image') || jsonb_strip_nulls(jsonb_build_object('capture_id',c.id,'session_id',c.session_id,
    'kind',c.kind,'url',c.url,'title',c.title,'text',c.text,'outline',c.outline,'private',false,
    'created_at',lemma_life.cobrowse_wire_time(c.created_at),'expires_at',lemma_life.cobrowse_wire_time(c.expires_at)))
    || case when c.tabs is not null then jsonb_build_object('tabs',c.tabs) else '{}'::jsonb end
    || case when p_include_image and c.image_path is not null then
      jsonb_build_object('image',(c.meta->'image') || jsonb_build_object('blob',c.image_path)) else '{}'::jsonb end
$$;
