-- Calls belong to the Owner. A listener is a verified OAuth session, never
-- a client-supplied name. A call grants no browser, drive or tutor permission.
create table lemma_life.line_wakes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  trigger_id text not null check(trigger_id ~ '^trig_[A-Za-z0-9]+$' and length(trigger_id)<=128),
  envelope text not null check(length(envelope) between 40 and 8192),
  version uuid not null default gen_random_uuid(),
  retry_known boolean not null default false,
  retry_at timestamptz
);
revoke all on lemma_life.line_wakes from public,anon,authenticated,service_role;
alter table lemma_life.line_wakes enable row level security;

create table lemma_life.line_listeners (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  client_id uuid not null,
  auth_session uuid not null,
  assistant text not null check(assistant in ('claude','chatgpt','other')),
  until_at timestamptz not null,
  primary key(user_id,id),
  unique(user_id,auth_session),
  foreign key(user_id,client_id) references public.life_clients(user_id,id) on delete cascade
);
revoke all on lemma_life.line_listeners from public,anon,authenticated,service_role;
alter table lemma_life.line_listeners enable row level security;

create table lemma_life.line_calls (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  owner_session uuid not null,
  choice text not null check(choice in ('use','cloud')),
  listener uuid,
  wake_version uuid,
  fired_at timestamptz,
  opened_at timestamptz not null default clock_timestamp(),
  status text not null default 'waiting' check(status in ('waiting','joined','left','nobody','cancelled','often','uncertain','unavailable')),
  assistant text,
  heartbeat timestamptz,
  at_place text not null check(at_place in ('today','tutor','life','web','widget','routine','task','research')),
  driving uuid,
  driving_task text,
  work_paused boolean not null default false,
  busy uuid, busy_until timestamptz,
  primary key(user_id,id),
  foreign key(user_id,listener) references lemma_life.line_listeners(user_id,id) on delete cascade
);
revoke all on lemma_life.line_calls from public,anon,authenticated,service_role;
alter table lemma_life.line_calls enable row level security;
create unique index line_one_call on lemma_life.line_calls(user_id) where status in ('waiting','joined');
create index line_recent_calls on lemma_life.line_calls(user_id,opened_at desc);

create table lemma_life.line_messages (
  user_id uuid not null,
  call_id uuid not null,
  id uuid not null default gen_random_uuid(),
  sent_at timestamptz not null default clock_timestamp(),
  place text not null check(place in ('today','tutor','life','web','widget','routine','task','research')),
  words text not null check(char_length(words) between 1 and 2000),
  browser_id uuid, event_id uuid, attachment_version bigint, task_ref text,
  research jsonb,
  run_id uuid unique,
  check (place='research' or (run_id is null and research is null)),
  taken_at timestamptz,
  answered_at timestamptz,
  reply jsonb,
  primary key(user_id,call_id,id),
  foreign key(user_id,call_id) references lemma_life.line_calls(user_id,id) on delete cascade
);
revoke all on lemma_life.line_messages from public,anon,authenticated,service_role;
alter table lemma_life.line_messages enable row level security;
create index line_message_queue on lemma_life.line_messages(user_id,call_id,sent_at) where answered_at is null;
create unique index line_one_message on lemma_life.line_messages(user_id,call_id)
  where taken_at is not null and answered_at is null;
create unique index line_phone_message on lemma_life.line_messages(user_id,event_id) where event_id is not null;

-- An explicit call selection may bind a currently granted browser session.
-- A subsequent code changes attachment_version, making this row ineligible.
create table lemma_life.line_bindings (
  user_id uuid not null,
  session_id uuid not null,
  attachment_version bigint not null,
  call_id uuid not null,
  primary key(user_id,session_id,attachment_version),
  foreign key(user_id,call_id) references lemma_life.line_calls(user_id,id) on delete cascade
);
revoke all on lemma_life.line_bindings from public,anon,authenticated,service_role;
alter table lemma_life.line_bindings enable row level security;

create function lemma_life.line_on(p_owner uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select 1 from public.settings s join public.life_policy p using(user_id)
    where s.user_id=p_owner and s.flags->'lineLook'='true'::jsonb and s.flags->'life'='true'::jsonb
      and p.enabled and not exists(select 1 from public.account_deletion_requests where user_id=p_owner))
$$;
revoke all on function lemma_life.line_on(uuid) from public,anon,authenticated,service_role;

create function lemma_life.line_assistant(p_owner uuid,p_oauth uuid)
returns text language sql stable set search_path='' as $$
  select case when u.address ~* '^https://claude[.]ai(:443)?([/?#]|$)' then 'claude'
    when u.address ~* '^https://chatgpt[.]com(:443)?([/?#]|$)' then 'chatgpt' else 'other' end
  from auth.oauth_clients a left join lateral (
    select r.redirect_uri from auth.oauth_authorizations r where r.user_id=p_owner and r.client_id=a.id
      and r.status='approved' order by r.created_at desc,r.id limit 1
  ) approved on true
  cross join lateral (select case when approved.redirect_uri ~*
    '^https?://(localhost|127[.]0[.]0[.]1|[[]::1[]])(:[0-9]{1,5})?([/?#]|$)'
    then to_jsonb(a)->>'client_uri' else approved.redirect_uri end as address) u
  where a.id=p_oauth and a.deleted_at is null
$$;
revoke all on function lemma_life.line_assistant(uuid,uuid) from public,anon,authenticated,service_role;

