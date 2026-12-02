create table public.money_category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null,
  merchant text check (char_length(merchant) between 1 and 120),
  method text check (method in ('cash','upi','card','neft','imps','rtgs','nach','cheque','other','netbanking','wallet')),
  priority smallint not null default 0 check (priority between 0 and 100),
  enabled boolean not null default true,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (merchant is not null or method is not null),
  foreign key(user_id,category_id) references public.money_categories(user_id,id) deferrable
);
create index money_category_rules_owner on public.money_category_rules(user_id,priority desc) where enabled;
alter table public.money_category_rules enable row level security;
revoke insert, update, delete, truncate on public.money_category_rules from anon, authenticated;
grant select on public.money_category_rules to authenticated;
create policy money_owner_select on public.money_category_rules for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
insert into public.money_command_resources(resource,operations) values ('money_category_rules',array['create','update']);

create function lemma_money.category_rule_payload(p_owner uuid,p_enabled_only boolean) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(pg_catalog.jsonb_agg(jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'id',r.id,'version',r.version,'category',r.category_id,'merchant',r.merchant,'method',r.method,
    'priority',r.priority,'enabled',r.enabled)) order by r.priority desc,r.created_at,r.id),'[]')
  from (select r.* from public.money_category_rules r
    join public.money_categories c on c.user_id=r.user_id and c.id=r.category_id and not c.archived
    where r.user_id=p_owner and (not p_enabled_only or r.enabled)
    order by r.priority desc,r.created_at,r.id limit 50) r;
$$;
revoke all on function lemma_money.category_rule_payload(uuid,boolean) from public, anon, authenticated, service_role;

create function public.money_category_rules_read() returns jsonb
language sql stable security definer set search_path='' as $$
  select lemma_money.category_rule_payload(lemma_money.owner(),false);
$$;
revoke all on function public.money_category_rules_read() from public, anon, authenticated, service_role;
grant execute on function public.money_category_rules_read() to authenticated;

create function lemma_money.rule_merchant(p_value text) returns text
language sql immutable set search_path='' as $$
  select nullif(lower(pg_catalog.regexp_replace(btrim(p_value),'[[:space:]]+',' ','g')),'');
$$;
revoke all on function lemma_money.rule_merchant(text) from public, anon, authenticated, service_role;

create function lemma_money.command_category_rule(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path='' as $$
declare
  prior public.money_category_rules%rowtype;
  r public.money_category_rules%rowtype;
  merged jsonb;
begin
  if p_source<>'app' then raise exception 'Manage category rules in Lemma' using errcode='42501'; end if;
  perform lemma_money.only_keys(p,array['categoryId','merchant','method','priority','enabled'],'category rule');
  if p='{}'::jsonb or p ? 'enabled' and pg_catalog.jsonb_typeof(p->'enabled') is distinct from 'boolean' then
    raise exception 'Provide a valid category rule setting' using errcode='22023';
  end if;
  if p_op='create' then
    perform lemma_money.require_version(0,p_expected);
    if (select count(*) from public.money_category_rules where user_id=p_owner)>=50 then
      raise exception 'Keep at most 50 category rules' using errcode='22023';
    end if;
    merged:='{"priority":0,"enabled":true}'::jsonb||p;
  else
    select * into prior from public.money_category_rules where user_id=p_owner and id=p_id for update;
    perform lemma_money.require_version(prior.version,p_expected);
    merged:=pg_catalog.jsonb_build_object('categoryId',prior.category_id,'merchant',prior.merchant,'method',prior.method,
      'priority',prior.priority,'enabled',prior.enabled)||p;
  end if;
  r.category_id:=(merged->>'categoryId')::uuid;
  r.merchant:=lemma_money.rule_merchant(lemma_money.text_value(merged,'merchant',120));
  r.method:=lemma_money.text_value(merged,'method',24);
  r.priority:=(merged->>'priority')::smallint;
  r.enabled:=(merged->>'enabled')::boolean;
  if not exists(select 1 from public.money_categories where user_id=p_owner and id=r.category_id
      and kind='expense' and not archived and key not like 'uncategorised.%')
    or (r.merchant is null and r.method is null) then
    raise exception 'Choose an active expense category and a merchant or method' using errcode='22023';
  end if;
  if p_op='create' then
    insert into public.money_category_rules(id,user_id,category_id,merchant,method,priority,enabled)
    values(p_id,p_owner,r.category_id,r.merchant,r.method,r.priority,r.enabled) returning * into r;
  else
    update public.money_category_rules set category_id=r.category_id,merchant=r.merchant,method=r.method,
      priority=r.priority,enabled=r.enabled,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into r;
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_category_rules',r.id,r.version)),
    'before',case when prior.id is not null then to_jsonb(prior) end,'after',to_jsonb(r));
end;
$$;
revoke all on function lemma_money.command_category_rule(uuid,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;

create function lemma_money.apply_first_category_rule() returns trigger
language plpgsql security definer set search_path='' as $$
declare destination uuid;
begin
  if new.decided_by<>'user' or pg_catalog.jsonb_array_length(new.splits)<>1
    or (new.splits#>>'{0,amountBaseMinor}')::numeric <= 0
    or not exists(select 1 from public.money_categories c where c.user_id=new.user_id
      and c.id::text=new.splits#>>'{0,categoryId}' and c.key='uncategorised.expense') then return new; end if;
  select r.category_id into destination from public.money_entries e
    left join public.money_counterparties cp on cp.user_id=e.user_id and cp.id=e.counterparty_id
    join public.money_category_rules r on r.user_id=e.user_id and r.enabled
    join public.money_categories c on c.user_id=r.user_id and c.id=r.category_id and not c.archived
    where e.user_id=new.user_id and e.id=new.entry_id and e.kind in ('purchase','fee')
      and (r.merchant is null or r.merchant=lemma_money.rule_merchant(coalesce(e.merchant_text,cp.name_text)))
      and (r.method is null or r.method=e.method)
    order by r.priority desc,r.created_at,r.id limit 1;
  if destination is not null then
    new.splits:=pg_catalog.jsonb_set(new.splits,'{0,categoryId}',to_jsonb(destination));
    new.decided_by:='rule';
  end if;
  return new;
end;
$$;
revoke all on function lemma_money.apply_first_category_rule() from public, anon, authenticated, service_role;
create trigger money_category_rule_first before insert on public.money_classifications
  for each row execute function lemma_money.apply_first_category_rule();
