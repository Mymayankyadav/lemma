-- The phone supplies identifiers only. All owner reads use the live first-party
-- session, even for functions that return no rows when a record is unavailable.
create function public.life_browser_assistant(p_session uuid, p_device uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when u.address ~* '^https://claude[.]ai(:443)?([/?#]|$)' then 'claude'
    when u.address ~* '^https://chatgpt[.]com(:443)?([/?#]|$)' then 'chatgpt'
    else 'other' end
  from public.life_browser_sessions s
  join public.life_device_keys k on (k.user_id,k.app_device_id,k.id)=(s.user_id,s.device_id,s.device_key_id)
    and k.purpose='device' and k.revoked_at is null
  join public.life_policy p on (p.user_id,p.generation)=(s.user_id,s.generation) and p.enabled
  join public.life_clients c on (c.user_id,c.id)=(s.user_id,s.client_id) and c.status='active'
  join auth.oauth_clients a on a.id=c.oauth_client_id and a.deleted_at is null
  -- Some providers omit the optional client URI. The approved OAuth redirect
  -- is registered with the provider too. Neither display label is an identity.
  cross join lateral (select coalesce(nullif(to_jsonb(a)->>'client_uri',''),(
    select r.redirect_uri from auth.oauth_authorizations r
    where r.user_id=s.user_id and r.client_id=a.id and r.status='approved'
    order by r.created_at desc,r.id limit 1)) as address) u
  where s.user_id=lemma_life.first_party_owner() and s.device_id=p_device and s.id=p_session
    and s.mode in ('watch','drive') and s.state in ('active','paused')
    and s.ended_at is null and s.expires_at>statement_timestamp()
$$;
revoke all on function public.life_browser_assistant(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_browser_assistant(uuid,uuid) to authenticated;

create function public.life_sets_ready()
returns table(id uuid,title text,pages bigint,ready bigint)
language sql stable security definer set search_path = '' as $$
  select c.id,c.title,count(r.url),count(r.url) filter (where r.prepared_at is not null)
  from public.life_collections c
  left join public.life_collection_rows r on (r.user_id,r.collection_id)=(c.user_id,c.id)
  where c.user_id=lemma_life.first_party_owner()
  group by c.user_id,c.id order by c.created_at desc,c.id
$$;
revoke all on function public.life_sets_ready() from public, anon, authenticated, service_role;
grant execute on function public.life_sets_ready() to authenticated;

create function public.study_next_step()
returns table(name text,topic text)
language sql stable security definer set search_path = '' as $$
  select c.steps->>c.current_step,
    array_to_string((regexp_split_to_array(btrim(c.title),'[[:space:]]+'))[1:12],' ')
  from public.projects p join public.checkpoints c on (c.user_id,c.project_id)=(p.user_id,p.id)
  where p.user_id=lemma_life.first_party_owner() and p.status='active'
    and c.plan_state='active' and c.status<>'demonstrated' and c.current_step<jsonb_array_length(c.steps)
    and not exists (
      select from public.checkpoint_prereqs e join public.checkpoints pre
        on (pre.user_id,pre.id)=(e.user_id,e.prereq_id)
      where e.user_id=c.user_id and e.checkpoint_id=c.id and pre.status<>'demonstrated')
  order by p.last_activity_at desc nulls last,(c.status='in_progress') desc,p.updated_at desc,c.position,c.id
  limit 1
$$;
revoke all on function public.study_next_step() from public, anon, authenticated, service_role;
grant execute on function public.study_next_step() to authenticated;

-- An open consumes the payload. Keep rate timestamps separately so that even
-- immediate opens cannot refund the rolling quota. No address or title in them.
create table public.page_sends (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  device_id uuid not null,
  address text not null check (char_length(address) between 1 and 2000
    and address ~* '^https?://([[:alnum:]]([[:alnum:].-]*[[:alnum:]])?|\[[a-f0-9:.]+\])(:[0-9]{1,5})?([/?#][^[:space:][:cntrl:]]*)?$'
    and strpos(address,chr(92))=0),
  title text not null check (char_length(title) between 1 and 500 and title !~ '[[:cntrl:]]'),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (user_id,device_id) references public.app_devices(user_id,id) on delete cascade
);
create index page_sends_device on public.page_sends(user_id,device_id,created_at);
create index page_sends_age on public.page_sends(created_at);
alter table public.page_sends enable row level security;
revoke insert, update, delete, truncate on public.page_sends from anon, authenticated;
revoke select, references, trigger on public.page_sends from public, anon, authenticated;

create table lemma_life.page_send_times (
  user_id uuid not null references auth.users(id) on delete cascade,
  send_id bigint primary key,
  sent_at timestamptz not null,
  notified_at timestamptz
);
create index page_send_times_owner on lemma_life.page_send_times(user_id,sent_at);
alter table lemma_life.page_send_times enable row level security;
revoke insert, update, delete, truncate on lemma_life.page_send_times from anon, authenticated;

create function public.page_send(p_device uuid,p_address text,p_title text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_life.first_party_owner();
  sent timestamptz;
  send_id bigint;
begin
  if not exists(select from public.app_devices d where d.user_id=owner_id and d.id=p_device) then
    raise exception 'Device unavailable' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('page_send:'||owner_id::text,0));
  sent:=clock_timestamp();
  if (select count(*) from lemma_life.page_send_times
      where user_id=owner_id and sent_at>sent-interval '1 hour')>=20 then
    raise exception 'Page send limit reached' using errcode='54000';
  end if;
  insert into public.page_sends(user_id,device_id,address,title,created_at)
    values(owner_id,p_device,p_address,btrim(p_title),sent) returning id into send_id;
  insert into lemma_life.page_send_times(user_id,send_id,sent_at) values(owner_id,send_id,sent);
  return send_id;
end $$;
revoke all on function public.page_send(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.page_send(uuid,text,text) to authenticated;

create function public.page_inbox(p_device uuid)
returns table(id text,title text,created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id::text,s.title,s.created_at from public.page_sends s
  where s.user_id=lemma_life.first_party_owner() and s.device_id=p_device
    and s.created_at>statement_timestamp()-interval '24 hours'
  order by s.created_at,s.id
$$;
revoke all on function public.page_inbox(uuid) from public, anon, authenticated, service_role;
grant execute on function public.page_inbox(uuid) to authenticated;

create function public.page_open(p_device uuid,p_send bigint)
returns text language sql security definer set search_path = '' as $$
  delete from public.page_sends s
  where s.user_id=lemma_life.first_party_owner() and s.device_id=p_device and s.id=p_send
    and s.created_at>statement_timestamp()-interval '24 hours'
  returning s.address
$$;
revoke all on function public.page_open(uuid,bigint) from public, anon, authenticated, service_role;
grant execute on function public.page_open(uuid,bigint) to authenticated;

create function lemma_life.purge_page_sends()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.page_sends where created_at<=statement_timestamp()-interval '24 hours';
  delete from lemma_life.page_send_times
    where sent_at<=statement_timestamp()-interval '24 hours'
      and (notified_at is null or notified_at<=statement_timestamp()-interval '25 hours');
end $$;
revoke all on function lemma_life.purge_page_sends() from public, anon, authenticated, service_role;
do $$
begin
  if exists(select from pg_catalog.pg_extension where extname='pg_cron') then
    perform cron.schedule('lemma-page-sends-expiry','* * * * *','select lemma_life.purge_page_sends()');
  end if;
end $$;

-- A web summary exposes only public page metadata from the current personal
-- tabs. It cannot start or stop work, act on approvals, or read a tab body.
create function public.life_web_tasks()
returns table(ref text,name text,state text,started_at timestamptz,ended_at timestamptz,pages jsonb)
language sql stable security definer set search_path = '' as $$
  select t.ref,t.title,t.state,session.started,session.ended,coalesce(tabs.pages,'[]'::jsonb)
  from lemma_life.drive_tasks t
  left join lateral (
    select min(s.started) as started,
      case when bool_and(s.ended is not null) then max(s.ended) end as ended
    from lemma_life.drive_task_sessions s where s.task_id=t.id
  ) session on true
  left join lateral (
    select jsonb_agg(distinct x.payload->>'site' order by x.payload->>'site') as pages
    from lemma_life.drive_task_transient x
    where x.task_id=t.id and x.generation=t.generation and x.category='tab'
      and x.expires>statement_timestamp() and x.payload->>'profile'='personal'
      and x.payload->>'site' ~ '^https?://[^/?#@[:space:]]+$'
  ) tabs on true
  where t.user_id=lemma_life.first_party_owner() and t.retention_until>statement_timestamp()
    and lemma_life.drive_chat_enabled(t.user_id)
  order by session.started desc nulls last,t.ref
$$;
revoke all on function public.life_web_tasks() from public, anon, authenticated, service_role;
grant execute on function public.life_web_tasks() to authenticated;

-- Both actions arrive through the same signature-verifying phone channel.
-- Grant uses the original approval path, including the exact file version.
create function public.drive_helper_file(p_owner uuid,p_auth_session uuid,p_statement jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t lemma_life.drive_tasks;
  m lemma_life.drive_task_participants;
  phone uuid;
  a jsonb:=p_statement->'scope';
begin
  if current_setting('role',true) is distinct from 'service_role'
    or p_statement->>'domain' is distinct from 'drive-participant-v1'
    or a->>'resource' is distinct from 'file' or a->>'access' is distinct from 'read'
    or jsonb_typeof(a->'file_version') is distinct from 'number'
    or a-array['resource','resource_ref','access','file_version']<>'{}'::jsonb then
    raise exception 'Signed file decision required' using errcode='42501';
  end if;
  if p_statement->>'action'='grant_scope' then
    return public.drive_owner_apply(p_owner,p_auth_session,p_statement);
  end if;
  t:=lemma_life.drive_task_lock(p_owner,p_statement->>'task');
  phone:=lemma_life.drive_require_device(p_owner,p_auth_session,p_statement,true);
  select * into m from lemma_life.drive_task_participants
    where task_id=t.id and ref=p_statement->>'ref' and state='active';
  if not found or p_statement->>'action' is distinct from 'revoke_file_read'
     or m.role='security' or m.principal='owner'
     or t.generation is distinct from (p_statement->>'generation')::int
     or m.epoch is distinct from (p_statement->>'revision')::int
     or p_statement->>'digest' is null
     or p_statement->>'digest' is distinct from lemma_life.drive_participant_digest(t,m) then
    raise exception 'Participant unavailable' using errcode='42501';
  end if;
  insert into lemma_life.drive_transport_nonces(device_id,nonce,expires)
    values(phone,(p_statement->>'statement_id')::uuid,(p_statement->>'expires_at')::timestamptz);
  update lemma_life.drive_task_grants set revoked=clock_timestamp()
    where task_id=t.id and participant_id=m.id and generation=t.generation
      and resource='file' and resource_ref=a->>'resource_ref' and access='read' and revoked is null
      and (file_version is null or file_version=(a->>'file_version')::int);
  return jsonb_build_object('accepted',true,'ref',m.ref);
end $$;
revoke all on function public.drive_helper_file(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.drive_helper_file(uuid,uuid,jsonb) to service_role;

create table lemma_life.drive_source_lines (
  task_id uuid not null references lemma_life.drive_tasks(id) on delete cascade,
  position int not null check(position>0),
  line text not null check(char_length(line) between 1 and 1000 and btrim(line)<>'' and line !~ '[[:cntrl:]]'),
  version_id uuid not null references lemma_life.drive_task_file_versions(id) on delete cascade,
  page int not null check(page>0),
  request_key uuid not null,
  primary key(task_id,position),
  unique(task_id,request_key)
);
alter table lemma_life.drive_source_lines enable row level security;
revoke insert, update, delete, truncate on lemma_life.drive_source_lines from anon, authenticated;

create function public.drive_add_source_line(p_owner uuid,p_client uuid,p_task text,p_generation int,p_epoch int,
  p_request_key uuid,p_version text,p_page int,p_line text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  t lemma_life.drive_tasks;
  actor lemma_life.drive_task_participants;
  v uuid;
  pos int;
begin
  t:=lemma_life.drive_task_lock(p_owner,p_task);
  actor:=lemma_life.drive_chat_actor(t,p_client,p_generation,p_epoch);
  if current_setting('role',true) is distinct from 'service_role' or actor.role not in ('main','workspace')
    or not exists(select from lemma_life.drive_tool_receipts r
      where r.user_id=t.user_id and r.request_key=p_request_key and r.oauth_client=p_client
        and r.tool='drive_workspace' and r.operation='offer' and r.outcome='allowed') then
    raise exception 'Workspace offer unavailable' using errcode='42501';
  end if;
  select id into v from lemma_life.drive_task_file_versions
    where task_id=t.id and ref=p_version and cleanup_claim is null;
  if v is null or not lemma_life.drive_file_scope_live(t,actor.id,v,'read') then
    raise exception 'Source unavailable' using errcode='42501';
  end if;
  -- The task lock also serialises concurrent appends from different helpers.
  select coalesce(max(position),0)+1 into pos from lemma_life.drive_source_lines where task_id=t.id;
  insert into lemma_life.drive_source_lines values (t.id,pos,p_line,v,p_page,p_request_key);
  return pos;
end $$;
revoke all on function public.drive_add_source_line(uuid,uuid,text,int,int,uuid,text,int,text) from public, anon, authenticated, service_role;
grant execute on function public.drive_add_source_line(uuid,uuid,text,int,int,uuid,text,int,text) to service_role;

create function public.life_source_lines(p_task text)
returns table("position" int,line text,file_ref text,version_ref text,page int)
language sql stable security definer set search_path = '' as $$
  select l.position,l.line,f.ref,v.ref,l.page from lemma_life.drive_source_lines l
  join lemma_life.drive_tasks t on t.id=l.task_id
  join lemma_life.drive_task_file_versions v on v.task_id=t.id and v.id=l.version_id
  join lemma_life.drive_task_files f on f.task_id=t.id and f.id=v.file_id
  where t.user_id=lemma_life.first_party_owner() and t.ref=p_task and t.retention_until>statement_timestamp()
    and v.deleted is null and v.admitted is not null and v.expires>statement_timestamp()
    and lemma_life.drive_chat_enabled(t.user_id)
  order by l.position
$$;
revoke all on function public.life_source_lines(text) from public, anon, authenticated, service_role;
grant execute on function public.life_source_lines(text) to authenticated;

-- Findings are working notes. Keep one per fetched source, with an FK that
-- cannot match a page from a different run. Only its owner can read the row.
create unique index life_research_source_run_pair on public.life_research_sources(run_id,id);
create table public.life_research_findings (
  run_id uuid not null,
  source_id uuid primary key,
  line text not null check(char_length(line) between 1 and 120 and btrim(line)<>'' and line !~ '[[:cntrl:]]'),
  confidence text not null check(confidence in ('agree','own_page','differs','did_not_open')),
  foreign key(run_id,source_id) references public.life_research_sources(run_id,id) on delete cascade
);
alter table public.life_research_findings enable row level security;
revoke insert, update, delete, truncate on public.life_research_findings from anon, authenticated;
revoke references, trigger on public.life_research_findings from public, anon, authenticated;
grant select on public.life_research_findings to authenticated;
create policy research_findings_owner on public.life_research_findings for select to authenticated
  using (exists(select from public.life_research_runs r
    where r.id=run_id and r.owner_id=(select lemma_life.first_party_owner())));

-- The original gateway still owns all policy, source, lease and receipt
-- checks. Write the note in that same transaction, only after publication.
create function public.life_research_finding(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,
  p_expires_at bigint,p_request_key uuid,p_operation text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  finding jsonb:=p_args->'finding';
begin
  if current_setting('role',true) is distinct from 'service_role' or p_operation is distinct from 'add_source'
    or jsonb_typeof(finding) is distinct from 'object' or finding-array['line','confidence']<>'{}'::jsonb then
    raise exception 'Research source required' using errcode='42501';
  end if;
  result:=public.life_research_mcp(p_owner,p_oauth_client,p_auth_session,p_expires_at,p_request_key,p_operation,p_args-'finding');
  if result->>'ok'='true' and result#>>'{source,status}' in ('read','skipped') then
    insert into public.life_research_findings(run_id,source_id,line,confidence)
      select r.id,s.id,finding->>'line',
        case when s.status='skipped' then 'did_not_open' else finding->>'confidence' end
      from public.life_research_runs r join public.life_research_sources s on r.id=s.run_id
      where r.owner_id=p_owner and s.id=(result#>>'{source,id}')::uuid and s.fetched_at is not null;
  end if;
  return result;
end $$;
revoke all on function public.life_research_finding(uuid,uuid,uuid,bigint,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_research_finding(uuid,uuid,uuid,bigint,uuid,text,jsonb) to service_role;

-- A pointer can decorate one known destination. It cannot supply text, CSS,
-- a URL or an action. Stop, revocation and expiry also end a pending pointer.
create table lemma_life.line_points (
  user_id uuid primary key references auth.users(id) on delete cascade,
  request_key uuid not null,
  button text not null check(button in ('today','tutor','life','web')),
  foreign key (user_id,request_key) references public.life_grant_uses(user_id,request_key) on delete cascade
);
alter table lemma_life.line_points enable row level security;
revoke insert, update, delete, truncate on lemma_life.line_points from anon, authenticated;

create function public.life_line_point(p_owner uuid,p_oauth_client uuid,p_auth_session uuid,p_expires_at bigint,
  p_request_key uuid,p_button text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor public.life_clients;
  permission uuid;
begin
  if current_setting('role',true) is distinct from 'service_role'
    or p_button is null or p_button not in ('today','tutor','life','web') then
    raise exception 'Unknown destination' using errcode='22023';
  end if;
  perform 1 from public.life_policy where user_id=p_owner and enabled for share;
  if not found then return '{"ok":false,"code":"denied"}'; end if;
  actor:=lemma_life.mcp_actor(p_owner,p_oauth_client,p_auth_session,p_expires_at);
  if actor.status is distinct from 'active' then return '{"ok":false,"code":"denied"}'; end if;
  permission:=lemma_life.mcp_grant(actor,'life.propose',p_auth_session);
  perform lemma_life.mcp_receipt(actor,p_request_key,'life.propose',permission,'propose','point',
    case when permission is null then 'denied' else 'served' end);
  if permission is null then return '{"ok":false,"code":"denied"}'; end if;
  insert into lemma_life.line_points values(p_owner,p_request_key,p_button)
    on conflict(user_id) do update set request_key=excluded.request_key,button=excluded.button;
  return '{"ok":true}';
end $$;
revoke all on function public.life_line_point(uuid,uuid,uuid,bigint,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.life_line_point(uuid,uuid,uuid,bigint,uuid,text) to service_role;

create function public.life_line_pointer(p_seen uuid default null)
returns table(id uuid,button text)
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_life.first_party_owner();
begin
  if p_seen is not null then
    delete from lemma_life.line_points where user_id=owner_id and request_key=p_seen;
  end if;
  return query
    select h.request_key,h.button from lemma_life.line_points h
    join public.life_grant_uses u using(user_id,request_key)
    join public.life_grants g on (g.user_id,g.id)=(u.user_id,u.grant_id)
    join public.life_policy p on (p.user_id,p.generation)=(g.user_id,g.generation)
    join public.life_clients c on (c.user_id,c.id)=(g.user_id,g.client_id)
    where h.user_id=owner_id and p.enabled and c.status='active'
      and g.revoked_at is null and g.expires_at>clock_timestamp();
end $$;
revoke all on function public.life_line_pointer(uuid) from public, anon, authenticated, service_role;
grant execute on function public.life_line_pointer(uuid) to authenticated;

-- The reminder tick evaluates the existing owner-local rules against the
-- oldest deliverable send. It sees only IDs and prior delivery times here.
create function public.page_notice_facts(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  return jsonb_build_object(
    'pending',(
      select s.id::text from public.page_sends s
      join lemma_life.page_send_times r on r.user_id=s.user_id and r.send_id=s.id
      join public.app_devices d on (d.user_id,d.id)=(s.user_id,s.device_id)
      join public.device_push_tokens k on (k.user_id,k.device_key)=(d.user_id,d.device_key)
      where s.user_id=p_user and s.created_at>statement_timestamp()-interval '24 hours'
        and r.notified_at is null order by s.created_at,s.id limit 1),
    'history',coalesce((select jsonb_agg(r.notified_at order by r.notified_at desc)
      from lemma_life.page_send_times r where r.user_id=p_user
        and r.notified_at>statement_timestamp()-interval '25 hours'),'[]'::jsonb));
end $$;
revoke all on function public.page_notice_facts(uuid) from public, anon, authenticated, service_role;
grant execute on function public.page_notice_facts(uuid) to service_role;

-- Match the ordinary outbox's at-most-once delivery. A page is never fanned
-- out to a different device or to the owner's general Web Push subscriptions.
create function public.page_notice_claim(p_user uuid,p_send bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare notice jsonb;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  update lemma_life.page_send_times r set notified_at=clock_timestamp()
    from public.page_sends s
    join public.app_devices d on (d.user_id,d.id)=(s.user_id,s.device_id)
    join public.device_push_tokens k on (k.user_id,k.device_key)=(d.user_id,d.device_key)
    join public.settings u on u.user_id=s.user_id
    where s.user_id=p_user and s.id=p_send and r.user_id=s.user_id and r.send_id=s.id
      and r.notified_at is null and s.created_at>clock_timestamp()-interval '24 hours'
      and u.notify->'enabled'='true'::jsonb and coalesce(u.notify->>'mode','as-happens')='as-happens'
      and u.notify#>'{kinds,page}' is distinct from 'false'::jsonb
      and not exists(select from public.notify_holds h where h.user_id=p_user and h."until">clock_timestamp()
        and h.scope in ('all','page','page:'||s.id::text))
    returning jsonb_build_object('id',s.id::text,'title',s.title,'created_at',s.created_at,
      'token',k.token) into notice;
  return notice;
end $$;
revoke all on function public.page_notice_claim(uuid,bigint) from public, anon, authenticated, service_role;
grant execute on function public.page_notice_claim(uuid,bigint) to service_role;
