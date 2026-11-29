create table public.money_rate_tables (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ppf','epf')),
  effective_on date not null,
  annual_rate numeric(12,10) not null check (annual_rate between 0 and 1),
  provider text not null check (provider in ('rbi','india_post','epfo')),
  source_url text not null,
  created_at timestamptz not null default now(),
  unique(kind,effective_on,provider)
);
alter table public.money_rate_tables enable row level security;
revoke all on public.money_rate_tables from public, anon, authenticated;

create table public.money_interest_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  annual_rate numeric(12,10) not null check (annual_rate between 0 and 1),
  compounding text not null check (compounding in ('simple','monthly','quarterly','annual')),
  day_count text not null check (day_count in ('actual_365','actual_366','actual_actual')),
  started_on date not null,
  maturity_on date not null check (maturity_on>started_on),
  principal_minor bigint not null check (principal_minor between 1 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,account_id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) deferrable
);
alter table public.money_interest_rules enable row level security;
revoke insert, update, delete, truncate on public.money_interest_rules from anon, authenticated;
grant select on public.money_interest_rules to authenticated;
create policy money_owner_select on public.money_interest_rules for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
insert into public.money_command_resources(resource,operations) values ('money_interest_rules',array['create','update']);

create function public.money_public_rates_store(p_provider text,p_source_url text,p_rates jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare item jsonb; count_rows integer:=0; rate_value numeric; rate_on date; rate_kind text;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service required' using errcode='42501';
  end if;
  if p_source_url is null or char_length(p_source_url)>500 or not coalesce(case p_provider
    when 'rbi' then p_source_url ~ '^https://([A-Za-z0-9-]+\.)?rbi\.org\.in/[A-Za-z0-9._%/-]*$'
    when 'india_post' then p_source_url ~ '^https://([A-Za-z0-9-]+\.)?indiapost\.gov\.in/[A-Za-z0-9._%/-]*$'
    when 'epfo' then p_source_url ~ '^https://([A-Za-z0-9-]+\.)?epfindia\.gov\.in/[A-Za-z0-9._%/-]*$'
    end,false) or pg_catalog.jsonb_typeof(p_rates) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_rates) not between 1 and 200 then
    raise exception 'Use a bounded list from the official rate publisher' using errcode='22023';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p_rates) loop
    perform lemma_money.only_keys(item,array['kind','on','rate'],'official savings rate');
    rate_kind:=item->>'kind';
    rate_on:=lemma_money.civil_date(item,'on');
    rate_value:=lemma_money.decimal(item,'rate');
    if rate_on is null or rate_value>1 or not coalesce(
      (p_provider='epfo' and rate_kind='epf') or (p_provider in ('rbi','india_post') and rate_kind='ppf'),false) then
      raise exception 'Invalid scheme rate, effective date or publisher' using errcode='22023';
    end if;
    insert into public.money_rate_tables(kind,effective_on,annual_rate,provider,source_url)
    values(rate_kind,rate_on,rate_value,p_provider,p_source_url)
    on conflict(kind,effective_on,provider) do nothing;
    if found then count_rows:=count_rows+1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('rates',count_rows);
