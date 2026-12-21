-- Each personal use also writes a normal stock observation. The journal only
-- annotates those observations, leaving purchases and ledger postings immutable.
create table public.supply_usage_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid not null,
  operation_id uuid not null,
  item_version integer not null check(item_version>0),
  kind text not null check(kind in ('link','change','personal','household','waste','lost','correct','undo','snooze')),
  on_day date not null check(isfinite(on_day)),
  observation_id uuid,
  serving_id uuid,
  rule_id text,
  rule_definition jsonb check(rule_definition is null or jsonb_typeof(rule_definition)='object'),
  pack_quantity numeric(24,10),
  servings_per_pack integer,
  request_hash text not null,
  primary key(user_id,operation_id),
  unique(user_id,item_id,item_version),
  unique(user_id,observation_id),
  foreign key(user_id,item_id) references public.supply_items(user_id,id) deferrable initially deferred,
  foreign key(user_id,observation_id) references public.supply_observations(user_id,id) deferrable initially deferred
);
alter table public.supply_usage_events enable row level security;
revoke all on public.supply_usage_events from public,anon,authenticated,service_role;
revoke insert,update,delete,truncate on public.supply_usage_events from anon,authenticated;
grant select on public.supply_usage_events to authenticated;
create policy supply_usage_owner on public.supply_usage_events for select to authenticated
  using (user_id=(select lemma_life.first_party_owner()));
create trigger lemma_account_delete_write_guard before insert or update or delete on public.supply_usage_events
  for each row execute function public.lemma_block_account_deletion_writes();
insert into lemma_export_private.additional_tables(table_name) values ('supply_usage_events');

create function public.money_stock_activity(p_item uuid,p_goals boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid:=lemma_life.first_party_owner();
  today date;
  current_version integer;
  link public.supply_usage_events;
  rule jsonb;
begin
  if actor is null or actor is distinct from lemma_money.owner() then return null; end if;
  today:=lemma_money.owner_day(actor);
  select version into current_version from public.supply_items where user_id=actor and id=p_item and not archived;
  if not found then return null; end if;
  if p_goals is true then
    select * into link from public.supply_usage_events where user_id=actor and item_id=p_item and kind='link'
      order by item_version desc limit 1;
    select rule_definition into rule from public.supply_usage_events
      where user_id=actor and item_id=p_item and rule_id=link.rule_id and kind in ('link','change')
        and (rule_definition->>'effectiveOn')::date<=today order by item_version desc limit 1;
  end if;
  return jsonb_build_object('version',current_version,
    'affected',case when p_goals is true then coalesce((select jsonb_agg(distinct on_day) from public.supply_usage_events
      where user_id=actor and item_id=p_item and kind='correct'),'[]') else '[]'::jsonb end,
    'snooze',(select max(on_day) from public.supply_usage_events where user_id=actor and item_id=p_item and kind='snooze'),
    'goal',case when rule is not null then jsonb_build_object('rule',rule,'alias','servings',
      'size',jsonb_build_object('packQuantity',link.pack_quantity,'servingsPerPack',link.servings_per_pack)) end,
    'rows',coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id',o.id,'revision',coalesce(change.item_version,e.item_version,1),
      'kind',case when e.kind='personal' and p_goals is true then 'personal'
        when e.kind='lost' then 'lost' when o.kind='use' then 'household' else o.kind end,
      'on',case when p_goals is true and change.kind='correct' then change.on_day else o.observed_on end,
      'stockOn',o.observed_on,'goalId',case when p_goals is true and e.kind='personal' then e.rule_id end,
      'entryId',r.entry_id,'voided',change.kind='undo')) ||
      jsonb_build_object('quantity',case when o.level_state is null then o.quantity end)
      order by o.observed_on,o.observed_at,o.id)
      from public.supply_observations o
      left join public.money_receipts r on r.user_id=o.user_id and r.id=o.receipt_id and r.status='committed'
      left join public.supply_usage_events e on e.user_id=o.user_id and e.observation_id=o.id
      left join lateral (select c.* from public.supply_usage_events c
        where c.user_id=o.user_id and c.item_id=p_item and c.serving_id=o.id
        order by c.item_version desc limit 1) change on true
      where o.user_id=actor and o.item_id=p_item and o.observed_on<=today and e.kind is distinct from 'undo'),'[]'));
