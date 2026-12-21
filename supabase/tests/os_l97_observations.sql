do $checks$
begin
  if not (select relrowsecurity from pg_class where oid='lemma_money.image_reviews'::regclass)
    or has_table_privilege('authenticated','lemma_money.image_reviews','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('anon','lemma_money.image_reviews','INSERT,UPDATE,DELETE,TRUNCATE')
    or has_function_privilege('anon','public.money_image_review(text,jsonb)','EXECUTE')
    or has_function_privilege('anon','public.money_image_export()','EXECUTE')
    or has_function_privilege('service_role','public.money_image_review(text,jsonb)','EXECUTE')
  then raise exception 'Unexpected image review access'; end if;
end $checks$;