create function lemma_life.line_refresh(p_owner uuid)
returns void language plpgsql set search_path='' as $$
begin
  perform 1 from public.life_policy where user_id=p_owner for update;
  update lemma_life.line_calls set status='nobody'
    where user_id=p_owner and status='waiting' and opened_at<=clock_timestamp()-interval '2 minutes';
  update lemma_life.line_calls c set status='left',work_paused=true
    where c.user_id=p_owner and c.status='joined' and (c.heartbeat<=clock_timestamp()
    or not exists(select 1 from auth.sessions own
      where (own.user_id,own.id)=(c.user_id,c.owner_session) and own.oauth_client_id is null
      and (own.not_after is null or own.not_after>clock_timestamp()))
    or not exists(select 1 from lemma_life.line_listeners l join public.life_clients a
      on (a.user_id,a.id)=(l.user_id,l.client_id)
      join auth.sessions s on (s.user_id,s.oauth_client_id,s.id)=(a.user_id,a.oauth_client_id,l.auth_session)
      where (l.user_id,l.id)=(c.user_id,c.listener) and a.status='active'
        and (s.not_after is null or s.not_after>clock_timestamp())
        and lemma_life.mcp_grant(a,'life.propose',l.auth_session) is not null));
  update lemma_life.line_calls set busy=null,busy_until=null,work_paused=true
    where user_id=p_owner and status='joined' and busy_until<=clock_timestamp();
end $$;
revoke all on function lemma_life.line_refresh(uuid) from public,anon,authenticated,service_role;

-- A browser event already has a signed phone receipt. Check that the current
-- device, grant, page and attachment still match at every use.
create function lemma_life.line_browser(p_owner uuid,p_browser uuid,p_event uuid,p_client uuid,p_chat uuid,p_drive boolean)
returns bigint language sql set search_path='' as $$
  select b.attachment_version from public.life_browser_sessions s
  join public.life_clients c on (c.user_id,c.id)=(s.user_id,s.client_id) and c.status='active'
  join lateral lemma_life.site_access_binding(p_owner,p_client,c.oauth_client_id,p_chat,p_browser,false) b on true
  join public.life_browser_events e on (e.user_id,e.session_id,e.id)=(s.user_id,s.id,p_event)
  join lemma_life.cobrowse_owner_message_receipts r on (r.user_id,r.session_id,r.event_id)=(e.user_id,e.session_id,e.id)
  where (s.user_id,s.id,s.client_id)=(p_owner,p_browser,p_client) and s.state='active'
    and s.mode in ('watch','drive') and (not p_drive or s.mode='drive')
    and e.kind='owner_message' and e.payload->>'place'='web'
    and not exists(select 1 from lemma_life.private_companion_items where owner_id=p_owner
      and session_id=p_browser and expires_at>clock_timestamp())
    and not exists(select 1 from public.life_browser_events newer
      where newer.user_id=p_owner and newer.session_id=p_browser and newer.kind in ('page','snapshot')
        and (newer.seq>e.seq or newer.payload->>'profile'='private' or newer.payload->>'private'='true')
        and newer.seq=(select max(last_page.seq) from public.life_browser_events last_page
          where last_page.user_id=p_owner and last_page.session_id=p_browser and last_page.kind in ('page','snapshot')))
