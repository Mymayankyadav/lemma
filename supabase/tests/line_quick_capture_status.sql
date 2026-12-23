begin;
create function pg_temp.expect(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'assertion: %',label; end if; end $$;
create function pg_temp.change(target uuid,version integer,op text) returns jsonb language sql as $$
 select jsonb_build_object('schemaVersion',1,'resource','quick_captures','operation','status',
   'operationId',gen_random_uuid(),'target',jsonb_build_object('id',target),'expectedVersion',version,
   'patch',jsonb_build_object('change',op)) $$;
do $seed$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  sa uuid:=gen_random_uuid(); sb uuid:=gen_random_uuid(); sc uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  note uuid:=gen_random_uuid(); file uuid:=gen_random_uuid(); old uuid:=gen_random_uuid(); other_file uuid:=gen_random_uuid();
  completed uuid:=gen_random_uuid(); reopened uuid:=gen_random_uuid(); recent uuid:=gen_random_uuid();
  claims jsonb:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','aud','authenticated','role','authenticated','is_anonymous',false);
begin
  insert into auth.users(id) values(a),(b);
  insert into auth.sessions(id,user_id) values(sa,a),(sb,b);
  insert into auth.sessions(id,user_id,oauth_client_id) values(sc,a,c);
  perform set_config('fixture.owner',(claims||jsonb_build_object('sub',a,'session_id',sa))::text,true);
  perform set_config('fixture.other',(claims||jsonb_build_object('sub',b,'session_id',sb))::text,true);
  perform set_config('fixture.assistant',(claims||jsonb_build_object('sub',a,'session_id',sc,'client_id',c))::text,true);
  insert into public.quick_captures(id,user_id,body,attachments) values
    (note,a,'A diagram',jsonb_build_array(jsonb_build_object('id',file,'name','notes.jpg'))),
    (old,a,'Older',jsonb_build_array(jsonb_build_object('id',other_file,'name','old.pdf')));
  update public.quick_captures set status='dismissed',version=2,resolved_at=now()-interval '31 days' where id=old;
  insert into public.quick_capture_files(file_id,user_id,capture_id) values(file,a,note),(other_file,a,old);
  insert into public.quick_captures(id,user_id,body,status,version,resolved_at) values
    (completed,a,'Done','done',2,now()-interval '35 days'),
    (reopened,a,'Open again','dismissed',2,now()-interval '31 days'),
    (recent,a,'Recent','dismissed',2,now()-interval '29 days');
  perform set_config('fixture.note',note::text,true);
  perform set_config('fixture.old',old::text,true);
  perform set_config('fixture.done',completed::text,true);
  perform set_config('fixture.reopened',reopened::text,true);
  perform set_config('fixture.recent',recent::text,true);
end $seed$;
set local role authenticated;
do $checks$
declare
  note uuid:=current_setting('fixture.note')::uuid;
  old uuid:=current_setting('fixture.old')::uuid;
  completed uuid:=current_setting('fixture.done')::uuid;
  reopened uuid:=current_setting('fixture.reopened')::uuid;
  recent uuid:=current_setting('fixture.recent')::uuid;
  p jsonb:=pg_temp.change(note,1,'dismiss');
  undo jsonb:=pg_temp.change(note,2,'reopen');
  keep_fresh jsonb:=pg_temp.change(recent,2,'purge');
  clean jsonb:=pg_temp.change(old,2,'purge');
  reply jsonb;
  act text;
begin
  perform pg_temp.expect(not has_function_privilege('anon','public.quick_capture_status(jsonb)','execute')
    and not has_function_privilege('service_role','public.quick_capture_status(jsonb)','execute')
    and not has_table_privilege('authenticated','public.quick_captures','UPDATE,DELETE'),'one owner command only');
  perform set_config('request.jwt.claims',current_setting('fixture.assistant'),true);
  begin perform public.quick_capture_status(p); raise exception 'assistant wrote a note';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',current_setting('fixture.other'),true);
  begin perform public.quick_capture_status(p); raise exception 'other owner changed a note';
  exception when no_data_found then null; end;
  perform set_config('request.jwt.claims',current_setting('fixture.owner'),true);
  begin perform public.quick_capture_status(p||'{"extra":1}'); raise exception 'extra field accepted';
  exception when invalid_parameter_value then null; end;
  perform pg_temp.expect(public.quick_capture_status(pg_temp.change(note,4,'dismiss'))->>'status'='conflict','wrong version');
  reply:=public.quick_capture_status(p);
  perform pg_temp.expect(reply#>>'{record,status}'='dismissed' and reply#>>'{record,version}'='2'
    and reply#>>'{record,resolvedAt}' is not null and not (reply->'record' ? 'body'),'dismissal receipt');
  perform pg_temp.expect(public.quick_capture_status(p)=reply,'cut reply');
  perform pg_temp.expect(public.quick_capture_status(p||'{"expectedVersion":2}')->>'status'='conflict','operation changed');
  perform pg_temp.expect((select count(*)=1 from public.quick_capture_files where capture_id=note and state='active'),'file retained');
  perform pg_temp.expect(public.quick_capture_status(pg_temp.change(note,2,'purge'))->>'status'='kept','fresh capture kept');
  reply:=public.quick_capture_status(undo);
  perform pg_temp.expect(reply#>>'{record,status}'='open' and reply#>>'{record,version}'='3'
    and reply#>'{record,resolvedAt}'='null','Undo reopens');
  perform pg_temp.expect(public.quick_capture_status(undo)=reply,'Undo twice');
  perform public.quick_capture_status(p);
  perform pg_temp.expect((select status='open' and body='A diagram' and attachments->0->>'name'='notes.jpg'
    and version=3 from public.quick_captures where id=note),'replay after Undo preserved content');
  perform public.quick_capture_status(pg_temp.change(note,3,'dismiss'));
  perform pg_temp.expect(public.quick_capture_status(pg_temp.change(note,2,'reopen'))->>'status'='conflict','stale Undo');
  foreach act in array array['reopen','purge','dismiss'] loop
    perform pg_temp.expect(public.quick_capture_status(pg_temp.change(completed,2,act))->>'status'='conflict','done protected');
  end loop;
  perform public.quick_capture_status(pg_temp.change(reopened,2,'reopen'));
  perform pg_temp.expect(public.quick_capture_status(pg_temp.change(reopened,2,'purge'))->>'status'='conflict','stale purge');
  perform pg_temp.expect(public.quick_capture_status(keep_fresh)->>'status'='kept','less than thirty days');
  perform pg_temp.expect(public.quick_capture_status(keep_fresh||'{"expectedVersion":1}')->>'status'='conflict','kept receipt bound');
  reply:=public.quick_capture_status(clean);
  perform pg_temp.expect(reply->>'removed'='true' and jsonb_array_length(reply->'files')=1,'expired attachment cleanup');
  perform pg_temp.expect(public.quick_capture_status(clean)=reply,'cleanup lost reply');
  perform pg_temp.expect(not exists(select from public.quick_captures where id=old)
    and exists(select from public.quick_captures where id=reopened and status='open'),'removed only old dismissal');
  perform pg_temp.expect((select count(*)=1 from public.quick_capture_files where state='removing' and capture_id is null),'existing pending files path');
end $checks$;
reset role;
rollback;
