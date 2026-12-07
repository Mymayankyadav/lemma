-- N239 creates its protected inverse action before restoring proposal snapshots.
-- OS-L29 also checks the completed inverse journal when an Undo link is written.
-- Preserve that completion check for links supplied on INSERT, after every
-- inverse row has been journalled, without changing the trusted early link.
create constraint trigger n239_reader_inserted_undo_guard
  after insert on public.actions
  deferrable initially deferred
  for each row when (new.undoes is not null)
  execute function public.reader_history_undo_guard();

-- Retain the existing inverse algorithm, signature, authorization and grants.
create or replace function public.undo_action(p_user uuid, p_no bigint, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 original public.actions%rowtype; c record; later text; inverse_no bigint;
 cols text; assignments text; extra text; changed integer; t text;
begin
 if p_user is null or (coalesce(current_setting('role',true),'') <> 'service_role'
     and auth.uid() is distinct from p_user) then
  raise exception 'Not authorized';
 end if;
 if exists(select 1 from public.actions where txid=txid_current()) then raise exception 'Undo must run in its own transaction'; end if;
 -- Block concurrent writers before checking conflicts and applying inverses.
 for t in select u.table_name from public.lemma_undo_tables u order by u.table_name loop
  execute format('lock table public.%I in share row exclusive mode',t);
 end loop;
 select * into original from public.actions where no=p_no and user_id=p_user for update;
 if not found then raise exception 'A% is not yours',p_no; end if;
 if original.undone_by is not null then raise exception 'A% is already undone (by A%)',p_no,original.undone_by; end if;
 select string_agg('A'||a.no, ', ' order by a.no desc) into later
 from public.actions a where a.user_id=p_user and a.no>p_no and a.undone_by is null
  and exists (select 1 from public.action_changes x join public.action_changes y
   on x.table_name=y.table_name and x.row_pk=y.row_pk
   where x.action_no=p_no and y.action_no=a.no);
 if later is not null then raise exception 'Undo % first',later; end if;
 perform set_config('lemma.source',case when current_setting('role',true)='service_role'
  then coalesce(nullif(current_setting('lemma.source',true),''),'app') else 'app' end,true);
 perform set_config('lemma.tool','undo',true);
 perform set_config('lemma.summary',left('undo A'||p_no||': '||coalesce(original.summary,''),200),true);
 -- Defer completion guards before the early inverse INSERT, including when
 -- the caller chose SET CONSTRAINTS ALL IMMEDIATE for its transaction.
 set constraints all deferred;
 insert into public.actions(user_id,txid,source,tool,summary,undoes)
 values(p_user,txid_current(),current_setting('lemma.source'),'undo',current_setting('lemma.summary'),p_no)
 returning no into inverse_no;
 for c in select * from public.action_changes where action_no=p_no order by seq desc loop
  if not exists (select 1 from public.lemma_undo_tables u where u.table_name=c.table_name) then
   raise exception 'Unrecognized journal table';
  end if;
  if c.op='insert' then
   execute format('delete from public.%I t where to_jsonb(t) @> $1 and t.user_id=$2',c.table_name) using c.row_pk,p_user;
  elsif c.op='delete' then
   select string_agg(format('%I',a.attname),',' order by a.attnum) into cols
   from pg_catalog.pg_attribute a where a.attrelid=format('public.%I',c.table_name)::regclass
    and a.attnum>0 and not a.attisdropped and a.attgenerated='';
   execute format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I,$1)',c.table_name,cols,cols,c.table_name) using c.old;
  else
   select string_agg(format('%1$I = r.%1$I',a.attname),',' order by a.attnum) into assignments
   from pg_catalog.pg_attribute a where a.attrelid=format('public.%I',c.table_name)::regclass
    and a.attnum>0 and not a.attisdropped and a.attgenerated='' and a.attidentity=''
    and c.old -> a.attname is distinct from c.new -> a.attname;
   if assignments is not null then
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I,$1) r where to_jsonb(t) @> $2 and t.user_id=$3',c.table_name,assignments,c.table_name) using c.old,c.row_pk,p_user;
   end if;
  end if;
 end loop;
 select count(*) into changed from public.action_changes where action_no=inverse_no;
 if changed=0 then raise exception 'Undo must run in its own transaction'; end if;
 select string_agg(table_name||' '||n, ', ') into extra from (
  select x.table_name,count(*) n from public.action_changes x
  where x.action_no=inverse_no and x.op='delete' and not exists (
   select 1 from public.action_changes y where y.action_no=p_no and y.table_name=x.table_name and y.row_pk=x.row_pk
  ) group by x.table_name) counts;
 if extra is not null and not p_force then raise exception 'Undo would also remove: %; undo those actions first or confirm',extra; end if;
 update public.actions set undone_by=inverse_no where no=p_no;
 if original.undoes is not null then update public.actions set undone_by=null where no=original.undoes and undone_by=p_no; end if;
 return jsonb_build_object('undone',p_no,'as',inverse_no,'changes',changed);
end $$;