$$;
revoke all on function lemma_life.line_browser(uuid,uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;


create function public.life_line_owner(p_op text,p_call uuid default null,p_place text default null,p_words text default null,
  p_listener uuid default null,p_browser uuid default null,p_event uuid default null,p_task text default null,
  p_research jsonb default null,p_message uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=lemma_life.first_party_owner();
  own_session uuid;
  call_row lemma_life.line_calls;
  listener_row lemma_life.line_listeners;
  wake lemma_life.line_wakes;
  version_no bigint;
  state jsonb;
  denied constant jsonb:='{"status":"unavailable"}';
begin
  if who is null or not lemma_life.line_on(who) then return denied; end if;
  own_session:=(current_setting('request.jwt.claims',true)::jsonb->>'session_id')::uuid;
  perform lemma_life.line_refresh(who);
  select * into call_row from lemma_life.line_calls where user_id=who and
    (id=p_call or (p_call is null and status in ('waiting','joined')));
  select * into wake from lemma_life.line_wakes where user_id=who;
  if p_place is not null and p_place not in ('today','tutor','life','web','widget','routine','task','research') then return denied; end if;
  if p_words is not null and (char_length(p_words)>2000 or btrim(p_words)='') then return denied; end if;
  if p_message is not null and (p_op is distinct from 'status' or p_call is null) then return denied; end if;
  if p_research is not null and p_place is distinct from 'research' then return denied; end if;
  if p_place='research' then
    -- Only an explicit Start on an existing call from the choosing Owner session.
    if p_op is distinct from 'send' or p_call is null or p_words is null or char_length(p_words)>1000
      or p_listener is not null or p_browser is not null or p_event is not null or p_task is not null
      or not lemma_life.research_enabled(who) then return denied; end if;
    if p_research is not null then
      if not public.reader_object(p_research,array['depth','prefer','avoid','visible','sub_questions'],array['depth'])
        or lemma_life.research_budget(p_research->>'depth') is null
        or not lemma_life.research_string_list(coalesce(p_research->'prefer','[]'),20,267)
        or not lemma_life.research_string_list(coalesce(p_research->'avoid','[]'),20,267)
        or not lemma_life.research_string_list(coalesce(p_research->'sub_questions','[]'),6,300)
        or (p_research ? 'visible' and jsonb_typeof(p_research->'visible') is distinct from 'boolean') then return denied; end if;
      if not lemma_life.research_origins(array(select jsonb_array_elements_text(p_research->'prefer')))
        or not lemma_life.research_origins(array(select jsonb_array_elements_text(p_research->'avoid'))) then return denied; end if;
    end if;
  end if;
  if p_op in ('use','cloud') then
    if p_call is not null or p_place is null or p_place='task' or p_browser is not null or p_event is not null
      or p_task is not null then return denied; end if;
    if call_row.id is not null then return '{"status":"busy"}'; end if;
    if p_op='use' then
      select * into listener_row from lemma_life.line_listeners where user_id=who and id=p_listener
        and until_at>clock_timestamp();
      if not found then return '{"status":"left"}'; end if;
    else
      if p_listener is not null or wake.user_id is null then return '{"status":"setup"}'; end if;
      if wake.retry_at>clock_timestamp() then
        return jsonb_strip_nulls(jsonb_build_object('status','often','limited',true,'retry_at',case when wake.retry_known then wake.retry_at end));
      end if;
    end if;
    insert into lemma_life.line_calls(user_id,owner_session,choice,listener,at_place,wake_version)
      values(who,own_session,p_op,p_listener,p_place,case when p_op='cloud' then wake.version end)
      returning * into call_row;
    if p_words is not null then
      insert into lemma_life.line_messages(user_id,call_id,place,words) values(who,call_row.id,p_place,p_words);
    end if;
  elsif p_op='status' then
    if p_call is not null and call_row.id is null then return denied; end if;
    -- Reopening the same first-party session must not lose a timed-out line.
    -- Never revive a prior draft after the Owner made a newer choice.
    if p_call is null and call_row.id is null then
      select * into call_row from lemma_life.line_calls c
      where c.user_id=who and c.owner_session=own_session and c.status='nobody'
        and c.id=(select id from lemma_life.line_calls where user_id=who and owner_session=own_session
          order by opened_at desc,id desc limit 1)
        and exists(select 1 from lemma_life.line_messages m where
          (m.user_id,m.call_id)=(who,c.id) and m.taken_at is null);
    end if;
  elsif p_op='remove' then
    delete from lemma_life.line_wakes where user_id=who;
    update lemma_life.line_calls set status='cancelled',work_paused=true
      where user_id=who and choice='cloud' and status in ('waiting','joined');
    return '{"status":"removed","configured":false}';
  elsif p_call is null or call_row.id is null or call_row.owner_session<>own_session then return denied;
  elsif p_op='cancel' then
    update lemma_life.line_calls set status='cancelled',work_paused=true
      where user_id=who and id=p_call returning * into call_row;
  elsif call_row.status<>'joined' then return denied;
  elsif p_op='bind' then
    select * into listener_row from lemma_life.line_listeners where user_id=who and id=call_row.listener;
    select b.attachment_version into version_no from public.life_clients a join lateral
      lemma_life.site_access_binding(who,a.id,a.oauth_client_id,listener_row.auth_session,p_browser,false) b on true
      where a.user_id=who and a.id=listener_row.client_id and a.status='active';
    if version_no is null or p_place is distinct from 'web' or
      exists(select 1 from lemma_life.private_companion_items where owner_id=who and session_id=p_browser and expires_at>clock_timestamp())
      or coalesce((select payload->>'profile'='private' or payload->>'private'='true'
        from public.life_browser_events where user_id=who and session_id=p_browser and kind in ('page','snapshot')
        order by seq desc limit 1),false) then return denied; end if;
    insert into lemma_life.line_bindings(user_id,session_id,attachment_version,call_id)
      values(who,p_browser,version_no,p_call)
      on conflict(user_id,session_id,attachment_version) do update set call_id=excluded.call_id;
    return '{"status":"bound"}';
  elsif p_op in ('send','place','start','resume') then
    if p_place is null or (p_op<>'place' and p_words is null) then return denied; end if;
    if p_place='task' then
      if p_op not in ('start','resume') or p_browser is null or p_event is null
        or (p_op='resume' and (call_row.driving is distinct from p_browser or
          call_row.driving_task is distinct from p_task or not call_row.work_paused))
        or (p_op='start' and call_row.driving=p_browser and call_row.driving_task is not distinct from p_task
          and call_row.work_paused) then return denied; end if;
      if call_row.busy is not null then return '{"status":"busy"}'; end if;
    elsif p_op in ('start','resume') or p_task is not null then return denied;
    end if;
    if p_browser is not null or p_event is not null then
      if p_place not in ('web','task') or p_op='place' then return denied; end if;
      select * into listener_row from lemma_life.line_listeners where user_id=who and id=call_row.listener;
      version_no:=lemma_life.line_browser(who,p_browser,p_event,listener_row.client_id,listener_row.auth_session,p_place='task');
      if not exists(select 1 from lemma_life.line_bindings b
        where (b.user_id,b.session_id,b.attachment_version,b.call_id)=(who,p_browser,version_no,p_call)) then return denied; end if;
      if version_no is null or not exists(select 1 from public.life_browser_events e where e.user_id=who and e.id=p_event
        and e.session_id=p_browser and e.payload->>'text'=p_words and e.created_at>=call_row.opened_at) then return denied; end if;
      if exists(select 1 from lemma_life.line_messages where user_id=who and event_id=p_event) then return denied; end if;
      if p_task is not null and not exists(select 1 from lemma_life.drive_tasks t
        join lemma_life.drive_task_sessions s on s.task_id=t.id and s.generation=t.generation and s.ended is null
        where t.user_id=who and s.browser_session_ref=p_browser::text and t.ref=p_task
        and t.retention_until>clock_timestamp() and t.state='active') then return denied; end if;
    end if;
    if call_row.at_place<>p_place or p_op in ('start','resume') then
      update lemma_life.line_messages set answered_at=clock_timestamp(),reply=jsonb_build_object(
        'status',case when place='task' then 'work-paused' else 'interrupted' end)
        where user_id=who and call_id=p_call and taken_at is not null and answered_at is null;
    end if;
    update lemma_life.line_calls set at_place=p_place,
      driving=case when p_place='task' then p_browser else driving end,
      driving_task=case when p_place='task' then p_task else driving_task end,
      work_paused=case when p_place='task' then false when driving is not null then true else work_paused end
      where user_id=who and id=p_call returning * into call_row;
    if p_op<>'place' then
      insert into lemma_life.line_messages(user_id,call_id,place,words,browser_id,event_id,attachment_version,task_ref,research)
        values(who,p_call,p_place,p_words,p_browser,p_event,version_no,p_task,p_research);
    end if;
  else return denied;
  end if;
  state:=jsonb_build_object('status',coalesce(call_row.status,'none'),'id',call_row.id,
    'configured',wake.user_id is not null,'limited',wake.retry_at>clock_timestamp(),
    'retry_at',case when wake.retry_known then wake.retry_at end,
    'assistant',case when call_row.status='joined' then call_row.assistant end,
    'busy',call_row.busy is not null,'work_paused',call_row.work_paused,
    'listeners',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'assistant',l.assistant) order by l.until_at desc)
      from lemma_life.line_listeners l where l.user_id=who and l.until_at>clock_timestamp()),'[]'::jsonb));
  if call_row.owner_session=own_session then
    state:=state||jsonb_build_object('line',(select jsonb_build_object('id',m.id,'words',m.words,
      'taken',m.taken_at is not null,'reply',m.reply,'place',m.place,'run_id',m.run_id) from lemma_life.line_messages m
      where m.user_id=who and m.call_id=call_row.id and (p_message is null or m.id=p_message)
      order by m.sent_at desc,m.id desc limit 1));
  end if;
  return jsonb_strip_nulls(state);
