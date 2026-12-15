-- A terminal review run keeps the exact card and optional grade it used.
-- Keep retired faces on a deleted snapshot of the old wording and ordinal map.
alter table public.notes add column variant_history_for uuid
  check (variant_history_for is null or (variant_history_for <> id and status='deleted')),
  add constraint note_variant_history_owner_fk foreign key(user_id,variant_history_for)
  references public.notes(user_id,id) deferrable initially immediate;
create index note_variant_history_source on public.notes(user_id,variant_history_for)
  where variant_history_for is not null;

create function public.lemma_preserve_review_variants() returns trigger
language plpgsql security invoker set search_path='' as $retire$
declare keep_ords int[]; retiring uuid[]; archive_id uuid;
begin
 if old.variant_history_for is not null or
    (old.type=new.type and (new.type<>'cloze' or old.front=new.front)) then return new; end if;
 if new.type='reverse' then keep_ords:=array[1,2];
 elsif new.type='cloze' then
   select array_agg(distinct (m[1])::int) into keep_ords
   from regexp_matches(new.front,'\{\{c([1-9][0-9]*)::','g') m;
 end if;
 keep_ords:=coalesce(keep_ords,array[1]);
 select array_agg(c.id) into retiring from (
   select card.id from public.cards card where card.user_id=old.user_id and card.note_id=old.id
     and not(card.ord=any(keep_ords)) and exists (
       select from public.review_run_items item where item.user_id=old.user_id and item.card_id=card.id)
   order by card.id for update of card
 ) c;
 if retiring is null then return new; end if;
 if exists(select from public.review_run_items item join public.review_runs r
     on r.id=item.run_id and r.user_id=item.user_id where item.user_id=old.user_id
     and item.card_id=any(retiring) and r.status in ('running','paused') and item.state='pending') then
   raise exception 'Finish or abandon the active review run before removing this card variant';
 end if;
 insert into public.notes(user_id,project_id,checkpoint_id,session_id,concept_id,kind,type,front,back,
   source_id,page_label,tags,status,origin,variant_history_for)
 values(old.user_id,old.project_id,old.checkpoint_id,old.session_id,old.concept_id,old.kind,old.type,old.front,
   old.back,old.source_id,old.page_label,old.tags,'deleted',old.origin,old.id) returning id into archive_id;
 update public.cards set note_id=archive_id where user_id=old.user_id and id=any(retiring);
 return new;
end $retire$;
revoke all on function public.lemma_preserve_review_variants() from public,anon,authenticated;
create trigger preserve_historical_review_variants before update of type,front on public.notes
for each row execute function public.lemma_preserve_review_variants();
