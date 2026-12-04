create function lemma_money.saved_route_leg_valid(p jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
begin
  if pg_catalog.jsonb_typeof(p) is distinct from 'object' then return false; end if;
  case p->>'type'
    when 'wait' then
      perform lemma_money.only_keys(p,array['type','headway','empirical'],'saved route leg');
      if p ? 'empirical' and (pg_catalog.jsonb_typeof(p->'empirical') is distinct from 'array'
        or pg_catalog.jsonb_array_length(p->'empirical') not between 1 and 120
        or exists(select 1 from pg_catalog.jsonb_array_elements(p->'empirical') sample(value)
          where pg_catalog.jsonb_typeof(sample.value) is distinct from 'number'
            or (sample.value#>>'{}')::numeric not between 0 and 180)) then
        return false;
      end if;
      return pg_catalog.jsonb_typeof(p->'headway')='number' and (p->>'headway')::numeric between 0 and 180;
    when 'walk','ride' then
      perform lemma_money.only_keys(p,array['type','mean','sd','delayProbability','delayMean'],'saved route leg');
      return pg_catalog.jsonb_typeof(p->'mean')='number' and (p->>'mean')::numeric between 0 and 360
        and pg_catalog.jsonb_typeof(p->'sd')='number' and (p->>'sd')::numeric between 0 and 120
        and (not (p ? 'delayProbability') or pg_catalog.jsonb_typeof(p->'delayProbability')='number'
          and (p->>'delayProbability')::numeric between 0 and 1)
        and (not (p ? 'delayMean') or pg_catalog.jsonb_typeof(p->'delayMean')='number'
          and (p->>'delayMean')::numeric between 0 and 240);
    when 'pickup','drive' then
      perform lemma_money.only_keys(p,array['type','median','logSd'],'saved route leg');
      return pg_catalog.jsonb_typeof(p->'median')='number' and (p->>'median')::numeric between 0 and 360
        and pg_catalog.jsonb_typeof(p->'logSd')='number' and (p->>'logSd')::numeric between 0 and 2;
    else return false;
  end case;
end;
$$;
revoke all on function lemma_money.saved_route_leg_valid(jsonb) from public, anon, authenticated, service_role;

