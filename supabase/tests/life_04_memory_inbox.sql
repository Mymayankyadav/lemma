begin;
insert into public.life_proposals(user_id,kind,title,payload) values
 (life_test.id('owner'),'note','Remember this','{"body":"Owner note"}'),
 (life_test.id('other'),'capture','Other capture','{"body":"Other owner note"}');
insert into public.memories(user_id,title,body) values
 (life_test.id('owner'),'Study','Completed a proof'),
 (life_test.id('other'),'Other study','Another person’s proof');
set local role authenticated;
select life_test.claim('owner');
select life_test.ok((select count(*) from public.inbox_items_v where domain in ('study','money')) = 2 and not exists (
 (select * from public.inbox_items_v where domain in ('study','money'))
 except
 (select * from life_test.original_inbox where user_id = life_test.id('owner'))
), 'study and money rows are unchanged in shape and value');
select life_test.ok((select count(*) from public.inbox_items_v where domain = 'life') = 1
  and exists(select 1 from public.inbox_items_v where domain = 'life' and item->>'title' = 'Remember this'
    and not (item ? 'user_id')),'owner Life row is appended without leaking other owners');
select life_test.ok((select count(*) from public.memories) = 1,'owner sees only their own memories');
select life_test.denies('update public.life_proposals set status=''approved''');
select life_test.claim('owner',true);
select life_test.ok((select count(*) from public.inbox_items_v where domain = 'life') = 0
  and (select count(*) from public.memories) = 0,'OAuth does not see Life rows');
rollback;
\echo OS-L8 compatible Inbox view and memory RLS passed
