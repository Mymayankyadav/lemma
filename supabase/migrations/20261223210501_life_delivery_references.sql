-- BUG2105: keep complete grouped tracking identities and recognize explicit
-- courier completion. Signatures, owner checks and existing grants are unchanged.
create or replace function lemma_life.delivery_tracking_reference(p_subject text,p_snippet text)
returns text language sql immutable set search_path = '' as $$
  with grammar as (
    -- The split references use numeric triplets, with an optional hyphenated
    -- prefix. Do not extend a complete token with arbitrary counts or dates.
    select '(?:[a-z0-9][a-z0-9-]*-)?[0-9]{3}' as grouped_head,
      '(?:-[a-z]|[./:][0-9]|[[:blank:]]+(?:box(?:es)?|cartons?|crates?|pallets?|packages?|parcels?|items?|pieces?|units?|shipments?|sets?|bags?|bottles?|cases?|containers?|g|kg|mg|grams?|kilograms?|lbs?|oz|ounces?|pounds?|ml|litres?|liters?|cm|mm|meters?|metres?|days?|hours?|weeks?)\M)' as quantity_tail
  ), patterns as (
    -- An explicit unit marks a quantity even when it contains three digits.
    -- Other following words can describe the ID and must not discard its tail.
    select grouped_head, '[[:blank:]]+[0-9]{3}(?![0-9]|' || quantity_tail || ')' as grouped_tail
    from grammar
  ), references_found as (
    select pg_catalog.lower(pg_catalog.regexp_replace(match.parts[1],'[[:blank:]]+','','g') collate pg_catalog."C") as reference
    from (values (p_subject,240),(p_snippet,200)) as field(value,max_length)
    cross join patterns
    cross join lateral pg_catalog.regexp_matches(field.value,
      '\mtracking(?:[[:blank:]]+(?:number|no\.?|id|code|reference|ref\.?))?'
        || '(?:[[:blank:]]*[:=#][[:blank:]]*|[[:blank:]]+is[[:blank:]]+|[[:blank:]]+)'
        -- A status word followed by a date is not a labelled tracking token.
        || '(?=[a-z0-9-]*[0-9])('
        || patterns.grouped_head || '(?:' || patterns.grouped_tail || ')+(?!' || patterns.grouped_tail || ')'
        -- Retain an intact token before prose; never fall back to a shared
        -- prefix of a complete or malformed numeric triplet.
        || '|(?!' || patterns.grouped_head || patterns.grouped_tail || ')[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)'
        || '(?![.:]?[[:space:]]*\[)'
        || '($|[[:space:],;!?()]|[.:](?![a-z0-9]))',
      'gi') as match(parts)
    -- At the field limit an explicit delimiter proves the token survived.
    where match.parts[2] <> '' or char_length(field.value) < field.max_length
  ), complete_references as (
    select reference from references_found
    where char_length(reference) between 5 and 40
      and reference ~ '[0-9]'
      and (reference ~ '[a-z]' or reference ~ '^[0-9]{6,}$' or reference ~ '^[0-9]{3}(?:-[0-9]{3})+$')
  )
  select case when min(reference) = max(reference) then min(reference) end from complete_references
$$;

create or replace function lemma_life.delivery_complete(p_title text,p_summary text)
returns boolean language sql immutable set search_path = '' as $$
  select exists(select 1 from (values(p_title),(p_summary)) as lines(content)
    cross join lateral pg_catalog.regexp_split_to_table(lines.content,'(?<=[.!?·])[[:space:]]+') as sentence(content)
    where sentence.content ~* '\mdelivered(?:[.!·,:]|[[:space:]]*$|[[:space:]]+(?:to|at|on|today|yesterday|and|via)\M)'
      and sentence.content !~* '\m(?:will|would|should|could|can|cannot|may|might|must|not|never|if|when|until|once|before|after|expected|estimated|scheduled|due|unable|failed|being|to[[:space:]]+be)\M.*\mdelivered\M'
      and sentence.content !~* '\m(?:isn|aren|wasn|weren|hasn|haven|hadn|won|wouldn|shouldn|couldn|mustn|needn|don|doesn|didn)[''’]t\M.*\mdelivered\M'
      and sentence.content !~ '\?[[:space:]]*$')
$$;
