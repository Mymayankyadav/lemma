-- A screenshot check must never enter the account balance projection.
create table lemma_money.image_reviews (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  account_id uuid not null,
  version integer not null default 1 check (version>0),
  kind text not null check (kind in ('ledger','available','payment')),
  as_of timestamptz not null,
  value_minor bigint not null check(abs(value_minor::numeric)<=9007199254740991),
  recorded_minor bigint,
  recorded_at timestamptz,
  match_state text not null check(match_state in ('matched','difference','incompatible','created','linked','note')),
  status text,
  direction text,
  source_hash text not null check(source_hash ~ '^[a-f0-9]{64}$'),
  fingerprint text not null,
  entry_id uuid,
  review_id uuid,
  image_ref text,
  undone timestamptz,
  primary key(user_id,id),
  foreign key(user_id,account_id) references public.money_accounts(user_id,id) on delete cascade,
  foreign key(user_id,entry_id) references public.money_entries(user_id,id) on delete cascade
);
alter table lemma_money.image_reviews enable row level security;
revoke insert, update, delete, truncate on lemma_money.image_reviews from anon, authenticated;
create index image_review_source on lemma_money.image_reviews(user_id,source_hash) where undone is null;

create function lemma_money.image_receipt(r lemma_money.image_reviews)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',r.id,'version',r.version,'accountId',r.account_id,'type',r.kind,'at',r.as_of,
    'valueMinor',r.value_minor,'recordedMinor',r.recorded_minor,'recordedAt',r.recorded_at,'state',r.match_state,
    'differenceMinor',case when r.match_state in ('matched','difference') then r.value_minor-r.recorded_minor end,
    'entryId',r.entry_id,'reviewId',r.review_id,'direction',r.direction,'status',r.status,
    'kept',r.image_ref is not null,'undone',r.undone is not null)
$$;
revoke all on function lemma_money.image_receipt(lemma_money.image_reviews) from public,anon,authenticated,service_role;

