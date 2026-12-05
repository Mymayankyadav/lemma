-- First-party Life data. Mail stores an index, with no body or credentials.
create table public.life_sources (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('notification','gmail','youtube','arxiv','github','browser','manual')),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  enabled boolean not null default false,
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id, id)
);

create table public.life_sites (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  -- Match ExactOrigin in contracts/v1/common.schema.json. Site rules compare the stored string exactly.
  origin text not null check (origin ~
    '^https://(?=[a-z0-9.-]{1,253}(?::|$))(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
    and origin !~ ':443$'),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  created_at timestamptz not null default statement_timestamp(),
  primary key (user_id, id),
  unique (user_id, origin),
  unique (user_id, id, origin)
);

create table public.life_activity_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  dedupe_key text not null check (char_length(btrim(dedupe_key)) between 1 and 240),
  source_id uuid,
  site_id uuid,
  kind text not null check (kind in ('notification','mail','order','delivery','seminar','deadline','web','note')),
  title text not null check (char_length(btrim(title)) between 1 and 240),
  summary text not null default '' check (char_length(summary) <= 500),
  occurred_at timestamptz not null default statement_timestamp() check (isfinite(occurred_at)),
  -- Mail can advance the aggregate time while leaving the displayed details unchanged.
  details_observed_at timestamptz check (isfinite(details_observed_at)),
  expires_at timestamptz not null,
  dismissed boolean not null default false,
  primary key (user_id, id),
  unique (user_id, dedupe_key),
  foreign key (user_id, source_id) references public.life_sources(user_id, id) on delete set null (source_id),
  foreign key (user_id, site_id) references public.life_sites(user_id, id) on delete set null (site_id),
  check (isfinite(expires_at) and expires_at > occurred_at and expires_at - occurred_at <= interval '366 days')
);
create index life_activity_items_expiry on public.life_activity_items(expires_at);
create index life_activity_items_feed on public.life_activity_items(user_id, occurred_at desc, id);
create index life_activity_items_source on public.life_activity_items(user_id, source_id);
create index life_activity_items_site on public.life_activity_items(user_id, site_id);

create table public.life_mail_messages (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  message_key text not null check (char_length(btrim(message_key)) between 1 and 240),
  -- Mail keeps its dedupe key and expiry even when the activity is removed.
  dedupe_key text not null check (char_length(btrim(dedupe_key)) between 1 and 240),
  source_id uuid,
  subject text not null check (char_length(btrim(subject)) between 1 and 240),
  snippet text not null default '' check (char_length(snippet) <= 200),
  received_at timestamptz not null default statement_timestamp() check (isfinite(received_at)),
  expires_at timestamptz not null,
  primary key (user_id, id),
  unique (user_id, message_key),
  foreign key (user_id, source_id) references public.life_sources(user_id, id) on delete set null (source_id),
  check (isfinite(expires_at) and expires_at > received_at and expires_at - received_at <= interval '366 days')
);
create index life_mail_messages_expiry on public.life_mail_messages(expires_at);
create index life_mail_messages_feed on public.life_mail_messages(user_id, received_at desc, id);
create index life_mail_messages_source on public.life_mail_messages(user_id, source_id);
create index life_mail_messages_activity on public.life_mail_messages(user_id, dedupe_key);

alter table public.life_sources enable row level security;
alter table public.life_sites enable row level security;
alter table public.life_activity_items enable row level security;
alter table public.life_mail_messages enable row level security;

revoke all on table public.life_sources, public.life_sites, public.life_activity_items, public.life_mail_messages
  from public, anon, authenticated, service_role;
grant select on table public.life_sources, public.life_sites, public.life_activity_items, public.life_mail_messages
  to authenticated;

create policy life_sources_owner_read on public.life_sources for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_sites_owner_read on public.life_sites for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()));
create policy life_activity_owner_read on public.life_activity_items for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()) and expires_at > statement_timestamp());
create policy life_mail_owner_read on public.life_mail_messages for select to authenticated
  using (user_id = (select lemma_life.first_party_owner()) and expires_at > statement_timestamp());

