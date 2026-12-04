create table public.invest_corporate_actions (
  id uuid primary key default gen_random_uuid(),
  instrument_id uuid not null references public.invest_instruments(id),
  kind text not null check (kind in ('split','bonus','dividend','rights','merger','demerger')),
  ex_on date not null,
  record_on date,
  pay_on date,
  ratio_after integer check (ratio_after between 1 and 1000000),
  ratio_before integer check (ratio_before between 1 and 1000000),
  dividend_minor bigint check (dividend_minor between 1 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  reference_text text not null check (char_length(btrim(reference_text)) between 1 and 120),
  provider text not null check (provider in ('nse','bse')),
  source_url text not null,
  created_at timestamptz not null default now(),
  constraint invest_corporate_actions_source_fact unique(instrument_id,kind,ex_on,provider,reference_text),
  check ((ratio_after is null) = (ratio_before is null)),
  check (kind not in ('split','bonus') or ratio_after is not null),
  check ((kind='dividend') = (dividend_minor is not null))
);
create index invest_corporate_actions_lookup on public.invest_corporate_actions(instrument_id,ex_on desc,id);
alter table public.invest_corporate_actions enable row level security;
revoke all on public.invest_corporate_actions from public, anon, authenticated;

create function lemma_money.store_corporate_action(p_source text,p_url text,p_row jsonb) returns boolean
language plpgsql set search_path='' as $$
declare
  instrument uuid;
  event_kind text:=p_row->>'kind';
  ex_date date:=lemma_money.civil_date(p_row,'exOn');
  numerator bigint:=lemma_money.minor(p_row,'ratioAfter',false);
  denominator bigint:=lemma_money.minor(p_row,'ratioBefore',false);
  per_unit_minor bigint:=lemma_money.minor(p_row,'dividendMinor',false);
begin
  perform lemma_money.only_keys(p_row,array['isin','kind','exOn','recordOn','payOn','ratioAfter','ratioBefore',
    'dividendMinor','reference'],'corporate action');
  select i.id into instrument from public.invest_instruments i where i.isin=p_row->>'isin' and i.kind in ('stock','etf','bond');
  if p_source not in ('nse','bse') or instrument is null or ex_date is null or ex_date>lemma_money.today()+366
    or event_kind is null or event_kind not in ('split','bonus','dividend','rights','merger','demerger')
    or (numerator is null) <> (denominator is null) then
    raise exception 'Use an exchange corporate action with a known instrument' using errcode='22023';
  end if;
  insert into public.invest_corporate_actions(instrument_id,kind,ex_on,record_on,pay_on,
    ratio_after,ratio_before,dividend_minor,reference_text,provider,source_url)
  values(instrument,event_kind,ex_date,lemma_money.civil_date(p_row,'recordOn'),lemma_money.civil_date(p_row,'payOn'),
    numerator,denominator,per_unit_minor,lemma_money.text_value(p_row,'reference',120,true),p_source,p_url)
  on conflict on constraint invest_corporate_actions_source_fact do nothing;
  return found;
end;
$$;
revoke all on function lemma_money.store_corporate_action(text,text,jsonb) from public, anon, authenticated, service_role;

create function public.money_corporate_actions(p_holding uuid default null,p_from date default null,p_to date default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  end_on date:=coalesce(p_to,lemma_money.owner_day(owner_id)+90);
  start_on date:=coalesce(p_from,end_on-365);
begin
  if end_on-start_on not between 0 and 1829 then raise exception 'Choose a corporate action date range up to five years' using errcode='22023'; end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',c.id,'holdingId',c.holding_id,
      'kind',c.kind,'exOn',c.ex_on,'recordOn',c.record_on,'payOn',c.pay_on,
      'ratioAfter',c.ratio_after,'ratioBefore',c.ratio_before,'dividendMinor',c.dividend_minor,
      'sourceUrl',c.source_url,'reference',c.reference_text,'status','published') order by c.ex_on desc,c.id)
    from (select a.*,h.id holding_id from public.invest_holdings h
      join public.invest_instruments i on i.id=h.instrument_id or h.isin is not null and i.isin=h.isin
      join public.invest_corporate_actions a on a.instrument_id=i.id
      where h.user_id=owner_id and (p_holding is null or p_holding=h.id) and a.ex_on between start_on and end_on
      order by a.ex_on desc,a.id limit 100) c),'[]');
end;
$$;
revoke all on function public.money_corporate_actions(uuid,date,date) from public, anon, authenticated, service_role;
grant execute on function public.money_corporate_actions(uuid,date,date) to authenticated;
