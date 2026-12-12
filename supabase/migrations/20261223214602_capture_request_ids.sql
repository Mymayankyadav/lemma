-- Retain only request IDs, never capture text or attachments, for the account
-- lifetime. A live replay still follows the existing capture writer's receipt.
set search_path = lemma_life;
create table capture_request_ids (
  user_id uuid not null references auth.users(id) on delete cascade,
  capture_path text not null check (capture_path in ('quick','shortcut')),
  request_id uuid not null,
  primary key (user_id,capture_path,request_id)
);
revoke all on capture_request_ids from public,anon,authenticated,service_role;
reset search_path;

create function lemma_life.remember_capture_request_id() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    -- AFTER INSERT runs only after the capture PK has arbitrated concurrent
    -- saves and discards. A normal retry of a live capture skips this trigger.
    insert into lemma_life.capture_request_ids(user_id,capture_path,request_id)
      values(new.user_id,tg_argv[0],new.id);
  elsif exists(select from auth.users where id=old.user_id) then
    -- Remember pre-migration live captures when they are discarded too.
    -- Auth deletion removes all markers through the owner foreign key.
    insert into lemma_life.capture_request_ids(user_id,capture_path,request_id)
      values(old.user_id,tg_argv[0],old.id) on conflict do nothing;
  end if;
  return null;
end
$$;
revoke all on function lemma_life.remember_capture_request_id() from public,anon,authenticated,service_role;

create trigger quick_capture_request_id after insert or delete on public.quick_captures
  for each row execute function lemma_life.remember_capture_request_id('quick');
create trigger shortcut_capture_request_id_insert after insert on public.life_proposals
  for each row when(new.kind='capture') execute function lemma_life.remember_capture_request_id('shortcut');
create trigger shortcut_capture_request_id_delete after delete on public.life_proposals
  for each row when(old.kind='capture') execute function lemma_life.remember_capture_request_id('shortcut');