create function lemma_life.data_command(p jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := lemma_life.first_party_owner();
  operation_id uuid;
  resource text := p->>'resource';
  action text := p->>'operation';
  target_id uuid := (p->>'id')::uuid;
  patch jsonb := coalesce(p->'patch','{}'::jsonb);
  fields text[];
  receipt jsonb;
  activity_key text;
  item_time timestamptz;
  expiry timestamptz;
begin
  if owner_id is null then
    raise exception 'First-party Life owner required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(p) is distinct from 'object'
     or (p - array['operationId','resource','operation','id','patch']) <> '{}'::jsonb
     or pg_catalog.jsonb_typeof(patch) is distinct from 'object'
     or action is null or action not in ('save','delete','dismiss')
     or resource is null or resource not in ('life_sources','life_sites','life_activity_items','life_mail_messages') then
    raise exception 'Invalid Life command' using errcode = '22023';
  end if;
  operation_id := (p->>'operationId')::uuid;
  receipt := public.lemma_trusted_receipt_begin(owner_id,operation_id,resource,p);
  if receipt is not null then return receipt; end if;

  perform pg_catalog.set_config('lemma.source','app',true);
  perform pg_catalog.set_config('lemma.tool','life_command',true);
  perform pg_catalog.set_config('lemma.summary','Life data change',true);

  if action = 'delete' then
    if target_id is null or patch <> '{}'::jsonb then
      raise exception 'Delete requires only an item id' using errcode = '22023';
    end if;
    -- Resource is validated against the fixed allowlist above.
    execute pg_catalog.format('delete from public.%I where user_id = $1 and id = $2 returning id', resource)
      into target_id using owner_id,target_id;
  elsif action = 'dismiss' then
    if resource <> 'life_activity_items' or target_id is null or patch <> '{}'::jsonb then
      raise exception 'Dismiss requires an activity id' using errcode = '22023';
    end if;
    update public.life_activity_items set dismissed = true
      where user_id = owner_id and id = target_id and expires_at > pg_catalog.statement_timestamp()
      returning id into target_id;
  else
    fields := case resource
      when 'life_sources' then array['kind','label','enabled']
      when 'life_sites' then array['origin','label']
      when 'life_activity_items' then array['dedupe_key','source_id','site_id','kind','title','summary','occurred_at','expires_at']
      when 'life_mail_messages' then array['message_key','dedupe_key','source_id','subject','snippet','received_at','expires_at']
    end;
    if (patch - fields) <> '{}'::jsonb then
      raise exception 'Unknown Life data field' using errcode = '22023';
    end if;
    if resource = 'life_sources' then
      insert into public.life_sources(user_id,id,kind,label,enabled)
        values (owner_id,coalesce(target_id,gen_random_uuid()),patch->>'kind',patch->>'label',
          coalesce((patch->>'enabled')::boolean,false))
        on conflict (user_id,id) do update set kind = excluded.kind, label = excluded.label, enabled = excluded.enabled
        returning id into target_id;
    elsif resource = 'life_sites' then
      if target_id is null then
        insert into public.life_sites(user_id,origin,label)
          values (owner_id,patch->>'origin',patch->>'label')
          on conflict (user_id,origin) do update set label = excluded.label
          returning id into target_id;
      else
        insert into public.life_sites as site (user_id,id,origin,label)
          values (owner_id,target_id,patch->>'origin',patch->>'label')
          on conflict (user_id,id) do update set label = excluded.label
          where site.origin = excluded.origin
          returning id into target_id;
        if not found then
          raise exception 'Site id is already registered to a different origin' using errcode = '23505';
        end if;
      end if;
    else
      if target_id is not null then
        raise exception 'Save activity and mail by dedupe key' using errcode = '22023';
      end if;
      activity_key := patch->>'dedupe_key';
      if resource = 'life_mail_messages' then
        -- Serialize observations of the same message before creating its canonical item.
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
          owner_id::text || ':mail:' || coalesce(patch->>'message_key',''),0));
        if exists (select 1 from public.life_mail_messages where user_id = owner_id
            and message_key = patch->>'message_key' and dedupe_key is distinct from activity_key) then
          raise exception 'Message already has a dedupe key' using errcode = '22023';
        end if;
      end if;
      item_time := coalesce((case resource when 'life_activity_items' then patch->>'occurred_at'
        else patch->>'received_at' end)::timestamptz,pg_catalog.statement_timestamp());
      expiry := coalesce((patch->>'expires_at')::timestamptz,item_time + interval '90 days');
      if expiry <= pg_catalog.statement_timestamp() then
        raise exception 'Life data has already expired' using errcode = '22023';
      end if;
      if resource = 'life_activity_items' then
        insert into public.life_activity_items as item
          (user_id,dedupe_key,source_id,site_id,kind,title,summary,occurred_at,details_observed_at,expires_at)
        values (owner_id,activity_key,(patch->>'source_id')::uuid,(patch->>'site_id')::uuid,
          patch->>'kind',patch->>'title',coalesce(patch->>'summary',''),item_time,item_time,expiry)
        on conflict (user_id,dedupe_key) do update set
          (source_id,site_id,kind,title,summary,details_observed_at) = (
            select case when replace_details then excluded.source_id else item.source_id end,
              case when replace_details then excluded.site_id else item.site_id end,
              case when replace_details then excluded.kind else item.kind end,
              case when replace_details then excluded.title else item.title end,
              case when replace_details then excluded.summary else item.summary end,
              case when replace_details then excluded.details_observed_at
                else coalesce(item.details_observed_at,item.occurred_at) end
            from (select item.kind = 'mail' or excluded.occurred_at >=
              coalesce(item.details_observed_at,item.occurred_at) as replace_details) observation
          ),
          occurred_at = greatest(item.occurred_at,excluded.occurred_at),
          expires_at = greatest(item.expires_at,excluded.expires_at),
          dismissed = item.dismissed and item.expires_at > pg_catalog.statement_timestamp()
        returning id into target_id;
      else
        insert into public.life_activity_items(user_id,dedupe_key,source_id,kind,title,occurred_at,expires_at)
        values (owner_id,activity_key,(patch->>'source_id')::uuid,'mail',patch->>'subject',item_time,expiry)
        on conflict (user_id,dedupe_key) do update set
          expires_at = greatest(life_activity_items.expires_at,excluded.expires_at),
          details_observed_at = coalesce(life_activity_items.details_observed_at,life_activity_items.occurred_at),
          occurred_at = greatest(life_activity_items.occurred_at,excluded.occurred_at)
        where excluded.expires_at > life_activity_items.expires_at
           or excluded.occurred_at > life_activity_items.occurred_at;
        insert into public.life_mail_messages
          (user_id,message_key,dedupe_key,source_id,subject,snippet,received_at,expires_at)
        values (owner_id,patch->>'message_key',activity_key,(patch->>'source_id')::uuid,
          patch->>'subject',coalesce(patch->>'snippet',''),item_time,expiry)
        on conflict (user_id,message_key) do update set
          (dedupe_key,source_id,subject,snippet,received_at,expires_at) =
          (excluded.dedupe_key,excluded.source_id,excluded.subject,excluded.snippet,excluded.received_at,excluded.expires_at)
        where excluded.received_at >= life_mail_messages.received_at
        returning id into target_id;
        if target_id is null then
          select id into strict target_id from public.life_mail_messages
            where user_id = owner_id and message_key = patch->>'message_key';
        end if;
      end if;
    end if;
  end if;

  return public.lemma_trusted_receipt_finish(owner_id,operation_id,resource,p,
    pg_catalog.jsonb_build_object('operationId',operation_id,'id',target_id,
      'status',case when target_id is null then 'missing' else 'applied' end));
end
$$;
revoke all on function lemma_life.data_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function lemma_life.data_command(jsonb) to authenticated;

create function public.life_command(p jsonb)
returns jsonb language sql set search_path = '' as $$
  select lemma_life.data_command(p)
$$;
revoke all on function public.life_command(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.life_command(jsonb) to authenticated;

create function lemma_life.purge_expired_data()
returns void language sql set search_path = '' as $$
  delete from public.life_mail_messages where expires_at <= statement_timestamp();
  delete from public.life_activity_items where expires_at <= statement_timestamp();
$$;
revoke all on function lemma_life.purge_expired_data() from public, anon, authenticated, service_role;
