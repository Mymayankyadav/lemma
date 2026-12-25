-- Money home adds up holds, holdings and deposits. The lists in a snapshot stop
-- at 50 rows, and its entries start with the month. These figures do neither.
create function lemma_money.workspace_totals(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  with priced as materialized (
    select h.id,h.kind,h.cost_known,h.cost_minor,lemma_money.holding_priced(p_owner,h) as data
    from public.invest_holdings h where h.user_id=p_owner
  ), portfolio as (
    select count(*) as holdings,
      case when not bool_or(data->>'grade'='missing') then sum((data->>'value_minor')::numeric) end as value_minor,
      case when bool_and(cost_known) then sum(cost_minor) end as cost_minor,
      min((data->>'as_of')::timestamptz) as as_of,coalesce(bool_or(data->>'grade'='stale'),false) as stale
    from priced where kind<>'fd'
  ), deposits as (
    select id from public.money_accounts where user_id=p_owner and status='active' and kind in ('fd','rd')
  ), moved as (
    -- Principal that came back to a spendable account, less principal paid in.
    select d.id as account_id,e.value_on,e.entry_no,
      least(sum(greatest(-p.amount_minor,0)) filter(where p.account_id=d.id),
        coalesce(sum(greatest(p.amount_minor,0)) filter(where a.status='active' and a.liquidity='liquid' and a.include_in_available
          and a.kind not in ('credit_card','bnpl','loan','payable','fd','rd')),0))
        -sum(greatest(p.amount_minor,0)) filter(where p.account_id=d.id) as amount
    from deposits d
    join public.money_entries e on e.user_id=p_owner and e.status='posted' and e.value_on<=lemma_money.owner_day(p_owner)
      and e.kind in ('opening','transfer','invest_buy','invest_sell')
      and exists(select 1 from public.money_postings x where x.user_id=p_owner and x.entry_id=e.id and x.account_id=d.id)
    join public.money_postings p on p.user_id=p_owner and p.entry_id=e.id
    left join public.money_accounts a on a.user_id=p_owner and a.id=p.account_id
    group by d.id,e.value_on,e.entry_no
  ), balance as (
    select account_id,value_on,entry_no,sum(amount) over(partition by account_id order by value_on,entry_no) as amount from moved
  ), repaid as (
    -- A deposit that is funded again holds the money again.
    select account_id,(pg_catalog.array_agg(amount order by value_on desc,entry_no desc))[1]-least(min(amount),0) as amount
    from balance group by account_id
  )
  select pg_catalog.jsonb_build_object(
    'holds',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',r.id,'version',r.version,'label',r.label,
      'amountMinor',r.amount_minor,'dueOn',r.due_on,'status',r.status,'decisionId',r.decision_id) order by r.due_on,r.id)
      from public.money_reservations r where r.user_id=p_owner and r.status='active'),'[]'::jsonb),
    'portfolio',(select pg_catalog.jsonb_build_object('holdings',holdings,'asOf',as_of,'stale',stale,
      'valueMinor',case when value_minor<=9007199254740991 then value_minor end,
      'costMinor',case when cost_minor<=9007199254740991 then cost_minor end) from portfolio),
    'deposits',coalesce((select pg_catalog.jsonb_agg(data order by id) from priced where kind='fd'),'[]'::jsonb),
    'repaid',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('accountId',d.id,
      'amountMinor',case when coalesce(r.amount,0)<=9007199254740991 then coalesce(r.amount,0) end) order by d.id)
      from deposits d left join repaid r on r.account_id=d.id),'[]'::jsonb));
$$;
revoke all on function lemma_money.workspace_totals(uuid) from public, anon, authenticated, service_role;

create or replace function lemma_money.overview(p_owner uuid) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'asOf',pg_catalog.now(),'watermark',lemma_money.watermark(p_owner),'mode','live','settings',lemma_money.settings(p_owner),
    'availableNow',lemma_money.available_now(p_owner),'investmentValue',lemma_money.investment_value(p_owner),
    'safeToSpend',lemma_money.safe_to_spend(p_owner,true),'forecast',lemma_money.forecast(p_owner),
    'accounts',lemma_money.accounts(p_owner),'spending',lemma_money.spending_totals(p_owner),
    'totals',lemma_money.workspace_totals(p_owner));
$$;

-- `posted` stops at the oldest 100 interest credits. `credits` holds every one while the
-- movements are complete, because each credit is one of them.
create or replace function public.money_accrual_inputs() returns jsonb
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
      'posted',coalesce(interests.data,'[]'),'credits',coalesce(interests.credits,'[]'),'epfPassbook',epf.data) order by a.kind,a.id)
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
          order by p.value_on,p.entry_no) filter(where p.position<=100) data,
          pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('on',p.value_on,'amountMinor',p.amount_minor)
          order by p.value_on,p.entry_no) credits
        from (select e.value_on,e.entry_no,e.grade,q.amount_minor,
            row_number() over(order by e.value_on,e.entry_no,q.id) as position from public.money_entries e
          join public.money_postings q on q.user_id=e.user_id and q.entry_id=e.id
          where e.user_id=owner_id and q.account_id=a.id and q.amount_minor>0 and e.status='posted'
            and e.value_on between origin and day and (e.kind='interest' or e.kind='income' and exists(
              select 1 from public.money_classifications c cross join lateral pg_catalog.jsonb_array_elements(c.splits) s(value)
              join public.money_categories k on k.user_id=c.user_id and k.id::text=s.value->>'categoryId'
              where c.user_id=e.user_id and c.entry_id=e.id and k.key='income.interest'))
          order by e.value_on,e.entry_no,q.id limit 500) p
      ) interests on true
      left join lateral(
        select i.payload||pg_catalog.jsonb_build_object('asOfOn',i.as_of_on,'grade',i.grade) data
          from public.invest_import_batches i where i.user_id=owner_id and i.account_id=a.id
            and i.kind='epf' and i.status='committed'
          order by i.as_of_on desc,i.id limit 1
      ) epf on a.kind='epf'),'[]'));
end;
$$;
