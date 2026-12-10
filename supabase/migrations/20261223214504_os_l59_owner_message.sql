-- Keep the signature digest private and the event payload identical to the phone contract.
create table lemma_life.cobrowse_owner_message_receipts (
  user_id uuid not null,
  session_id uuid not null,
  event_id uuid not null,
  upload_sha256 bytea not null check (octet_length(upload_sha256) = 32),
  primary key (user_id,session_id,event_id),
  foreign key (user_id,session_id,event_id) references public.life_browser_events(user_id,session_id,id) on delete cascade
);
revoke insert, update, delete, truncate on table lemma_life.cobrowse_owner_message_receipts from anon, authenticated;
revoke all on table lemma_life.cobrowse_owner_message_receipts from public,anon,authenticated,service_role;

create function public.life_cobrowse_record_owner_message(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_id uuid,p_payload jsonb,p_result_sha256 bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  ref text;
  previous_digest bytea;
begin
  perform lemma_life.cobrowse_provenance('phone','owner_message','Send message to attached chat');
  if current_setting('role',true) is distinct from 'service_role' or p_attachment_version is null
    or p_id is null or octet_length(p_result_sha256) is distinct from 32 then return false; end if;

  -- The context helper locks the Stop generation, first-party auth session,
  -- enrolled key and browser session. Only an active chat binding has a version.
  perform 1 from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where (d.generation,d.attachment_version,d.key_id) = (p_generation,p_attachment_version,p_key);
  if not found then return false; end if;

  if jsonb_typeof(p_payload) is distinct from 'object' or p_payload - array['text','capture_ids'] <> '{}'::jsonb
    or jsonb_typeof(p_payload->'text') is distinct from 'string' or char_length(p_payload->>'text') not between 1 and 2000
    or jsonb_typeof(p_payload->'capture_ids') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_payload->'capture_ids') > 4 or pg_column_size(p_payload) > 8192
    or octet_length(p_payload::text) > 8192 then return false; end if;

  -- The owner policy lock serializes both the replay check and allocation of
  -- the event's sequence number. An exact retry never runs the insert trigger.
  select r.upload_sha256 into previous_digest from public.life_browser_events e
    left join lemma_life.cobrowse_owner_message_receipts r
      on (r.user_id,r.session_id,r.event_id) = (e.user_id,e.session_id,e.id)
    where (e.user_id,e.session_id,e.id) = (p_owner,p_session,p_id);
  if found then return coalesce(previous_digest = p_result_sha256,false); end if;

  for ref in select jsonb_array_elements_text(p_payload->'capture_ids') loop
    if pg_input_is_valid(ref,'uuid') is not true then return false; end if;
    if ref <> (ref::uuid)::text then return false; end if;
    perform 1 from public.life_owner_captures c where (c.owner_id,c.session_id,c.id) = (p_owner,p_session,ref::uuid)
      and (c.pinned or c.expires_at > clock_timestamp()) for share;
    if not found then return false; end if;
  end loop;

  insert into public.life_browser_events(user_id,session_id,id,kind,payload)
    values (p_owner,p_session,p_id,'owner_message',p_payload);
  insert into lemma_life.cobrowse_owner_message_receipts(user_id,session_id,event_id,upload_sha256)
    values (p_owner,p_session,p_id,p_result_sha256);
  return true;
end
$$;
revoke all on function public.life_cobrowse_record_owner_message(uuid,uuid,uuid,uuid,bigint,bigint,text,uuid,jsonb,bytea)
  from public,anon,authenticated,service_role;
grant execute on function public.life_cobrowse_record_owner_message(uuid,uuid,uuid,uuid,bigint,bigint,text,uuid,jsonb,bytea)
  to service_role;
