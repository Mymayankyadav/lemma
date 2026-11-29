create function lemma_money.string_array(p jsonb,p_key text,p_limit integer) returns text[]
language plpgsql immutable set search_path = '' as $$
declare result text[];
begin
  if pg_catalog.jsonb_typeof(p->p_key) is distinct from 'array'
    or pg_catalog.jsonb_array_length(p->p_key) not between 1 and p_limit or exists(
      select 1 from pg_catalog.jsonb_array_elements(p->p_key) t(value) where pg_catalog.jsonb_typeof(t.value)<>'string'
    ) then raise exception '% must be a bounded text list',p_key using errcode='22023'; end if;
  select array_agg(distinct value order by value) into result from pg_catalog.jsonb_array_elements_text(p->p_key);
  return result;
end;
$$;
revoke all on function lemma_money.string_array(jsonb,text,integer) from public, anon, authenticated, service_role;

create function lemma_money.command_grant(p_owner uuid,p_op text,p_id uuid,p_expected integer,p jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  g public.money_grants%rowtype;
  changes jsonb;
  raw_token text;
  oauth_client text;
  days integer;
begin
  if p_op='create' then
    perform lemma_money.require_version(0,p_expected);
    perform lemma_money.only_keys(p,array['label','scopes','purposes','days','oauthClientId','preset'],'patch');
    days:=coalesce(lemma_money.minor(p,'days',false),7);
    oauth_client:=lemma_money.text_value(p,'oauthClientId',128);
    if days not between 1 and 30 or (select count(*) from public.money_grants
      where user_id=p_owner and revoked_at is null and expires_at>pg_catalog.now())>=12 then
      raise exception 'Choose 1 to 30 days and keep at most 12 active connections' using errcode='22023';
    end if;
    if oauth_client is null then
      raw_token:=lemma_money.digest(pg_catalog.gen_random_uuid()::text||pg_catalog.gen_random_uuid()::text||pg_catalog.gen_random_uuid()::text);
    elsif exists(select 1 from public.money_grants where user_id=p_owner and oauth_client_id=oauth_client
      and revoked_at is null and expires_at>pg_catalog.now()) then
      raise exception 'Revoke the existing OAuth connection first' using errcode='22023';
    end if;
    insert into public.money_grants(id,user_id,label,token_hash,oauth_client_id,scopes,purposes,expires_at)
    values(p_id,p_owner,coalesce(lemma_money.text_value(p,'label',120),lemma_money.text_value(p,'preset',120),'Money chat'),
      lemma_money.digest(raw_token),oauth_client,lemma_money.string_array(p,'scopes',8),lemma_money.string_array(p,'purposes',6),
      pg_catalog.now()+pg_catalog.make_interval(days=>days)) returning * into g;
    return pg_catalog.jsonb_build_object('changed',pg_catalog.jsonb_build_array(lemma_money.change('money_grants',g.id,g.version)),
      'result',pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object('token',raw_token,'expiresAt',g.expires_at,'grantId',g.id)));
  end if;
  perform lemma_money.only_keys(p,array[]::text[],'patch');
  if p_op='revoke_all' then
    with revoked as (
      update public.money_grants set revoked_at=pg_catalog.now(),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and revoked_at is null returning id,version
    )
    select coalesce(pg_catalog.jsonb_agg(lemma_money.change('money_grants',id,version)),'[]') into changes from revoked;
    if changes='[]'::jsonb then changes:=pg_catalog.jsonb_build_array(lemma_money.change('money_grants',p_id,0)); end if;
  else
    select * into g from public.money_grants where user_id=p_owner and id=p_id for update;
    perform lemma_money.require_version(g.version,p_expected);
    update public.money_grants set revoked_at=coalesce(revoked_at,pg_catalog.now()),version=version+1,updated_at=pg_catalog.now()
      where user_id=p_owner and id=p_id returning * into g;
    changes:=pg_catalog.jsonb_build_array(lemma_money.change('money_grants',g.id,g.version));
  end if;
  return pg_catalog.jsonb_build_object('changed',changes);
end;
$$;
revoke all on function lemma_money.command_grant(uuid,text,uuid,integer,jsonb) from public, anon, authenticated, service_role;
