create function lemma_money.notice_reserve_dip(p_owner uuid,p_day date) returns boolean
language plpgsql stable set search_path='' as $$
declare cached jsonb:=lemma_money.forecast(p_owner);
begin
  if cached is null or cached->>'grade' in ('stale','missing') then return false; end if;
  return exists(select 1 from pg_catalog.jsonb_array_elements(cached->'points') x(value)
    where (x.value->>'date')::date between p_day and p_day+3
      and (x.value->>'p05')::numeric<(lemma_money.settings(p_owner)->>'reserveMinor')::numeric);
end;
$$;
revoke all on function lemma_money.notice_reserve_dip(uuid,date) from public, anon, authenticated, service_role;

create function lemma_money.notice_month_day(p_day date,p_wanted integer) returns date
language sql immutable set search_path='' as $$
  select pg_catalog.date_trunc('month',p_day::timestamp)::date
    +least(p_wanted,extract(day from (pg_catalog.date_trunc('month',p_day::timestamp)+interval '1 month - 1 day'))::integer)-1;
$$;
revoke all on function lemma_money.notice_month_day(date,integer) from public, anon, authenticated, service_role;

create function public.money_notice_facts(p_user uuid,p_now timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  standard jsonb;
  preferences jsonb;
  zone text;
  local_day date;
  notice_time time;
  chosen_day integer;
  items jsonb;
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  standard:=public.exam_notice_facts(p_user,p_now);
  select notify into preferences from public.settings where user_id=p_user;
  if coalesce(preferences->>'enabled','false')<>'true'
     or not exists(select 1 from public.money_settings where user_id=p_user and reminders_enabled) then
    return standard;
  end if;
  zone:=lemma_money.settings(p_user)->>'timeZone';
  local_day:=(p_now at time zone zone)::date;
  chosen_day:=(lemma_money.settings(p_user)->>'reviewDay')::integer;
  notice_time:=case when preferences->>'studyTime' ~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$'
    then (preferences->>'studyTime')::time else time '09:00' end;

  with potential as (
    select 'money:bill:'||o.id||':'||o.due_on as key,'bill'::text as reason_type, o.due_on as value_on,1 as priority
      from public.money_obligations o where o.user_id=p_user and o.status='scheduled'
        and o.kind in ('bill','card_due','sip') and not o.autopay and o.due_on=local_day+1
    union all
    select 'money:reserve:'||local_day,'reserve',local_day,2
      where lemma_money.notice_reserve_dip(p_user,local_day)
    union all
    select 'money:wishlist:'||w.id||':'||w.check_on,'wishlist',w.check_on,3
      from public.money_wishlist_items w where w.user_id=p_user and w.status='waiting' and w.check_on=local_day
    union all
    select 'money:statement:'||a.id||':'||s.expected_on,'statement',s.expected_on,4
      from public.money_accounts a
      cross join lateral (select lemma_money.notice_month_day(local_day-3,a.statement_day) expected_on) s
      where a.user_id=p_user and a.status='active' and a.kind='credit_card' and a.statement_day is not null
        and s.expected_on=local_day-3 and not exists(
          select 1 from public.money_import_batches b where b.user_id=p_user and b.account_id=a.id
            and b.status='committed' and b.to_on>=s.expected_on)
    union all
    select 'money:monthly:'||pg_catalog.to_char(local_day,'YYYY-MM'),'monthly',local_day,5
      where chosen_day is not null and lemma_money.notice_month_day(local_day,chosen_day)=local_day
  ), priority as (
    select p.key,p.reason_type,p.value_on,p.priority
      from potential p where not exists(select 1 from public.notifications n where n.user_id=p_user and n.key=p.key)
      order by p.priority,p.value_on,p.key limit 5
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'key',q.key,'reason',q.reason_type,'dueAt',(local_day+case when q.reason_type='bill' then time '09:00' else notice_time end) at time zone zone)
    order by q.priority,q.value_on,q.key),'[]') into items from priority q;
  return coalesce(standard,'{}')||pg_catalog.jsonb_build_object('money',items);
end;
$$;
revoke all on function public.money_notice_facts(uuid,timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.money_notice_facts(uuid,timestamptz) to service_role;

create function public.money_claim_notices(p_user uuid,p_limit integer default 10)
returns table(id bigint,kind text,key text,title text,body text,url text,facts jsonb,status text,sent_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare
  notice record;
  cause text;
  reference text;
  reference_on text;
  preference_on boolean;
  valid boolean;
  owner_day date:=lemma_money.owner_day(p_user);
begin
  if pg_catalog.current_setting('role',true) is distinct from 'service_role' then
    raise exception 'Money service authorization required' using errcode='42501';
  end if;
  select s.reminders_enabled and st.notify->'enabled'='true' into preference_on
    from public.money_settings s join public.settings st on st.user_id=s.user_id where s.user_id=p_user;
  for notice in select * from public.exam_claim_notices(p_user,p_limit) loop
    valid:=true;
    if notice.key like 'money:%' then
      cause:=split_part(notice.key,':',2);
      reference:=split_part(notice.key,':',3);
      reference_on:=split_part(notice.key,':',4);
      valid:=coalesce(preference_on,false) and case cause
        when 'bill' then exists(select 1 from public.money_obligations o where o.user_id=p_user and o.id::text=reference
          and o.status='scheduled' and not o.autopay and o.due_on::text=reference_on)
        when 'reserve' then reference=owner_day::text and lemma_money.notice_reserve_dip(p_user,owner_day)
        when 'wishlist' then exists(select 1 from public.money_wishlist_items w where w.user_id=p_user and w.id::text=reference
          and w.status='waiting' and w.check_on::text=reference_on)
        when 'statement' then exists(select 1 from public.money_accounts a where a.user_id=p_user and a.id::text=reference
          and a.status='active' and a.kind='credit_card' and not exists(
            select 1 from public.money_import_batches b where b.user_id=p_user and b.account_id=a.id
              and b.status='committed' and b.to_on>=reference_on::date))
        when 'monthly' then reference=pg_catalog.to_char(owner_day,'YYYY-MM')
          and (lemma_money.settings(p_user)->>'reviewDay')::integer is not null
        else false end;
    end if;
    if valid then
      return query select notice.id,notice.kind,notice.key,notice.title,notice.body,notice.url,notice.facts,notice.status,notice.sent_at;
    else
      update public.notifications n set status='skipped',reason='resolved',delivery_claimed_at=null
      where n.user_id=p_user and n.id=notice.id;
    end if;
  end loop;
end;
$$;
revoke all on function public.money_claim_notices(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function public.money_claim_notices(uuid,integer) to service_role;