create function public.money_image_review(p_action text, p_doc jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=lemma_life.first_party_owner();
  intent uuid:=(p_doc->>'id')::uuid;
  r lemma_money.image_reviews;
  a public.money_accounts;
  image text:=p_doc->>'sourceHash';
  kind_name text:=p_doc->>'type';
  flow text:=p_doc->>'direction';
  outcome text:=p_doc->>'status';
  ref text:=nullif(btrim(p_doc->>'reference'),'');
  moment timestamptz;
  zone text;
  amount bigint;
  state_name text;
  ledger jsonb;
  compared bigint;
  compared_at timestamptz;
  entry uuid;
  match_row jsonb;
  check_id uuid;
  result jsonb;
  proof text;
  object_name text:=uid||'/review/'||intent;
begin
  if uid is distinct from lemma_money.owner() or intent is null or p_action is null
    or p_action not in ('check','save','link','note','undo','keep','forget','receipt')
    or octet_length(p_doc::text)>8192 then
    raise exception 'Check unavailable' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('lemma-money:'||uid,0));
  select * into r from lemma_money.image_reviews where user_id=uid and id=intent for update;
  if p_action in ('undo','forget','keep','receipt') then
    if r.id is null then raise exception 'Missing review' using errcode='42501'; end if;
    if p_action='undo' and r.undone is null then
      if r.match_state='created' then
        if exists(select from lemma_money.image_reviews x where x.user_id=uid and x.entry_id=r.entry_id
          and x.id<>intent and x.undone is null) then
          raise exception 'Another review uses this entry' using errcode='22023';
        end if;
        result:=public.money_command(jsonb_build_object('schemaVersion',1,'operationId',gen_random_uuid(),
          'resource','money_entries','operation','reverse','target',jsonb_build_object('id',r.entry_id),
          'expectedVersion',1,'patch',jsonb_build_object('reason','Undid reviewed payment')));
        if result->>'status' is distinct from 'applied' then
          raise exception 'Entry changed' using errcode='22023';
        end if;
      end if;
      if r.review_id is not null then
        update public.money_review_items set status='dismissed',updated_at=now(),version=version+1
          where user_id=uid and id=r.review_id and ref_id=intent and status in ('open','snoozed');
      end if;
      update lemma_money.image_reviews set undone=now(),version=version+1
        where user_id=uid and id=intent returning * into r;
    elsif p_action='keep' and r.image_ref is null then
      if r.undone is not null or image is distinct from r.source_hash or not exists(select from storage.objects
        where bucket_id='money-evidence' and name=object_name) then
        raise exception 'Image not available' using errcode='42501';
      end if;
      update lemma_money.image_reviews set image_ref=object_name,version=version+1
        where user_id=uid and id=intent returning * into r;
    elsif p_action='forget' and r.image_ref is not null then
      if exists(select from storage.objects where bucket_id='money-evidence' and name=object_name) then
        raise exception 'Image still present' using errcode='22023';
      end if;
      update lemma_money.image_reviews set image_ref=null,version=version+1
        where user_id=uid and id=intent returning * into r;
    end if;
    return lemma_money.image_receipt(r);
  end if;
  if not exists(select from public.settings s where s.user_id=uid
      and s.flags @> '{"money":true,"fileIntake":true,"moneyEvidence":true}') then
    raise exception 'Review unavailable' using errcode='42501';
  end if;
  if r.id is not null and p_action<>'check' then
    if r.fingerprint<>lemma_money.digest(p_action||p_doc::text) then
      raise exception 'Review has changed' using errcode='22023';
    end if;
    return lemma_money.image_receipt(r);
  end if;
  select * into a from public.money_accounts where user_id=uid and id=(p_doc->>'accountId')::uuid
    and status='active' and currency='INR' for update;
  if not found then raise exception 'Account unavailable' using errcode='42501'; end if;
  zone:=lemma_money.settings(uid)->>'timeZone';
  moment:=lemma_money.instant(p_doc,'at');
  amount:=lemma_money.minor(p_doc,'valueMinor');
  if image is null or image !~ '^[a-f0-9]{64}$' or moment is null or moment>clock_timestamp()
    or (moment at time zone zone)::date<a.opened_on or kind_name is null or kind_name not in ('payment','ledger','available')
    or p_doc->>'currency' is distinct from 'INR' then
    raise exception 'Check the image, date, currency and value' using errcode='22023';
  end if;
  if kind_name='payment' then
    if flow is null or flow not in ('expense','transfer','refund') or amount<=0 or outcome is null
      or outcome not in ('successful','pending','failed') or ref !~ '^[A-Za-z0-9-]{6,64}$' then
      raise exception 'Check the payment' using errcode='22023';
    end if;
    -- Full bank references can survive a posting-date change. Missing or
    -- cropped references require an explicit review of the same-day match.
    select e.id,jsonb_build_object('entryId',e.id,'on',e.value_on,'amountMinor',abs(p.amount_minor),
      'merchant',case when e.merchant_text !~ '[0-9]{3}|@|/' then left(e.merchant_text,60) end)
      into entry,match_row from public.money_entries e join public.money_postings p
        on p.user_id=e.user_id and p.entry_id=e.id and p.account_id=a.id
      where e.user_id=uid and e.status='posted' and e.kind not in ('opening','reversal')
        and p.amount_minor=case when flow='refund' then amount else -amount end
        and (ref is not null and e.ref_text=ref or e.value_on=(moment at time zone zone)::date
          or exists(select from lemma_money.image_reviews x where x.user_id=uid
            and x.source_hash=image and x.entry_id=e.id and x.undone is null))
      order by (ref is not null and e.ref_text=ref) desc nulls last,e.created_at,e.id limit 1;
    state_name:=case when outcome<>'successful' or flow<>'expense' then 'note'
      when entry is not null then 'linked' else 'created' end;
    if state_name='note' then entry:=null; end if;
  else
    ledger:=lemma_money.account_balance(uid,a,lemma_money.owner_day(uid));
    compared:=(ledger->>'balanceMinor')::bigint;
    compared_at:=(ledger->>'asOf')::timestamptz;
    state_name:=case when kind_name<>'ledger' or compared is null or compared_at is distinct from moment
      or ledger->>'grade'='missing' then 'incompatible'
      when amount=compared then 'matched' else 'difference' end;
    if abs(amount::numeric-compared)>9007199254740991 then
      raise exception 'Comparison outside supported range' using errcode='22023';
    end if;
  end if;
  result:=jsonb_build_object('state',state_name,'match',match_row,'recordedMinor',compared,
    'recordedAt',compared_at,'differenceMinor',case when state_name in ('matched','difference') then amount-compared end);
  proof:=lemma_money.digest((p_doc-'proof')::text||result::text);
  if p_action='check' then return result||jsonb_build_object('proof',proof); end if;
  if p_doc->>'proof' is distinct from proof or p_action<>(case state_name
      when 'linked' then 'link' when 'note' then 'note' else 'save' end) then
    raise exception 'Check again before saving' using errcode='22023';
  end if;
  if state_name='created' then
    if not exists(select from public.money_categories c where c.user_id=uid and c.kind='expense'
        and c.id=(p_doc->>'categoryId')::uuid) then
      raise exception 'Choose a spending category' using errcode='22023';
    end if;
    entry:=gen_random_uuid();
    result:=public.money_command(jsonb_build_object('schemaVersion',1,'operationId',intent,
      'resource','money_entries','operation','create_manual','target',jsonb_build_object('id',entry),
      'expectedVersion',0,'patch',jsonb_strip_nulls(jsonb_build_object(
        'accountId',a.id,'valueOn',(moment at time zone zone)::date,'occurredAt',moment,'amountMinor',-amount,
        'currency','INR','categoryId',p_doc->>'categoryId','merchantText',p_doc->>'merchant','refText',ref))));
    if result->>'status' is distinct from 'applied' then
      raise exception 'Expense needs review' using errcode='22023';
    end if;
  elsif state_name='difference' then
    insert into public.money_review_items(user_id,kind,ref_id,label,detail,priority,metadata)
      values(uid,'reconcile_difference',intent,'Check screenshot balance',
        'A payment may still be pending. This check leaves the ledger unchanged.',10,
        jsonb_build_object('imageReview',true,'accountId',a.id,'differenceMinor',amount-compared,
          'recordedMinor',compared,'observedMinor',amount,'at',moment))
      returning id into check_id;
  end if;
  insert into lemma_money.image_reviews(user_id,id,account_id,kind,as_of,value_minor,recorded_minor,
    recorded_at,match_state,status,direction,source_hash,fingerprint,entry_id,review_id)
    values(uid,intent,a.id,kind_name,moment,amount,compared,compared_at,state_name,outcome,flow,image,
      lemma_money.digest(p_action||p_doc::text),entry,check_id) returning * into r;
  return lemma_money.image_receipt(r);
end $$;
revoke all on function public.money_image_review(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.money_image_review(text,jsonb) to authenticated;

create function public.money_image_export()
returns jsonb language sql security definer set search_path='' as $$
  select coalesce(jsonb_agg(lemma_money.image_receipt(r) order by r.as_of,r.id),'[]')
    from lemma_money.image_reviews r where r.user_id=lemma_life.first_party_owner()
$$;
revoke all on function public.money_image_export() from public,anon,authenticated,service_role;
grant execute on function public.money_image_export() to authenticated;

do $storage$
begin
  if to_regclass('storage.objects') is not null then
    create policy money_review_remove_image on storage.objects for delete to authenticated
      using(bucket_id='money-evidence' and name ~ '^[a-f0-9-]{36}/review/[a-f0-9-]{36}$'
        and split_part(name,'/',1)=(select auth.uid())::text and not (select public.money_has_oauth_client()));
  end if;
end $storage$;