end;
$$;
revoke all on function public.money_public_rates_store(text,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_public_rates_store(text,text,jsonb) to service_role;

create function public.money_accrual_inputs() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  day date:=lemma_money.owner_day(owner_id);
  origin date:=pg_catalog.make_date(extract(year from day)::integer-1,4,1);
begin
  return pg_catalog.jsonb_build_object('asOfOn',day,'fromOn',origin,
    'rates',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('kind',r.kind,'on',r.effective_on,
      'rate',r.annual_rate::text,'source',r.source_url,'provider',r.provider) order by r.kind,r.effective_on)
      from (select * from public.money_rate_tables where effective_on<=day
        order by effective_on desc,kind limit 80) r),'[]'),
    'accounts',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',a.id,'kind',a.kind,'label',a.label_text,
      'balanceMinor',coalesce(h.reported_balance,(b.data->>'balanceMinor')::numeric),
      'asOf',coalesce(h.as_of,(b.data->>'asOf')::timestamptz),'grade',case when h.reported_balance is not null then h.grade else b.data->>'grade' end,
      'openingMinor',lemma_money.ledger_balance(owner_id,a.id,origin-1),'openedOn',a.opened_on,
      'terms',case when rule.id is not null then pg_catalog.jsonb_build_object(
        'id',rule.id,'version',rule.version,'annualRate',rule.annual_rate::text,'compounding',rule.compounding,'dayCount',rule.day_count,
        'startedOn',rule.started_on,'maturityOn',rule.maturity_on,'principalMinor',rule.principal_minor) end,
      'movements',coalesce(m.data,'[]'),'movementsComplete',not coalesce(m.truncated,false),
      'posted',coalesce(interests.data,'[]'),'epfPassbook',epf.data) order by a.kind,a.id)
      from (select * from public.money_accounts where user_id=owner_id and status='active' and kind in ('ppf','epf','fd','rd','savings','current')
        order by kind,id limit 30) a
      cross join lateral (select lemma_money.account_balance(owner_id,a,day) data) b
      left join public.money_interest_rules rule on rule.user_id=a.user_id and rule.account_id=a.id
      left join lateral (select sum(x.value_minor) reported_balance,min(x.as_of) as_of,
        case when bool_and(x.grade in ('confirmed','derived')) then 'derived' else 'reported' end grade
        from public.invest_holdings x where x.user_id=a.user_id and x.account_id=a.id and x.kind=a.kind
      ) h on true
      left join lateral (
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',x.value_on,'amountMinor',x.amount_minor)
          order by x.value_on,x.entry_no) data,count(*)>=500 as truncated
        from (select e.value_on,e.entry_no,p.amount_minor from public.money_postings p join public.money_entries e
          on e.user_id=p.user_id and e.id=p.entry_id
          where p.user_id=a.user_id and p.account_id=a.id and e.posted_at is not null and e.value_on between origin and day
          order by e.value_on,e.entry_no limit 500) x
      ) m on true
      left join lateral(
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',p.value_on,'amountMinor',p.amount_minor,
          'source',case p.grade when 'confirmed' then 'confirmed' when 'alert' then 'alert' else 'reported' end)
          order by p.value_on,p.entry_no) data
        from (select e.value_on,e.entry_no,e.grade,q.amount_minor from public.money_entries e
          join public.money_postings q on q.user_id=e.user_id and q.entry_id=e.id
          where e.user_id=owner_id and q.account_id=a.id and q.amount_minor>0 and e.status='posted'
            and e.value_on between origin and day and (e.kind='interest' or e.kind='income' and exists(
              select 1 from public.money_classifications c cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
              join public.money_categories k on k.user_id=c.user_id and k.id::text=s.value->>'categoryId'
              where c.user_id=e.user_id and c.entry_id=e.id and k.key='income.interest'))
          order by e.value_on,e.entry_no limit 100) p
      ) interests on true
      left join lateral(
        select i.payload||pg_catalog.jsonb_build_object('asOfOn',i.as_of_on,'grade',i.grade) data
          from public.invest_import_batches i where i.user_id=owner_id and i.account_id=a.id
            and i.kind='epf' and i.status='committed'
          order by i.as_of_on desc,i.id limit 1
      ) epf on a.kind='epf'),'[]'));
end;
$$;
revoke all on function public.money_accrual_inputs() from public, anon, authenticated, service_role;
grant execute on function public.money_accrual_inputs() to authenticated;

create function public.money_essentials_summary() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  day date:=lemma_money.owner_day(owner_id);
  cutoff date:=pg_catalog.date_trunc('month',day::timestamp)::date;
  output jsonb;
begin
  with history as (
    select pg_catalog.date_trunc('month',e.value_on::timestamp)::date as month,
      greatest(0,sum((s.value->>'amountBaseMinor')::numeric)) amount,
      count(distinct e.id) entry_count,bool_and(e.grade='confirmed') fully_confirmed
    from public.money_entries e join public.money_classifications c on c.user_id=e.user_id and c.entry_id=e.id
    cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
    join public.money_categories k on k.user_id=e.user_id and k.id::text=s.value->>'categoryId'
    where e.user_id=owner_id and e.posted_at is not null and k.need='essential' and k.kind='expense'
      and e.value_on>=(cutoff-interval '12 months')::date and e.value_on<cutoff
    group by pg_catalog.date_trunc('month',e.value_on::timestamp)::date
  )
  select pg_catalog.jsonb_build_object('asOfOn',day,'months',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'month',pg_catalog.to_char(month,'YYYY-MM'),'amountMinor',amount,'entryCount',entry_count) order by month),'[]'::jsonb),
    'medianMinor',case when count(*)>=3 and max(amount)<=9007199254740991
      then lemma_money.round_even((
        (pg_catalog.percentile_disc(0.5) within group(order by amount))
        +(pg_catalog.percentile_disc(0.5) within group(order by amount desc)))/2) end,
    'grade',case when count(*)<3 or max(amount)>9007199254740991 then 'missing'
      when bool_and(fully_confirmed) then 'derived' else 'reported' end)
  into output from history;
  return output;
end;
$$;
revoke all on function public.money_essentials_summary() from public, anon, authenticated, service_role;
grant execute on function public.money_essentials_summary() to authenticated;
