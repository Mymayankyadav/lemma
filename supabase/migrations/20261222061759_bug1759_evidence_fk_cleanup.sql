-- BUG1759: FK ON DELETE SET NULL is referential cleanup, not an edit of learning evidence.
-- Keep the same signature, invoker security, empty search_path and existing EXECUTE ACL.
create or replace function public.evidence_append_only() returns trigger
language plpgsql security invoker set search_path='' as $only$
declare
  old_fact jsonb := pg_catalog.to_jsonb(old)-array['voided_at','superseded_by','version','updated_at','updated_source'];
  new_fact jsonb := pg_catalog.to_jsonb(new)-array['voided_at','superseded_by','version','updated_at','updated_source'];
begin
  if new_fact is not distinct from old_fact then
    return new;
  end if;

  -- A referential action invokes the child UPDATE trigger from the parent
  -- DELETE trigger. Depth is necessary, but not sufficient: allow only a
  -- non-null -> null link whose exact referenced parent has disappeared.
  -- All remaining fields must still compare equal. No caller-set marker,
  -- broad nested-trigger bypass, or change to the foreign keys is needed.
  if pg_catalog.pg_trigger_depth()>1 then
    if old.session_id is not null and new.session_id is null
      and not exists(select 1 from public.sessions s
                     where s.user_id=old.user_id and s.id=old.session_id) then
      old_fact:=old_fact-'session_id';
      new_fact:=new_fact-'session_id';
    end if;
    if old.session_event_id is not null and new.session_event_id is null
      and not exists(select 1 from public.session_events e where e.id=old.session_event_id) then
      old_fact:=old_fact-'session_event_id';
      new_fact:=new_fact-'session_event_id';
    end if;
    if old.checkpoint_id is not null and new.checkpoint_id is null
      and not exists(select 1 from public.checkpoints c
                     where c.user_id=old.user_id and c.id=old.checkpoint_id) then
      old_fact:=old_fact-'checkpoint_id';
      new_fact:=new_fact-'checkpoint_id';
    end if;
    if old.concept_id is not null and new.concept_id is null
      and not exists(select 1 from public.concepts c
                     where c.user_id=old.user_id and c.id=old.concept_id) then
      old_fact:=old_fact-'concept_id';
      new_fact:=new_fact-'concept_id';
    end if;
    if old.item_id is not null and new.item_id is null
      and not exists(select 1 from public.items i
                     where i.user_id=old.user_id and i.id=old.item_id) then
      old_fact:=old_fact-'item_id';
      new_fact:=new_fact-'item_id';
    end if;
    if new_fact is not distinct from old_fact then
      return new;
    end if;
  end if;

  raise exception 'Evidence is append-only; void or supersede it instead';
end
$only$;