end $$;
revoke all on function public.life_line_owner(text,uuid,text,text,uuid,uuid,uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_line_owner(text,uuid,text,text,uuid,uuid,uuid,text,jsonb,uuid) to authenticated;

-- The edge verifies the Owner JWT. Only that Owner's live first-party
-- session can provision the ciphertext or atomically claim a selected call.
create function public.life_line_fire(p_owner uuid,p_auth_session uuid,p_op text,p_call uuid default null,
  p_trigger text default null,p_envelope text default null,p_retry integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  wake lemma_life.line_wakes;
  chosen lemma_life.line_calls;
  stamp timestamptz:=clock_timestamp();
  denied constant jsonb:='{"status":"unavailable"}';
begin
  if current_setting('role',true) is distinct from 'service_role' or not lemma_life.line_on(p_owner)
    or not exists(select 1 from auth.sessions where (user_id,id)=(p_owner,p_auth_session)
      and oauth_client_id is null and (not_after is null or not_after>stamp)) then return denied; end if;
  perform lemma_life.line_refresh(p_owner);
  if p_op='setup' then
    if p_trigger is null or p_trigger !~ '^trig_[A-Za-z0-9]+$' or length(p_trigger)>128
      or p_envelope is null or length(p_envelope) not between 40 and 8192 then return denied; end if;
    insert into lemma_life.line_wakes(user_id,trigger_id,envelope) values(p_owner,p_trigger,p_envelope)
      on conflict(user_id) do update set trigger_id=excluded.trigger_id,envelope=excluded.envelope,version=excluded.version;
    return '{"status":"configured"}';
  end if;
  select * into chosen from lemma_life.line_calls where (user_id,id,owner_session)=(p_owner,p_call,p_auth_session)
    and status='waiting' and choice='cloud' for update;
  if not found then return denied; end if;
  select * into wake from lemma_life.line_wakes where user_id=p_owner and version=chosen.wake_version;
  if not found then return denied; end if;
  if p_op='claim' and chosen.fired_at is null then
    if (select count(*) from lemma_life.line_calls where user_id=p_owner and fired_at>stamp-interval '1 hour')>=30 then
      update lemma_life.line_calls set status='often' where user_id=p_owner and id=p_call;
      update lemma_life.line_wakes set retry_known=true,retry_at=(select min(fired_at)+interval '1 hour' from lemma_life.line_calls
        where user_id=p_owner and fired_at>stamp-interval '1 hour') where user_id=p_owner;
      return '{"status":"often"}';
    end if;
    update lemma_life.line_calls set fired_at=stamp where user_id=p_owner and id=p_call;
    return jsonb_build_object('status','claimed','envelope',wake.envelope,'trigger',wake.trigger_id,'place',chosen.at_place);
  elsif chosen.fired_at is not null and p_op in ('uncertain','often','unavailable') then
    if p_op='often' then update lemma_life.line_wakes set retry_known=p_retry is not null,
        retry_at=stamp+make_interval(secs=>greatest(1,least(86400,coalesce(p_retry,60))))
      where user_id=p_owner; end if;
    update lemma_life.line_calls set status=p_op where user_id=p_owner and id=p_call;
    return jsonb_build_object('status',p_op);
  end if;
  return denied;
end $$;
revoke all on function public.life_line_fire(uuid,uuid,text,uuid,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.life_line_fire(uuid,uuid,text,uuid,text,text,integer) to service_role;


-- One listener identity per OAuth session. Only the registered listener the
-- Owner chose may join. A cloud session also needs the freshly fired call ID.
create function public.life_line_exchange(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_op text,p_call uuid default null,p_message uuid default null,p_reply jsonb default null,
  p_poll boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.life_clients;
  permission uuid;
  app text;
  listener_row lemma_life.line_listeners;
  chosen lemma_life.line_calls;
  msg lemma_life.line_messages;
  stamp timestamptz:=clock_timestamp();
  denied constant jsonb:='{"code":"denied"}';
begin
  if current_setting('role',true) is distinct from 'service_role' or not lemma_life.line_on(p_owner)
    or p_request_key is null or p_op is null or p_op not in ('listen','join','next','reply','leave') then return denied; end if;
  perform lemma_life.line_refresh(p_owner);
  actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' then return denied; end if;
  permission:=lemma_life.mcp_grant(actor,'life.propose',p_auth_session);
  if permission is null then return denied; end if;
  if not p_poll then perform lemma_life.mcp_receipt(actor,p_request_key,'life.propose',permission,'propose','line_'||p_op,'served');
  elsif p_op not in ('listen','next') or not exists(select 1 from public.life_grant_uses u
    where (u.user_id,u.request_key,u.client_id,u.grant_id)=(p_owner,p_request_key,actor.id,permission)) then return denied;
  end if;
  app:=lemma_life.line_assistant(p_owner,p_oauth_client);
  if app is null then return denied; end if;
  if p_op='join' and not exists(select 1 from lemma_life.line_calls c where
    (c.user_id,c.id,c.status)=(p_owner,p_call,'waiting') and (
      (c.choice='cloud' and app='claude' and c.fired_at is not null) or
      (c.choice='use' and exists(select 1 from lemma_life.line_listeners l
        where (l.user_id,l.id,l.auth_session,l.client_id,l.assistant)=(c.user_id,c.listener,p_auth_session,actor.id,app)))
    )) then return denied; end if;
  if p_op in ('listen','join') then
    insert into lemma_life.line_listeners(user_id,client_id,auth_session,assistant,until_at)
      values(p_owner,actor.id,p_auth_session,app,stamp+interval '55 seconds')
      on conflict(user_id,auth_session) do update set until_at=excluded.until_at,assistant=excluded.assistant
      returning * into listener_row;
  else
    select * into listener_row from lemma_life.line_listeners
      where (user_id,client_id,auth_session)=(p_owner,actor.id,p_auth_session);
    if not found then return denied; end if;
  end if;
  if p_op='listen' then
    select * into chosen from lemma_life.line_calls where user_id=p_owner and listener=listener_row.id
      and status in ('waiting','joined');
    if not found then return '{"status":"listening"}'; end if;
    return jsonb_build_object('status',chosen.status,'call_id',chosen.id);
  end if;
  select * into chosen from lemma_life.line_calls where user_id=p_owner and id=p_call for update;
  if not found then return denied; end if;
  if p_op='join' then
    if chosen.status<>'waiting'
      or (chosen.choice='use' and chosen.listener is distinct from listener_row.id)
      or (chosen.choice='cloud' and (app<>'claude' or chosen.fired_at is null)) then return denied; end if;
    update lemma_life.line_calls set status='joined',listener=listener_row.id,assistant=app,heartbeat=stamp+interval '75 seconds'
      where user_id=p_owner and id=p_call;
    return jsonb_build_object('status','joined','assistant',app);
  end if;
  if chosen.status<>'joined' or chosen.listener is distinct from listener_row.id
    or chosen.assistant is distinct from app then return denied; end if;
  if p_op='leave' then
    update lemma_life.line_calls set status='left',work_paused=true where user_id=p_owner and id=p_call;
    update lemma_life.line_listeners set until_at=stamp where user_id=p_owner and id=listener_row.id;
    return '{"status":"left"}';
  end if;
  update lemma_life.line_calls set heartbeat=stamp+interval '75 seconds' where user_id=p_owner and id=p_call;
  if chosen.busy is not null then return '{"status":"busy"}'; end if;
  if p_op='reply' then
    if p_reply is null or jsonb_typeof(p_reply)<>'object' or p_reply-array['text','steps']<>'{}'
      or jsonb_typeof(p_reply->'text') is distinct from 'string' or char_length(p_reply->>'text') not between 1 and 4000
      or (p_reply ? 'steps' and (jsonb_typeof(p_reply->'steps') is distinct from 'array'
        or chosen.at_place not in ('today','life','widget','routine'))) then return denied; end if;
    if p_reply ? 'steps' and (jsonb_array_length(p_reply->'steps') not between 1 and 20
      or exists(select 1 from jsonb_array_elements(p_reply->'steps') x
        where jsonb_typeof(x)<>'string' or length(x#>>'{}') not between 1 and 200)) then return denied; end if;
    update lemma_life.line_messages set reply=p_reply,answered_at=stamp
      where (user_id,call_id,id)=(p_owner,p_call,p_message) and taken_at is not null and answered_at is null
        and place=chosen.at_place;
    if not found then return denied; end if;
    return '{"status":"answered"}';
  end if;
  select * into msg from lemma_life.line_messages where user_id=p_owner and call_id=p_call
    and answered_at is null and place=chosen.at_place order by taken_at nulls last,sent_at,id limit 1;
  if not found then return '{"status":"listening"}'; end if;
  if msg.browser_id is not null and (lemma_life.line_browser(p_owner,msg.browser_id,msg.event_id,
    actor.id,p_auth_session,msg.place='task') is distinct from msg.attachment_version
    or (msg.place='task' and (chosen.work_paused or chosen.driving is distinct from msg.browser_id))) then return denied; end if;
  update lemma_life.line_messages set taken_at=coalesce(taken_at,stamp) where user_id=p_owner and call_id=p_call and id=msg.id;
  return jsonb_strip_nulls(jsonb_build_object('status','line','message_id',msg.id,'place',msg.place,
    'text',msg.words,'research',msg.research,'run_id',msg.run_id,'session',msg.browser_id,'task_ref',msg.task_ref,'untrusted',true));
end $$;
revoke all on function public.life_line_exchange(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_line_exchange(uuid,uuid,uuid,bigint,uuid,text,uuid,uuid,jsonb,boolean) to service_role;

-- The tool gateway reads the place on the line taken by this exact session.
-- Serialize even denied attempts with a change of place and with Stop.
create function public.life_line_turn(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_finish boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.life_clients;
  chosen lemma_life.line_calls;
  msg lemma_life.line_messages;
  denied constant jsonb:='{"status":"refused"}';
begin
  if current_setting('role',true) is distinct from 'service_role' or p_request_key is null then return denied; end if;
  if not lemma_life.line_on(p_owner) then return '{"status":"ordinary"}'; end if;
  perform lemma_life.line_refresh(p_owner);
  select c.* into chosen from lemma_life.line_calls c join lemma_life.line_listeners l
    on (l.user_id,l.id)=(c.user_id,c.listener)
    where c.user_id=p_owner and l.auth_session=p_auth_session and c.status='joined' for update of c;
  if not found then
    -- A listener alone has no call scope. Keep late requests from a departed
    -- call inside its last heartbeat, then resume the ordinary grant checks.
    if exists(select 1 from lemma_life.line_calls c join lemma_life.line_listeners l
        on (l.user_id,l.id)=(c.user_id,c.listener)
        where c.user_id=p_owner and l.auth_session=p_auth_session
          and c.status in ('left','cancelled') and c.heartbeat>clock_timestamp()) then return denied; end if;
    return '{"status":"ordinary"}';
  end if;
  if p_finish then
    update lemma_life.line_calls set busy=null,busy_until=null
      where user_id=p_owner and id=chosen.id and busy=p_request_key;
    if not found then return denied; end if;
    return '{"status":"finished"}';
  end if;
  actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' or chosen.busy is not null
    or chosen.assistant is distinct from lemma_life.line_assistant(p_owner,p_oauth_client) then return denied; end if;
  select * into msg from lemma_life.line_messages where user_id=p_owner and call_id=chosen.id
    and taken_at is not null and answered_at is null and place=chosen.at_place;
  if not found then return denied; end if;
  if msg.browser_id is not null and lemma_life.line_browser(p_owner,msg.browser_id,msg.event_id,
    actor.id,p_auth_session,msg.place='task') is distinct from msg.attachment_version then return denied; end if;
  if msg.place='task' and (chosen.work_paused or chosen.driving is distinct from msg.browser_id) then return denied; end if;
  update lemma_life.line_calls set busy=p_request_key,busy_until=clock_timestamp()+interval '2 minutes',
    heartbeat=clock_timestamp()+interval '2 minutes' where user_id=p_owner and id=chosen.id;
  return jsonb_strip_nulls(jsonb_build_object('status','taken','place',msg.place,
    'research_message',case when msg.place='research' and msg.run_id is null then msg.id end,'session',msg.browser_id,'task_ref',msg.task_ref,
    'captures',(select payload->'capture_ids' from public.life_browser_events
      where user_id=p_owner and session_id=msg.browser_id and id=msg.event_id)));
end $$;
revoke all on function public.life_line_turn(uuid,uuid,uuid,bigint,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.life_line_turn(uuid,uuid,uuid,bigint,uuid,boolean) to service_role;


-- Preserve code-based checks and the existing versioned attachment, question,
-- device and receipt checks on the signed carrier.
create or replace function lemma_life.cobrowse_attached_binding(p_owner uuid,p_client uuid,p_oauth_client uuid,p_auth_session uuid,
  p_session uuid,p_allow_paused boolean default false)
returns lemma_life.browser_bindings language plpgsql set search_path = '' as $$
declare
  binding lemma_life.browser_bindings;
  attaching_session uuid;
begin
  binding := lemma_life.site_access_binding(p_owner,p_client,p_oauth_client,p_auth_session,p_session,p_allow_paused);
  if binding.session_id is null then return null; end if;
  if lemma_life.line_on(p_owner) and exists(select 1 from lemma_life.line_bindings x
    where (x.user_id,x.session_id,x.attachment_version)=(p_owner,p_session,binding.attachment_version)) then
    if exists(select 1 from lemma_life.line_bindings x
      join lemma_life.line_calls c on (c.user_id,c.id)=(x.user_id,x.call_id)
      join lemma_life.line_listeners l on (l.user_id,l.id)=(c.user_id,c.listener)
      where (x.user_id,x.session_id,x.attachment_version)=(p_owner,p_session,binding.attachment_version)
        and c.status='joined' and c.heartbeat>clock_timestamp()
        and (l.client_id,l.auth_session)=(p_client,p_auth_session)
        and not exists(select 1 from lemma_life.private_companion_items where owner_id=p_owner
          and session_id=p_session and expires_at>clock_timestamp())
        and not coalesce((select payload->>'profile'='private' or payload->>'private'='true'
          from public.life_browser_events where user_id=p_owner and session_id=p_session and kind in ('page','snapshot')
          order by seq desc limit 1),false)) then return binding; end if;
    return null;
  end if;
  select b.calling_session into attaching_session from lemma_life.browser_calls b
    join lemma_life.mcp_call_details a using (user_id,request_key)
    where (b.user_id,b.session_id,b.client_id,b.scope,b.grant_id,b.attachment_version) =
      (p_owner,p_session,p_client,binding.scope,binding.grant_id,binding.attachment_version)
      and b.operation = 'attach' and b.released_at is not null and (a.tool,a.operation,a.outcome) = ('browser_read','attach','done')
    order by b.released_at desc,b.request_key limit 1;
  if found then
    if attaching_session = p_auth_session then return binding; end if;
    return null;
  end if;
  -- A phone-approved chat start creates its binding from a unique request
  -- grant. A later successful code attach takes precedence at its new version.
  if exists (
    select 1 from public.life_grants g
    join lemma_life.cobrowse_access_requests r on (r.user_id,r.request_id) = (g.user_id,g.request_id)
    join lemma_life.mcp_approval_devices a on (a.user_id,a.request_id) = (g.user_id,g.request_id)
    join public.life_browser_sessions s on (s.user_id,s.device_id,s.device_key_id,s.generation) =
      (a.user_id,a.device_id,a.device_key_id,g.generation)
    where (g.user_id,g.id,g.client_id,g.scope) = (p_owner,binding.grant_id,p_client,binding.scope)
      and s.id = p_session and r.auth_session_id = p_auth_session
  ) then return binding; end if;
  return null;
end
$$;

create or replace function public.life_cobrowse_record_owner_message(p_owner uuid,p_auth_session uuid,p_session uuid,p_device uuid,
  p_generation bigint,p_attachment_version bigint,p_key text,p_id uuid,p_payload jsonb,p_result_sha256 bytea)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  ref text;
  previous_digest bytea;
  question lemma_life.cobrowse_owner_questions;
begin
  perform lemma_life.cobrowse_provenance('phone','owner_message','Send message to attached chat');
  if current_setting('role',true) is distinct from 'service_role' or p_attachment_version is null
    or p_id is null or octet_length(p_result_sha256) is distinct from 32 then return false; end if;

  perform 1 from lemma_life.cobrowse_upload_context(p_owner,p_auth_session,p_session,p_device) d
    where (d.generation,d.attachment_version,d.key_id) = (p_generation,p_attachment_version,p_key);
  if not found then return false; end if;

  if not exists (
    select 1 from lemma_life.browser_bindings b
    join public.life_clients c on (c.user_id,c.id) = (b.user_id,b.client_id)
    join auth.sessions a on (a.user_id,a.oauth_client_id) = (c.user_id,c.oauth_client_id)
    where (b.user_id,b.session_id,b.attachment_version) = (p_owner,p_session,p_attachment_version)
      and (a.not_after is null or a.not_after > clock_timestamp())
      and (lemma_life.cobrowse_attached_binding(p_owner,c.id,c.oauth_client_id,a.id,p_session)).attachment_version = p_attachment_version
  ) then return false; end if;

  if jsonb_typeof(p_payload) is distinct from 'object'
    or (p_payload ? 'place' and (not lemma_life.line_on(p_owner) or
      jsonb_typeof(p_payload->'place') is distinct from 'string' or p_payload->>'place' not in ('today','tutor','life','web')))
    or p_payload - array['text','capture_ids','answer_to','tabs','place'] <> '{}'::jsonb
    or jsonb_typeof(p_payload->'text') is distinct from 'string' or char_length(p_payload->>'text') not between 1 and 2000
    or jsonb_typeof(p_payload->'capture_ids') is distinct from 'array' then return false; end if;
  if jsonb_array_length(p_payload->'capture_ids') > 4 or pg_column_size(p_payload) > 8192
    or octet_length(p_payload::text) > 8192 then return false; end if;
  if p_payload ? 'tabs' and not lemma_life.cobrowse_valid_tabs(p_payload->'tabs') then return false; end if;
  if p_payload ? 'answer_to' and (jsonb_typeof(p_payload->'answer_to') is distinct from 'string'
    or pg_input_is_valid(p_payload->>'answer_to','uuid') is not true
    or (p_payload->>'answer_to') <> ((p_payload->>'answer_to')::uuid)::text) then return false; end if;

  select r.upload_sha256 into previous_digest from lemma_life.cobrowse_owner_message_receipts r
    where (r.user_id,r.session_id,r.event_id) = (p_owner,p_session,p_id);
  if found then return previous_digest = p_result_sha256; end if;
  if exists (select 1 from public.life_browser_events e where (e.user_id,e.session_id,e.id) = (p_owner,p_session,p_id))
    then return false; end if;

  for ref in select jsonb_array_elements_text(p_payload->'capture_ids') loop
    if pg_input_is_valid(ref,'uuid') is not true then return false; end if;
    if ref <> (ref::uuid)::text then return false; end if;
    perform 1 from public.life_owner_captures c where (c.owner_id,c.session_id,c.id) = (p_owner,p_session,ref::uuid)
      and (c.pinned or c.expires_at > clock_timestamp()) for share;
    if not found then return false; end if;
  end loop;

  if p_payload ? 'answer_to' then
    select * into question from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.id) = (p_owner,p_session,(p_payload->>'answer_to')::uuid) for update;
    -- The question must belong to this attachment, still be pending and unexpired, and the reply must be
    -- one of its choices or, when it allows, free text.
    if not found or question.attachment_version <> p_attachment_version or question.state <> 'pending'
      or question.expires_at <= clock_timestamp()
      or not (exists (select 1 from jsonb_array_elements(question.choices) c where c->>'label' = p_payload->>'text')
        or question.allow_text) then return false; end if;
  end if;

  insert into public.life_browser_events(user_id,session_id,id,kind,payload)
    values (p_owner,p_session,p_id,'owner_message',p_payload);
  insert into lemma_life.cobrowse_owner_message_receipts(user_id,session_id,event_id,upload_sha256)
    values (p_owner,p_session,p_id,p_result_sha256);
  if p_payload ? 'answer_to' then
    update lemma_life.cobrowse_owner_questions q set state = 'answered',answer_event_id = p_id
      where (q.user_id,q.session_id,q.id) = (p_owner,p_session,(p_payload->>'answer_to')::uuid);
  end if;
  return true;
end
$$;

create or replace function public.life_browser_next(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_session uuid,p_wait_ms integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  binding lemma_life.browser_bindings;
  messages jsonb;
  final_seq bigint;
  unanswered lemma_life.cobrowse_owner_questions;
begin
  perform lemma_life.cobrowse_provenance('mcp','browser_read','Read browser owner messages');
  if current_setting('role',true) is distinct from 'service_role' then return '{"code":"denied"}'; end if;
  if (p_session is not null and p_request_key is not null and p_wait_ms between 1000 and 25000) is not true then
    raise exception 'Invalid owner message read' using errcode = '22023';
  end if;

  perform 1 from public.life_policy where user_id = p_owner for update;
  actor := lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status = 'active' and not exists (select 1 from public.account_deletion_requests d where d.user_id = p_owner) then
    binding := lemma_life.cobrowse_attached_binding(p_owner,actor.id,p_oauth_client,p_auth_session,p_session,true);
  end if;
  -- A call-bound chat never falls through to the legacy event queue
  -- for another OAuth session, a private page, or an expired connection.
  if binding.session_id is null and lemma_life.line_on(p_owner) and exists(
    select 1 from lemma_life.line_bindings x join lemma_life.browser_attachment_versions v
      on (v.user_id,v.session_id,v.version)=(x.user_id,x.session_id,x.attachment_version)
      where x.user_id=p_owner and x.session_id=p_session) then return '{"code":"denied"}'; end if;
  if binding.session_id is not null then
    if not lemma_life.drive_browser_unlinked(p_owner,p_session) then
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','denied',p_session);
      return '{"code":"denied"}'::jsonb;
    end if;
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',e.id,'seq',e.seq,'text',e.payload->'text',
      'capture_ids',e.payload->'capture_ids','answer_to',e.payload->'answer_to','tabs',e.payload->'tabs',
      'place',case when lemma_life.line_on(p_owner) then e.payload->'place' end,
      'created_at',e.created_at)) order by e.seq),max(e.seq)
      into messages,final_seq
      from (
        select event.id,event.seq,event.payload,event.created_at from public.life_browser_events event
        where (event.user_id,event.session_id,event.kind) = (p_owner,p_session,'owner_message')
          and (not lemma_life.line_on(p_owner) or not exists(
            select 1 from lemma_life.line_bindings x where (x.user_id,x.session_id,x.attachment_version)=
              (p_owner,p_session,binding.attachment_version))
            or exists(select 1 from lemma_life.line_bindings x join lemma_life.line_messages m
              on (m.user_id,m.call_id,m.event_id)=(x.user_id,x.call_id,event.id)
              where (x.user_id,x.session_id,x.attachment_version)=(p_owner,p_session,binding.attachment_version)
              and m.taken_at is not null and m.answered_at is null))
          and event.seq > coalesce((select c.last_seq from lemma_life.browser_owner_message_cursors c
            where (c.user_id,c.session_id,c.attachment_version) = (p_owner,p_session,binding.attachment_version)),0)
        order by event.seq limit 20
      ) e;
    if final_seq is not null then
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','done',p_session);
      insert into lemma_life.browser_owner_message_cursors (user_id,session_id,attachment_version,last_seq)
        values (p_owner,p_session,binding.attachment_version,final_seq)
        on conflict (user_id,session_id,attachment_version) do update set last_seq = excluded.last_seq;
      return jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,'untrusted',true,
        'payload',jsonb_build_object('kind','owner_messages','messages',messages)));
    end if;
    -- Neither prior questions nor unrelated events from an earlier attachment
    -- belong to this call. A new signed line arrives via line.next.
    if lemma_life.line_on(p_owner) and exists(select 1 from lemma_life.line_bindings x where
        (x.user_id,x.session_id,x.attachment_version)=(p_owner,p_session,binding.attachment_version)) then
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','denied',p_session);
      return '{"code":"denied"}';
    end if;
    -- No owner message is waiting. Report one unanswered question, once.
    select * into unanswered from lemma_life.cobrowse_owner_questions q
      where (q.user_id,q.session_id,q.attachment_version) = (p_owner,p_session,binding.attachment_version)
        and q.state = 'pending' and q.expires_at <= clock_timestamp()
      order by q.created_at,q.id limit 1 for update;
    if found then
      update lemma_life.cobrowse_owner_questions q set state = 'no_answer'
        where (q.user_id,q.session_id,q.id) = (p_owner,p_session,unanswered.id);
      perform lemma_life.cobrowse_receipt(actor,p_request_key,binding.scope,binding.grant_id,'browser_read','next','done',p_session);
      return jsonb_build_object('value',jsonb_build_object('status','done','session',p_session,'untrusted',true,
        'payload',jsonb_build_object('kind','owner_question','answer_to',unanswered.id,'answer','no answer')));
    end if;
  end if;
  return public.life_browser_begin(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,
    'browser_read','next',p_session,'{}'::jsonb,p_wait_ms);
end
$$;

-- A Start must still own the exact taken line when the run is created.
-- The existing gateway checks grants and writes the research receipt in
-- this same transaction. Follow-up reads never hold the turn lease.
create function public.life_line_research(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_operation text,p_args jsonb,p_message uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.life_clients;
  chosen lemma_life.line_calls;
  msg lemma_life.line_messages;
  linked lemma_life.line_calls;
  options jsonb;
  result jsonb;
  run uuid;
  denied constant jsonb:='{"ok":false,"code":"refused"}';
begin
  if current_setting('role',true) is distinct from 'service_role' or p_request_key is null
    or not lemma_life.research_external_operation(p_operation) then return denied; end if;
  -- Even a caller without the new look cannot claim another Owner's run.
  if p_operation<>'start' then
    if p_message is not null or coalesce(p_args->>'run_id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then return denied; end if;
    run:=(p_args->>'run_id')::uuid;
    select c.* into linked from lemma_life.line_messages m join lemma_life.line_calls c
      on (c.user_id,c.id)=(m.user_id,m.call_id) where m.run_id=run;
    if linked.user_id<>p_owner then return denied; end if;
  end if;
  if not lemma_life.line_on(p_owner) then
    if p_operation='start' then return denied; end if;
    return '{"status":"ordinary"}';
  end if;
  perform lemma_life.line_refresh(p_owner);
  select c.* into chosen from lemma_life.line_calls c join lemma_life.line_listeners l
    on (l.user_id,l.id)=(c.user_id,c.listener)
    where c.user_id=p_owner and l.auth_session=p_auth_session and c.status='joined';
  if p_operation<>'start' then
    if linked.id is null then
      -- An ordinary, unrelated search keeps its previous grants. The usual
      -- turn check also handles the final heartbeat of a departed session.
      if chosen.id is null then return '{"status":"ordinary"}'; end if;
      return denied;
    end if;
    if (chosen.id is not null and chosen.id<>linked.id)
      or not exists(select 1 from public.life_research_runs r where r.id=run and r.owner_id=p_owner)
      or not exists(select 1 from lemma_life.line_listeners l join public.life_clients a
        on (a.user_id,a.id)=(l.user_id,l.client_id)
        where (l.user_id,l.id,l.auth_session,a.oauth_client_id)=(p_owner,linked.listener,p_auth_session,p_oauth_client))
      then return denied; end if;
    -- Departure does not stop previously started reading. The research
    -- gateway still applies every grant, budget and Stop on every operation.
    return jsonb_build_object('status','continue','run_id',run);
  end if;

  if chosen.id is null or chosen.busy is distinct from p_request_key or chosen.at_place<>'research'
    or p_message is null or not lemma_life.research_enabled(p_owner) then return denied; end if;
  actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active'
    or chosen.assistant is distinct from lemma_life.line_assistant(p_owner,p_oauth_client)
    or not exists(select 1 from lemma_life.line_listeners l
      where (l.user_id,l.id,l.client_id)=(p_owner,chosen.listener,actor.id)) then return denied; end if;
  select * into msg from lemma_life.line_messages where user_id=p_owner and call_id=chosen.id
    and id=p_message and place='research' and taken_at is not null and answered_at is null and run_id is null for update;
  if not found or p_args->>'question' is distinct from msg.words then return denied; end if;
  if msg.research is not null then
    options:='{"prefer":[],"avoid":[],"visible":false}';
    if (options||(msg.research-'sub_questions')) is distinct from (options||(p_args-'question')) then return denied; end if;
  end if;
  result:=public.life_research_mcp(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,'start',p_args);
  if result->'ok'='true'::jsonb then
    run:=(result#>>'{run,run_id}')::uuid;
    if not exists(select 1 from public.life_research_runs r where r.id=run and r.owner_id=p_owner)
      then raise exception 'Missing research run'; end if;
    update lemma_life.line_messages set run_id=run where user_id=p_owner and call_id=chosen.id and id=msg.id;
  end if;
  return result;
end $$;
revoke all on function public.life_line_research(uuid,uuid,uuid,bigint,uuid,text,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function public.life_line_research(uuid,uuid,uuid,bigint,uuid,text,jsonb,uuid) to service_role;
