-- Owner-only edits use the same locked run, clock, source reservation,
-- redirects and public-site checks as ordinary research. No new grant.
create function public.life_phone_source(p_owner uuid,p_auth_session uuid,p_run_id uuid,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.life_research_runs;
  answer jsonb;
  origin text;
  denied constant jsonb := '{"ok":false,"code":"denied"}';
  invalid constant jsonb := '{"ok":false,"code":"invalid_arguments"}';
begin
  if current_setting('role',true) is distinct from 'service_role'
      or not lemma_life.line_on(p_owner) or not lemma_life.research_enabled(p_owner) then return denied; end if;
  perform 1 from auth.sessions s where (s.user_id,s.id)=(p_owner,p_auth_session)
    and s.oauth_client_id is null and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if not found then return denied; end if;
  if p_run_id is null or jsonb_typeof(p_args) is distinct from 'object' or p_args?'run_id'
     or coalesce(p_operation,'') not in ('skip_site','reserve_source','observe_source','add_source') then
    return invalid;
  end if;
  select * into r from public.life_research_runs where (owner_id,id)=(p_owner,p_run_id) for update;
  if not found then return denied; end if;
  if r.state='planned' then return '{"ok":false,"code":"not_running"}'; end if;
  if p_operation='skip_site' then
    origin := p_args->>'origin';
    if p_args-'origin'<>'{}'::jsonb or jsonb_typeof(p_args->'origin') is distinct from 'string'
        or not lemma_life.research_origins(array[origin]) then return invalid; end if;
    -- The pause closes every outstanding reservation, including a redirect
    -- that has just entered this origin. A concurrent resume takes this
    -- same lock, and cannot run between pause and exclusion.
    answer := public.life_research_control(p_owner,p_auth_session,p_run_id,'pause');
    if answer->'ok' is distinct from 'true'::jsonb then return answer-'run'; end if;
    if origin <> all(r.avoid) then
      if cardinality(r.avoid)>=20 then return '{"ok":false,"code":"site_limit"}'; end if;
      update public.life_research_runs set avoid=array_append(avoid,origin),prefer=array_remove(prefer,origin),
        updated_at=clock_timestamp() where id=r.id and state='paused' returning * into r;
      if not found then return denied; end if;
    end if;
    return jsonb_build_object('ok',true,'state','paused','origin',origin,'run_id',r.id);
  end if;
  if p_operation='reserve_source' and (p_args-'url'<>'{}'::jsonb or jsonb_typeof(p_args->'url') is distinct from 'string')
      or p_operation='observe_source' and p_args-array['reservation_id','url']<>'{}'::jsonb
      or p_operation='add_source' and p_args-array['reservation_id','url','status','title','quotes','used_for','excerpt']<>'{}'::jsonb
      then return invalid; end if;
  return public.life_research_command(p_owner,p_operation,p_args||jsonb_build_object('run_id',r.id));
end
$$;
revoke all on function public.life_phone_source(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.life_phone_source(uuid,uuid,uuid,text,jsonb) to service_role;

-- The answer is one more field on the original UNLOGGED item. Nothing
-- below creates a second lifetime, durable turn, page, alert or call.
alter table lemma_life.private_companion_items
  add column answer_text text,
  add column answer_taken_at timestamptz,
  add constraint private_answer_on_claimed_turn check (
    (answer_text is null and answer_taken_at is null) or
    (kind='handoff_turn' and attachment_version is null and claimed_grant_id is not null
      and ((answer_text is null and answer_taken_at is not null)
        or (answer_taken_at is null and length(answer_text) between 1 and 4000))));

create function public.private_companion_answer(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,
  p_expires_at bigint,p_request_key uuid,p_code text,p_since text,p_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.life_clients;
  item lemma_life.private_companion_items;
  refused constant jsonb := '{"code":"refused"}';
begin
  if current_setting('role',true) is distinct from 'service_role' or not lemma_life.line_on(p_owner)
    or p_request_key is null or (p_code ~ '^[IO01][A-HJ-NP-Z2-9]{2}-[A-HJ-NP-Z2-9]{3}$') is not true
    or (length(p_text) between 1 and 4000 and p_text ~ '[^[:space:]]') is not true then return refused; end if;
  perform 1 from public.life_policy where user_id=p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.id is null or actor.status is distinct from 'active'
    or exists(select 1 from public.life_grant_uses where (user_id,request_key)=(p_owner,p_request_key))
    then return refused; end if;

  -- A short code is not authority. The original claim bound a single
  -- recipient login, active grant and opaque cursor to this question.
  select * into item from lemma_life.private_companion_items i
    where i.owner_id=p_owner and i.kind='handoff_turn' and i.payload->>'code'=p_code
      and lemma_life.cobrowse_wire_time(i.page_base)=p_since and i.attachment_version is null
      and (i.claimed_client_id,i.claimed_auth_session)=(actor.id,p_auth_session)
      and i.answer_text is null and i.answer_taken_at is null for update;
  if not found or lemma_life.private_companion_current(item) is not true
    or lemma_life.grant_allows(p_owner,actor.id,item.claimed_grant_id,'life.browser',
      actor.oauth_client_id,p_auth_session) is not true then return refused; end if;
  update lemma_life.private_companion_items set answer_text=p_text where (owner_id,id)=(p_owner,item.id);
  perform lemma_life.cobrowse_receipt(actor,p_request_key,'life.browser',item.claimed_grant_id,
    'browser_act','act','done',null);
  return '{"answered":true}';
end
$$;
revoke all on function public.private_companion_answer(uuid,uuid,uuid,bigint,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.private_companion_answer(uuid,uuid,uuid,bigint,uuid,text,text,text) to service_role;

-- The existing exact-byte signed upload gateway alone calls this RPC.
-- Polling while waiting does not consume the question. Delivery clears
-- the words and keeps only a used marker until normal page cleanup.
create function public.private_companion_take_answer(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_result_sha256 bytea,p_tab_ref text,
  p_id uuid,p_sent_at text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ctx record;
  item lemma_life.private_companion_items;
  actor public.life_clients;
  sent_at timestamptz := lemma_life.cobrowse_time(p_sent_at);
  refused constant jsonb := '{"code":"refused"}';
begin
  if current_setting('role',true) is distinct from 'service_role' or not lemma_life.line_on(p_owner)
      or p_attachment_version is not null or p_id is null or p_key is null
      or octet_length(p_result_sha256) is distinct from 32 or sent_at is null
      or sent_at not between clock_timestamp()-interval '5 minutes' and clock_timestamp()+interval '1 minute'
    then return refused; end if;
  select * into ctx from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device);
  if not found or ctx.attachment_version is not null or ctx.generation is distinct from p_generation
      or ctx.key_id is distinct from p_key then return refused; end if;
  select * into item from lemma_life.private_companion_items i
    where (i.owner_id,i.id,i.session_id,i.tab_ref,i.device_id,i.device_key_id,i.generation)=
      (p_owner,p_id,p_session,p_tab_ref,p_device,ctx.device_key_id,p_generation)
      and i.kind='handoff_turn' and i.attachment_version is null and i.answer_taken_at is null for update;
  if not found or lemma_life.private_companion_current(item) is not true then return refused; end if;
  if item.claimed_grant_id is not null then
    select * into actor from public.life_clients where (user_id,id)=(p_owner,item.claimed_client_id) and status='active';
    if not found or lemma_life.grant_allows(p_owner,actor.id,item.claimed_grant_id,'life.browser',
        actor.oauth_client_id,item.claimed_auth_session) is not true then return refused; end if;
  end if;
  if item.answer_text is null then return '{"waiting":true}'; end if;
  update lemma_life.private_companion_items set answer_text=null,answer_taken_at=clock_timestamp()
    where (owner_id,id)=(p_owner,p_id);
  return jsonb_build_object('answer',item.answer_text);
end
$$;
revoke all on function public.private_companion_take_answer(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text)
  from public,anon,authenticated;
grant execute on function public.private_companion_take_answer(uuid,uuid,uuid,uuid,bigint,bigint,text,bytea,text,uuid,text)
  to service_role;
