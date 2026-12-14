-- OS-L62: value-free details alongside existing six-family receipts.
-- Keep all existing tables and constraints unchanged.
create function lemma_life.browser_step_detail_valid(p_kind text,p_detail jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  allowed text[];
  field record;
  value text;
begin
  if p_detail is null or pg_catalog.jsonb_typeof(p_detail) <> 'object'
    or pg_catalog.octet_length(p_detail::text) > 2048 then return false; end if;
  allowed := case p_kind
    when 'key' then array['key','repeat']
    when 'tap' then array['screenshot','x','y','count']
    when 'drag' then array['screenshot','from_x','from_y','to_x','to_y']
    when 'scroll_at' then array['screenshot','x','y','dx','dy']
    when 'go' then array['url']
    when 'tab_open' then array['url']
    when 'tab_switch' then array['tab']
    when 'tab_close' then array['tab']
    when 'wait' then array['ms']
    when 'check' then array['checked']
    when 'scroll' then array['direction','viewport_steps']
    when 'navigate' then array[]::text[]
    when 'click' then array[]::text[]
    when 'fill_text' then array[]::text[]
    when 'select' then array[]::text[]
    when 'secure_fill' then array[]::text[]
    when 'back' then array[]::text[]
    when 'forward' then array[]::text[]
    when 'reload' then array[]::text[]
    when 'type_focused' then array[]::text[]
    else null end;
  if allowed is null then return false; end if;
  for field in select * from pg_catalog.jsonb_each(p_detail) loop
    if not field.key = any(allowed) then return false; end if;
    value := field.value #>> '{}';
    if field.key = 'checked' then
      if pg_catalog.jsonb_typeof(field.value) <> 'boolean' then return false; end if;
    elsif field.key in ('key','screenshot','tab','url','direction') then
      if pg_catalog.jsonb_typeof(field.value) <> 'string' then return false; end if;
      if field.key = 'key' and value not in ('Enter','Escape','Tab','Shift+Tab','Backspace','Delete',
        'ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Space') then return false; end if;
      if field.key = 'screenshot' and value !~ '^s[1-9][0-9]{0,9}$' then return false; end if;
      if field.key = 'tab' and value !~ '^t[1-5]$' then return false; end if;
      -- Store only the origin: query strings, paths and userinfo can contain typed secrets.
      if field.key = 'url' and value !~ '^https?://([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?$' then return false; end if;
      if field.key = 'direction' and value not in ('up','down') then return false; end if;
    else
      if pg_catalog.jsonb_typeof(field.value) <> 'number' or value !~ '^-?[0-9]{1,5}$' then return false; end if;
      if field.key in ('x','y','from_x','from_y','to_x','to_y') and value::integer not between 0 and 4096 then return false; end if;
      if field.key in ('dx','dy') and value::integer not between -4096 and 4096 then return false; end if;
      if field.key = 'repeat' and value::integer not between 1 and 10 then return false; end if;
      if field.key = 'count' and value::integer not between 1 and 2 then return false; end if;
      if field.key = 'ms' and value::integer not between 100 and 5000 then return false; end if;
      if field.key = 'viewport_steps' and value::integer not between 1 and 5 then return false; end if;
    end if;
  end loop;
  return true;
end
$$;
revoke all on function lemma_life.browser_step_detail_valid(text,jsonb) from public,anon,authenticated,service_role;

create table lemma_life.browser_step_details (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_key uuid not null,
  position smallint not null check (position between 1 and 5),
  kind text not null check (kind in ('navigate','click','fill_text','select','scroll','secure_fill',
    'check','go','back','forward','reload','tab_open','tab_switch','tab_close','key','type_focused','wait','tap','drag','scroll_at')),
  detail jsonb not null check (lemma_life.browser_step_detail_valid(kind,detail)),
  screenshot_path text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (user_id,request_key,position),
  check (screenshot_path is null or screenshot_path ~
    ('^browser-screens/' || user_id::text || '/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'))
);
alter table lemma_life.browser_step_details enable row level security;
create policy browser_step_details_owner on lemma_life.browser_step_details for select to authenticated
  using (user_id = (select auth.uid()));
grant select on table lemma_life.browser_step_details to authenticated;
revoke insert,update,delete,truncate on table lemma_life.browser_step_details from anon,authenticated;

create function lemma_life.browser_record_step_details(p_owner uuid,p_request_key uuid,p_position integer,
  p_kind text,p_detail jsonb,p_screenshot_path text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_position is null or p_position not between 1 and 5
    or not lemma_life.browser_step_detail_valid(p_kind,p_detail) then
    raise exception 'Invalid browser step detail' using errcode = '22023';
  end if;
  if not exists (select 1 from lemma_life.browser_calls b
    where (b.user_id,b.request_key) = (p_owner,p_request_key) and b.operation = 'act' and b.released_at is not null) then
    return false;
  end if;
  if p_screenshot_path is not null and not exists (
    select 1 from lemma_life.browser_calls b
    join lemma_life.browser_calls shot on (shot.user_id,shot.session_id) = (b.user_id,b.session_id)
    join public.life_device_results r on (r.user_id,r.command_id) = (shot.user_id,shot.command_id)
    where (b.user_id,b.request_key) = (p_owner,p_request_key)
      and shot.operation = 'screenshot' and shot.released_at is not null and r.outcome = 'done'
      and r.payload->>'kind' = 'screenshot' and r.payload#>>'{screenshot,id}' = p_detail->>'screenshot'
      and p_screenshot_path = 'browser-screens/' || p_owner::text || '/' || b.session_id::text || '/' || shot.command_id::text || '.jpg'
  ) then return false; end if;
  insert into lemma_life.browser_step_details(user_id,request_key,position,kind,detail,screenshot_path)
    values (p_owner,p_request_key,p_position,p_kind,p_detail,p_screenshot_path) on conflict do nothing;
  return exists (select 1 from lemma_life.browser_step_details d
    where (d.user_id,d.request_key,d.position) = (p_owner,p_request_key,p_position)
      and d.kind = p_kind and d.detail = p_detail and d.screenshot_path is not distinct from p_screenshot_path);
end
$$;
revoke all on function lemma_life.browser_record_step_details(uuid,uuid,integer,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function lemma_life.browser_record_step_details(uuid,uuid,integer,text,jsonb,text) to service_role;

-- Public-schema RPC facade, with identical service-only authority.
create function public.life_browser_record_step_details(p_owner uuid,p_request_key uuid,p_position integer,
  p_kind text,p_detail jsonb,p_screenshot_path text default null)
returns boolean language sql security definer set search_path = '' as $$
  select lemma_life.browser_record_step_details(p_owner,p_request_key,p_position,p_kind,p_detail,p_screenshot_path)
$$;
revoke all on function public.life_browser_record_step_details(uuid,uuid,integer,text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.life_browser_record_step_details(uuid,uuid,integer,text,jsonb,text) to service_role;
