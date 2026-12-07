-- Disposable stand-ins for the Supabase Realtime provider's probe and send targets.
create schema if not exists realtime;
create table realtime.messages (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  extension text not null,
  event text,
  payload jsonb,
  private boolean not null default false
);
alter table realtime.messages enable row level security;
grant usage on schema realtime to anon,authenticated;
grant select,insert on realtime.messages to anon,authenticated;

create function realtime.topic() returns text language sql stable set search_path = '' as $$
  select nullif(current_setting('realtime.topic',true),'')
$$;
create function realtime.send(payload jsonb,event text,topic text,private boolean default true)
returns void language sql set search_path = '' as $$
  insert into realtime.messages(payload,event,topic,private,extension)
    values ($1,$2,$3,$4,'broadcast')
$$;
revoke all on function realtime.send(jsonb,text,text,boolean) from public;
