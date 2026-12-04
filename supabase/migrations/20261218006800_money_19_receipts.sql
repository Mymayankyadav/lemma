create table public.money_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_id uuid,
  file_hash text not null check (file_hash ~ '^[a-f0-9]{64}$'),
  issued_on date not null,
  merchant_text text not null check (char_length(btrim(merchant_text)) between 1 and 120),
  total_minor bigint not null check (total_minor between 1 and 9007199254740991),
  tax_minor bigint not null default 0 check (tax_minor between 0 and 9007199254740991),
  discount_minor bigint not null default 0 check (discount_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  proofs jsonb not null check (jsonb_typeof(proofs)='array'),
  status text not null check (status in ('parsed','failed','committed','rejected')),
  grade text not null default 'reported' check (grade='reported'),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,file_hash),
  unique(user_id,entry_id),
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) deferrable
);
alter table public.money_receipts enable row level security;
revoke insert, update, delete, truncate on public.money_receipts from anon, authenticated;
grant select on public.money_receipts to authenticated;
create policy money_owner_select on public.money_receipts for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));

create table public.money_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  receipt_id uuid not null,
  item_no integer not null check (item_no>0),
  name_text text not null check (char_length(btrim(name_text)) between 1 and 120),
  quantity numeric(28,10) not null default 1 check (quantity>0),
  unit text not null check (char_length(btrim(unit)) between 1 and 24),
  unit_price_minor bigint check (unit_price_minor between 0 and 9007199254740991),
  line_minor bigint not null check (line_minor between 0 and 9007199254740991),
  currency char(3) not null default 'INR' references public.money_currencies(code),
  supply_item_id uuid,
  created_at timestamptz not null default now(),
  unique(user_id,id),
  unique(user_id,receipt_id,item_no),
  foreign key(user_id,receipt_id) references public.money_receipts(user_id,id) deferrable,
  foreign key(user_id,supply_item_id) references public.supply_items(user_id,id) deferrable
);
alter table public.money_receipt_lines enable row level security;
revoke insert, update, delete, truncate on public.money_receipt_lines from anon, authenticated;
grant select on public.money_receipt_lines to authenticated;
create policy money_owner_select on public.money_receipt_lines for select to authenticated using
  (user_id=(select auth.uid()) and not (select public.money_has_oauth_client()));
create trigger money_receipt_lines_immutable before update or delete on public.money_receipt_lines
  for each row execute function lemma_money.reject_fact_change();

insert into public.money_command_resources(resource,operations) values('money_receipts',array['commit','reject']);

create function lemma_money.receipt_view(p_owner uuid,r public.money_receipts) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id',r.id,'version',r.version,'issuedOn',r.issued_on,'merchantText',r.merchant_text,
    'totalMinor',r.total_minor,'taxMinor',r.tax_minor,'discountMinor',r.discount_minor,'currency',r.currency,
    'grade',r.grade,'status',r.status,'proofs',r.proofs,'entryId',r.entry_id,'createdAt',r.created_at,
    'lines',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',l.id,'nameText',l.name_text,
      'quantity',l.quantity::text,'unit',l.unit,'unitPriceMinor',l.unit_price_minor,'lineMinor',l.line_minor,
      'supplyItemId',l.supply_item_id) order by l.item_no)
    from public.money_receipt_lines l where l.user_id=p_owner and l.receipt_id=r.id),'[]'::jsonb));
$$;
revoke all on function lemma_money.receipt_view(uuid,public.money_receipts) from public, anon, authenticated, service_role;