end $$;
revoke all on function public.money_stock_activity(uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.money_stock_activity(uuid,boolean) to authenticated;

create function public.money_stock_record(p_item uuid,p_expected integer,p_operation uuid,p_request jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=lemma_life.first_party_owner();
  today date;
  item public.supply_items;
  event public.supply_usage_events;
  link public.supply_usage_events;
  personal public.supply_observations;
  baseline public.supply_observations;
  op text:=p_request->>'kind';
  receipt text:=encode(sha256(convert_to(p_request::text,'UTF8')),'hex');
  on_day date;
  rule jsonb;
  rule_key text;
  pack numeric(24,10);
  portions integer;
  units numeric(28,10);
  obs uuid;
  serving uuid;
  last_count boolean;
  estimated numeric;
begin
  if actor is null or actor is distinct from lemma_money.owner() or p_operation is null or
    p_expected is null or jsonb_typeof(p_request) is distinct from 'object' or octet_length(p_request::text)>4096
    then return false; end if;
  perform lemma_life.drive_owner_writable(actor);
  select * into item from public.supply_items where user_id=actor and id=p_item and not archived for update;
  if not found then return false; end if;
  select * into event from public.supply_usage_events where user_id=actor and operation_id=p_operation;
  if found then return event.item_id=p_item and event.request_hash=receipt and event.item_version=p_expected+1; end if;
  if item.version<>p_expected then return false; end if;
  today:=lemma_money.owner_day(actor);
  on_day:=today;
  if op in ('link','change','personal','correct','undo') then
    select * into link from public.supply_usage_events where user_id=actor and item_id=p_item and kind='link'
      order by item_version desc limit 1;
    select rule_definition into rule from public.supply_usage_events
      where user_id=actor and item_id=p_item and rule_id=link.rule_id and kind in ('link','change')
        and (rule_definition->>'effectiveOn')::date<=today order by item_version desc limit 1;
  end if;
  if op='link' then
    perform lemma_money.only_keys(p_request,array['kind','rule','packQuantity','servingsPerPack'],'usage');
    if rule is not null or (p_request->>'packQuantity') !~ '^[0-9]{1,6}(\.[0-9]{1,10})?$'
      or (p_request->>'servingsPerPack') !~ '^[1-9][0-9]{0,5}$' then return false; end if;
    rule:=p_request->'rule';
    pack:=(p_request->>'packQuantity')::numeric;
    portions:=(p_request->>'servingsPerPack')::integer;
    rule_key:=rule->>'id';
    if pack is null or portions is null or pack<=0 or mod(pack*10000000000,portions)<>0
      or rule->>'version' is distinct from '1' or rule->>'paused' is distinct from 'false'
      or rule->>'zone' is distinct from (lemma_money.settings(actor)->>'timeZone')
      or rule->>'effectiveOn' is distinct from date_trunc('week',today::timestamp)::date::text
      or rule->'cycle' is distinct from '{"kind":"week","startsOn":1}'::jsonb
      or jsonb_array_length(rule->'bindings')<>1
      or rule#>>'{bindings,0,measure}' is distinct from 'manual.checkins'
      or rule#>>'{bindings,0,mode}' is distinct from 'total'
      or rule#>>'{bindings,0,alias}' is distinct from 'servings'
      or rule#>>'{condition,op}' is distinct from 'count'
      or rule#>>'{condition,unit}' is distinct from 'count'
      or rule#>>'{condition,alias}' is distinct from 'servings'
      or coalesce(rule#>>'{condition,compare}','') not in ('gte','lte')
      or coalesce(rule#>>'{condition,target}','') !~ '^[1-9][0-9]{0,5}$'
      then return false; end if;
    if coalesce(rule_key,'') !~ '^[A-Za-z0-9_-]{1,64}$'
      or coalesce(rule#>>'{bindings,0,digest}','') !~ '^[a-f0-9]{64}$'
      or rule->>'coverage' is distinct from 'complete' or rule->>'rolloverHour' is distinct from '0'
      or rule->>'streak' is distinct from 'off' or rule->'eligibleDays' is distinct from '[0,1,2,3,4,5,6]'::jsonb
      or jsonb_typeof(rule#>'{condition,target}') is distinct from 'number'
      then return false; end if;
  elsif op='change' then
    perform lemma_money.only_keys(p_request,array['kind','rule'],'goal');
    if rule is null or (p_request->'rule')-array['condition','version','effectiveOn'] is distinct from
      rule-array['condition','version','effectiveOn']
      or p_request#>>'{rule,effectiveOn}' is distinct from (date_trunc('week',today::timestamp)::date+7)::text
      or (p_request#>'{rule,condition}')-array['compare','target'] is distinct from
         (rule->'condition')-array['compare','target']
      or coalesce(p_request#>>'{rule,condition,compare}','') not in ('gte','lte')
      or coalesce(p_request#>>'{rule,condition,target}','') !~ '^[1-9][0-9]{0,5}$'
      then return false; end if;
    if p_request#>>'{rule,version}' is distinct from ((rule->>'version')::integer+1)::text
      or jsonb_typeof(p_request#>'{rule,condition,target}') is distinct from 'number'
      or exists(select from public.supply_usage_events c where c.user_id=actor and c.item_id=p_item and c.kind='change'
        and (c.rule_definition->>'effectiveOn')::date>today) then return false; end if;
    rule_key:=link.rule_id;
  elsif op in ('personal','household','waste','lost') then
    if op='personal' then
      perform lemma_money.only_keys(p_request,array['kind','goalId'],'serving');
      if rule is null or rule->>'paused' is distinct from 'false' or rule#>>'{bindings,0,measure}' is distinct from 'manual.checkins'
        or p_request->>'goalId' is distinct from link.rule_id then return false; end if;
      rule_key:=link.rule_id;
      units:=link.pack_quantity/link.servings_per_pack;
    else
      perform lemma_money.only_keys(p_request,array['kind','quantity'],'usage');
      units:=lemma_money.decimal(p_request,'quantity');
    end if;
    if units is null or units<=0 or not exists(
      select 1 from jsonb_array_elements(lemma_money.supplies(actor)) s
      where s->>'id'=p_item::text and s->>'grade' not in ('missing','stale')
        and nullif(s->>'estimatedQuantity','')::numeric>=units)
      then return false; end if;
    insert into public.supply_observations(user_id,item_id,kind,quantity,observed_on)
      values(actor,p_item,case when op='waste' then 'waste' else 'use' end,units,today) returning id into obs;
  elsif op in ('correct','undo') then
    perform lemma_money.only_keys(p_request,case when op='correct' then array['kind','servingId','on']
      else array['kind','servingId'] end,'serving');
    if rule is null then return false; end if;
    select o.* into personal from public.supply_observations o
      join public.supply_usage_events e on e.user_id=o.user_id and e.observation_id=o.id and e.kind='personal'
      where o.user_id=actor and o.item_id=p_item and e.rule_id=link.rule_id
        and not exists(select 1 from public.supply_usage_events u
          where u.user_id=actor and u.item_id=p_item and u.kind='undo' and u.serving_id=o.id)
      order by e.item_version desc limit 1;
    if not found or personal.id::text is distinct from (p_request->>'servingId') then return false; end if;
    serving:=personal.id;
    if op='correct' then
      on_day:=lemma_money.civil_date(p_request,'on',null);
      if on_day is null or on_day>today then return false; end if;
    else
      -- A more recent physical count wins. Otherwise restore the exact balance
      -- before the serving as a new count without creating a purchase.
      select * into baseline from public.supply_observations b where user_id=actor and item_id=p_item
        and kind in ('count','level') and observed_on<=today
        and not exists(select from public.supply_usage_events u where u.user_id=actor and u.item_id=p_item
          and u.kind='undo' and u.observation_id=b.id)
        order by observed_on desc,observed_at desc,id desc limit 1;
      last_count:=found;
      if not last_count or (baseline.observed_on,baseline.observed_at,baseline.id)<
         (personal.observed_on,personal.observed_at,personal.id) then
        if baseline.level_state is not null then return false; end if;
        select coalesce(baseline.quantity,0)+coalesce(sum(case o.kind when 'purchase' then o.quantity else -o.quantity end),0)
          into units from public.supply_observations o where o.user_id=actor and o.item_id=p_item and o.observed_on<=today
            and o.kind in ('purchase','use','waste') and o.id<>serving
            and not exists(select from public.supply_usage_events u where u.user_id=actor and u.item_id=p_item
              and u.kind='undo' and u.serving_id=o.id) and
            (not last_count or (o.observed_on,o.observed_at,o.id)>(baseline.observed_on,baseline.observed_at,baseline.id));
        if units<0 then return false; end if;
        select nullif(s->>'estimatedQuantity','')::numeric into estimated
          from jsonb_array_elements(lemma_money.supplies(actor)) s where s->>'id'=p_item::text;
        if estimated is not null and item.daily_rate>0 then units:=least(units,estimated+personal.quantity); end if;
        insert into public.supply_observations(user_id,item_id,kind,quantity,observed_on)
          values(actor,p_item,'count',units,today) returning id into obs;
      end if;
    end if;
  elsif op='snooze' then
    perform lemma_money.only_keys(p_request,array['kind'],'snooze');
    on_day:=today+1;
  else return false;
  end if;
  insert into public.supply_usage_events(user_id,item_id,operation_id,item_version,kind,on_day,
    observation_id,serving_id,rule_id,rule_definition,pack_quantity,servings_per_pack,request_hash)
    values(actor,p_item,p_operation,item.version+1,op,on_day,obs,serving,rule_key,
      case when op in ('link','change') then p_request->'rule' end,pack,portions,receipt);
  update public.supply_items set version=version+1,updated_at=now() where user_id=actor and id=p_item;
  return true;
end $$;
revoke all on function public.money_stock_record(uuid,integer,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_stock_record(uuid,integer,uuid,jsonb) to authenticated;
