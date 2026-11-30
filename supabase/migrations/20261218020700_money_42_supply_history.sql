alter table public.supply_observations add column receipt_id uuid;
alter table public.supply_observations add foreign key(user_id,receipt_id)
  references public.money_receipts(user_id,id) deferrable initially deferred;

create function public.money_supply_history(p_item_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  owner_id uuid:=lemma_money.owner();
  today date:=lemma_money.owner_day(owner_id);
begin
  if not exists(select 1 from public.supply_items s where s.user_id=owner_id and s.id=p_item_id) then return '[]'; end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'id',o.id,'kind',o.kind,'on',o.observed_on,'quantity',o.quantity::text,'levelState',o.level_state,
    'source',case when receipt.id is not null then 'receipt' when o.created_via='sync' then 'sync' else 'reported' end,
    'entryId',receipt.entry_id,
    'unitPriceMinor',case when line.unit_price between 0 and 9007199254740991
      then lemma_money.round_even(line.unit_price) end))
    order by o.observed_on desc,o.observed_at desc,o.id desc)
    from (select * from public.supply_observations where user_id=owner_id and item_id=p_item_id and observed_on<=today
      order by observed_on desc,observed_at desc,id desc limit 24) o
    left join public.money_receipts receipt on receipt.user_id=o.user_id and receipt.id=o.receipt_id and receipt.status='committed'
    left join public.supply_items supply on supply.user_id=o.user_id and supply.id=o.item_id
    left join lateral (
      select sum(l.line_minor)::numeric/nullif(sum(l.quantity),0) unit_price
      from public.money_receipt_lines l where l.user_id=o.user_id and l.receipt_id=receipt.id
        and l.supply_item_id=o.item_id and lower(l.unit)=lower(supply.unit)
    ) line on o.kind='purchase'),'[]');
end;
$$;
revoke all on function public.money_supply_history(uuid) from public, anon, authenticated, service_role;
grant execute on function public.money_supply_history(uuid) to authenticated;

create or replace function lemma_money.command_receipt(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  r public.money_receipts%rowtype;
  before_value jsonb;
  related uuid:=(p->>'entryId')::uuid;
  apply_supplies boolean:=p->'observeSupplies'='true'::jsonb;
  line record;
  seen_id uuid;
  changes jsonb:='[]';
begin
  if p_source<>'app' then raise exception 'Review the receipt in Lemma' using errcode='42501'; end if;
  perform lemma_money.only_keys(p,case when p_op='commit' then array['entryId','observeSupplies'] else array[]::text[] end,'receipt approval');
  select * into r from public.money_receipts where user_id=p_owner and id=p_id for update;
  perform lemma_money.require_version(r.version,p_expected);
  before_value:=lemma_money.receipt_view(p_owner,r);
  if p_op='reject' and r.status in ('parsed','failed') then
    update public.money_receipts set status='rejected',version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into r;
  elsif p_op='commit' and r.status='parsed' then
    if related is not null and not exists(
      select 1 from public.money_entries e
      where e.user_id=p_owner and e.id=related and e.status='posted' and abs(e.value_on-r.issued_on)<=3
        and e.kind in ('purchase','fee')
        and (select sum(x.amount_minor) from public.money_postings x where x.user_id=p_owner and x.entry_id=e.id)=-r.total_minor
    ) then raise exception 'Choose a posted purchase with the receipt amount and date' using errcode='22023'; end if;
    if apply_supplies then
      for line in select x.supply_item_id,sum(x.quantity) quantity
        from public.money_receipt_lines x join public.supply_items s on s.user_id=x.user_id and s.id=x.supply_item_id
        where x.user_id=p_owner and x.receipt_id=r.id and not s.archived and lower(s.unit)=lower(x.unit)
        group by x.supply_item_id loop
        insert into public.supply_observations(user_id,item_id,quantity,observed_on,kind,created_via,receipt_id)
        values(p_owner,line.supply_item_id,line.quantity,r.issued_on,'purchase','app',r.id) returning id into seen_id;
        update public.supply_items set version=version+1,updated_at=pg_catalog.now() where user_id=p_owner and id=line.supply_item_id;
        changes:=changes||pg_catalog.jsonb_build_array(lemma_money.change('supply_observations',seen_id,1));
      end loop;
    end if;
    update public.money_receipts set status='committed',entry_id=related,version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into r;
  else
    raise exception 'The receipt is already resolved or the arithmetic failed' using errcode='22023';
  end if;
  return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_receipts',p_id,r.version))||changes,
    'before',before_value,'after',lemma_money.receipt_view(p_owner,r),'result',lemma_money.receipt_view(p_owner,r));
end;
$$;
