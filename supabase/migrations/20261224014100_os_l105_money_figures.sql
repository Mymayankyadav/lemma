-- Money figures on the workspace come from complete records. Deposit accounts
-- keep their kind, and spending totals cover every entry of the period.
create or replace function lemma_money.accounts(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(row.data order by row.sort,row.label,row.id),'[]'::jsonb)
  from (
    select a.id,a.label_text as label,case a.status when 'active' then 0 else 1 end as sort,
      pg_catalog.jsonb_build_object('id',a.id,'version',a.version,'label',a.label_text,
        'kind',case when a.kind in ('credit_card','cash','upi_lite','wallet','fd','rd') then a.kind
          when a.kind in ('bnpl','loan','payable') then 'loan' when a.liquidity in ('market','locked') then 'investment'
          else 'bank' end,
        'currency',a.currency,'mask',a.mask,'includeInAvailable',a.liquidity='liquid' and a.include_in_available,
        'liquidity',case when a.liquidity='liquid' then 'instant' when a.liquidity='near_liquid' then 'delayed' else 'locked' end,
        'coverage',a.coverage,'archived',a.status='archived','statementDay',a.statement_day,'dueDay',a.due_day)
      || lemma_money.account_balance(p_owner,a,lemma_money.owner_day(p_owner)) as data
    from public.money_accounts a where a.user_id=p_owner order by sort,label,a.id limit 50
  ) row;
$$;

-- Posted spending through the owner's day. The entry list in a snapshot stops
-- at 50 rows; these totals do not. A period without spending has no total.
create function lemma_money.spending_totals(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  with period as (select lemma_money.owner_day(p_owner) as day),
  spent as (
    select e.value_on,p.amount_minor
    from period
    join public.money_entries e on e.user_id=p_owner and e.value_on<=period.day
      and e.value_on>=least(pg_catalog.date_trunc('month',period.day::timestamp)::date,period.day-6)
    join lateral (select x.amount_minor from public.money_postings x where x.user_id=p_owner and x.entry_id=e.id
      and x.account_id is not null order by x.amount_minor,x.id limit 1) p on true
    where e.status='posted' and (e.kind in ('purchase','fee') or e.kind='adjustment' and p.amount_minor<0)
      and not exists(select 1 from public.money_entries r where r.user_id=p_owner and r.reverses_entry_id=e.id
        and r.status='posted' and r.value_on<=period.day)
  ), totals as (
    select sum(abs(amount_minor)) filter(where value_on=(select day from period)) as today,
      sum(abs(amount_minor)) filter(where value_on>=(select day-6 from period)) as seven,
      sum(abs(amount_minor)) filter(where value_on>=(select pg_catalog.date_trunc('month',day::timestamp)::date from period)) as month
    from spent
  )
  select pg_catalog.jsonb_build_object('on',(select day from period),
    'todayMinor',case when today<=9007199254740991 then today end,
    'sevenDayMinor',case when seven<=9007199254740991 then seven end,
    'monthMinor',case when month<=9007199254740991 then month end)
  from totals;
$$;
revoke all on function lemma_money.spending_totals(uuid) from public, anon, authenticated, service_role;

create or replace function lemma_money.overview(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'watermark',lemma_money.watermark(p_owner),'mode','live','settings',lemma_money.settings(p_owner),
    'availableNow',lemma_money.available_now(p_owner),'investmentValue',lemma_money.investment_value(p_owner),
    'safeToSpend',lemma_money.safe_to_spend(p_owner,true),'forecast',lemma_money.forecast(p_owner),
    'accounts',lemma_money.accounts(p_owner),'spending',lemma_money.spending_totals(p_owner));
$$;
