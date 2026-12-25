-- Guides are one view step. Retain the view-only "say" accounting family and
-- its existing receipt lifecycle. Only the short-lived command has the boxes.
alter table lemma_life.cobrowse_call_steps add column guide_boxes smallint
  check (guide_boxes between 1 and 40 and kinds = array['say']);

create function public.life_line_guide_begin(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_session uuid,p_args jsonb,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  step jsonb := p_args #> '{steps,0}';
  boxes jsonb := step->'boxes';
  receipt jsonb;
  command public.life_device_commands;
  allowed boolean;
begin
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if p_op is distinct from 'act' or p_session is null then return '{"code":"refused"}'; end if;
  perform 1 from public.life_policy where user_id=p_owner for update;
  allowed := p_args = jsonb_build_object('steps',jsonb_build_array(jsonb_build_object('kind','guide','boxes',boxes)))
    and jsonb_typeof(boxes)='array' and octet_length(p_args::text)<=128*1024
    and exists (select 1 from public.settings where user_id=p_owner and flags->'lineLook'='true'::jsonb)
    and not exists (select 1 from lemma_life.private_companion_items where owner_id=p_owner
      and session_id=p_session and expires_at>clock_timestamp())
    and not coalesce((select payload->>'profile'='private' or payload->>'private'='true'
      from public.life_browser_events where user_id=p_owner and session_id=p_session and kind in ('page','snapshot')
      order by seq desc limit 1),false);
  if allowed then
    -- The edge validates the complete wire schema including plain text, links,
    -- and sensitive fields. Here reject anything outside the view-only shape.
    allowed := jsonb_array_length(boxes) between 1 and 40 and
      (select count(distinct b->>'element_id')=jsonb_array_length(boxes) and bool_and((
        jsonb_typeof(b)='object' and b-array['element_id','from','title','text','words','link']='{}'::jsonb
        and b->>'element_id' ~ '^pm:[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
        and jsonb_typeof(b->'title')='string' and char_length(trim(b->>'title')) between 1 and 60
        and jsonb_typeof(b->'text')='string' and char_length(trim(b->>'text')) between 1 and 200
        and ((b->>'from' in ('empty','you') and not (b ? 'words')) or
          (b->>'from'='lemma' and jsonb_typeof(b->'words')='string' and char_length(trim(b->>'words')) between 1 and 2000
            and b->>'title' !~* '\m(password|passcode|pin|otp|code|cvv|cvc|card)\M'))
        and (not (b ? 'link') or jsonb_typeof(b->'link')='object')) is true)
        from jsonb_array_elements(boxes) b);
  end if;
  -- Delegate attachment, grant, task exclusion, owner waits, budget, audit
  -- and deadline checks to the single authority. An empty batch is refused
  -- there, recording denied requests through the same audited path.
  receipt := public.life_cobrowse_begin(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,'act',p_session,
    case when allowed then jsonb_build_object('steps',jsonb_build_array(jsonb_build_object('kind','say','text',boxes->0->>'title')))
      else '{"steps":[]}'::jsonb end,p_wait_ms);
  if not (receipt ? 'command') then return receipt; end if;
  -- No client can claim a command until this transaction commits. Return and
  -- deliver the identical literal guide, so older devices refuse unknown kinds.
  update lemma_life.cobrowse_call_steps set args=p_args,guide_boxes=jsonb_array_length(boxes)
    where user_id=p_owner and request_key=p_request_key and kinds=array['say'] and allowed;
  if not found then raise exception 'Missing guide view reservation'; end if;
  select * into strict command from public.life_device_commands
    where user_id=p_owner and id=(receipt #>> '{command,command_id}')::uuid;
  return jsonb_build_object('command',lemma_life.phone_command_json(command));
end
$$;
revoke all on function public.life_line_guide_begin(uuid,uuid,uuid,bigint,uuid,text,uuid,jsonb,integer) from public,anon,authenticated;
grant execute on function public.life_line_guide_begin(uuid,uuid,uuid,bigint,uuid,text,uuid,jsonb,integer) to service_role;