create function public.money_receipt_preview(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid:=lemma_money.owner();
  r public.money_receipts%rowtype;
  observed_on date:=lemma_money.civil_date(p,'issuedOn');
  receipt_hash text:=lemma_money.text_value(p,'fileHash',64,true);
  line jsonb;
  line_number integer:=0;
  line_amount bigint;
  quantity numeric;
  unit_price bigint;
  sum_lines numeric:=0;
  invalid_row integer;
  unit_text text;
  supply_id uuid;
  passed boolean;
begin
  perform lemma_money.only_keys(p,array['fileHash','issuedOn','merchantText','totalMinor','taxMinor','discountMinor','lines'],'receipt');
  if observed_on is null or observed_on>lemma_money.owner_day(owner_id) or pg_catalog.octet_length(p::text)>64000
    or pg_catalog.jsonb_typeof(p->'lines') is distinct from 'array' or pg_catalog.jsonb_array_length(p->'lines') not between 1 and 80 then
    raise exception 'Provide a receipt date and 1 to 80 receipt lines' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('lemma-money:'||owner_id,0));
  select * into r from public.money_receipts where user_id=owner_id and file_hash=receipt_hash;
  if found then return lemma_money.receipt_view(owner_id,r); end if;
  insert into public.money_receipts(user_id,file_hash,issued_on,merchant_text,total_minor,tax_minor,discount_minor,proofs,status)
  values(owner_id,receipt_hash,observed_on,lemma_money.text_value(p,'merchantText',120,true),
    lemma_money.minor(p,'totalMinor'),coalesce(lemma_money.minor(p,'taxMinor',false),0),
    coalesce(lemma_money.minor(p,'discountMinor',false),0),'[]','parsed') returning * into r;
  for line in select value from pg_catalog.jsonb_array_elements(p->'lines') loop
    perform lemma_money.only_keys(line,array['nameText','quantity','unit','unitPriceMinor','lineMinor','supplyItemId'],'receipt line');
    line_number:=line_number+1;
    quantity:=coalesce(lemma_money.decimal(line,'quantity',false),1);
    unit_price:=lemma_money.minor(line,'unitPriceMinor',false);
    line_amount:=lemma_money.minor(line,'lineMinor');
    supply_id:=(line->>'supplyItemId')::uuid;
    unit_text:=coalesce(lemma_money.text_value(line,'unit',24),'piece');
    sum_lines:=sum_lines+line_amount;
    if unit_price is not null and abs(lemma_money.round_even(quantity*unit_price)-line_amount)>100 then
      invalid_row:=coalesce(invalid_row,line_number);
    end if;
    if supply_id is not null and not exists(select 1 from public.supply_items s where s.user_id=owner_id
      and s.id=supply_id and not s.archived and lower(s.unit)=lower(unit_text)) then
      raise exception 'Choose a supply that uses the same unit' using errcode='22023';
    end if;
    insert into public.money_receipt_lines(user_id,receipt_id,item_no,name_text,quantity,unit,unit_price_minor,line_minor,supply_item_id)
    values(owner_id,r.id,line_number,lemma_money.text_value(line,'nameText',120,true),quantity,unit_text,unit_price,line_amount,supply_id);
  end loop;
  passed:=invalid_row is null and abs(sum_lines+r.tax_minor-r.discount_minor-r.total_minor)<=100;
  update public.money_receipts set status=case when passed then 'parsed' else 'failed' end,
    proofs=pg_catalog.jsonb_build_array(lemma_money.proof_step('P12','Receipt total',passed,
      'The receipt lines, tax and discount must agree with the total within ₹1.',invalid_row))
    where user_id=owner_id and id=r.id returning * into r;
  return lemma_money.receipt_view(owner_id,r);
end;
$$;
revoke all on function public.money_receipt_preview(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.money_receipt_preview(jsonb) to authenticated;

create function lemma_money.command_receipt(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb,p_source text)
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
        insert into public.supply_observations(user_id,item_id,quantity,observed_on,kind,created_via)
        values(p_owner,line.supply_item_id,line.quantity,r.issued_on,'purchase','app') returning id into seen_id;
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
revoke all on function lemma_money.command_receipt(uuid,text,uuid,integer,jsonb,text) from public, anon, authenticated, service_role;
