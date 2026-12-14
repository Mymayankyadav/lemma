-- Runs only in the N303 disposable full-schema PostgreSQL fixture.
begin;
create table if not exists auth.sessions(id uuid primary key,user_id uuid references auth.users(id),
  oauth_client_id uuid,not_after timestamptz);
do $test$
declare
  u uuid:=gen_random_uuid();
  v uuid:=gen_random_uuid();
  sess uuid:=gen_random_uuid();
  source uuid:=gen_random_uuid();
  mail uuid:=gen_random_uuid();
  cap uuid:=gen_random_uuid();
  foreign_cap uuid:=gen_random_uuid();
  watch uuid:=gen_random_uuid();
  foreign_watch uuid:=gen_random_uuid();
  run1 uuid;
  run2 uuid;
  other_run uuid;
  tag_rule uuid;
  tag_owner uuid;
  tag_removed uuid;
  tag_ai uuid;
  leased jsonb;
  fresh jsonb;
  receipt jsonb;
  lease1 uuid;
  lease2 uuid;
  tags jsonb;
  claims jsonb;
begin
  insert into auth.users(id) values(u),(v);
  insert into auth.sessions(id,user_id) values(sess,u);
  insert into public.life_sources(user_id,id,kind,label,enabled) values(u,source,'gmail','Fixture Gmail',true);
  insert into public.life_activity_items(user_id,dedupe_key,source_id,kind,title,occurred_at,expires_at)
    values(u,'gmail:test-mail',source,'seminar','Fixture seminar',now()-interval '1 hour',now()+interval '1 day');
  insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,source_id,subject,snippet,received_at,expires_at)
    values(u,mail,'gmail:test-mail','gmail:test-mail',source,'Fixture seminar','Redacted snippet',now()-interval '1 hour',now()+interval '1 day');
  insert into lemma_life.sync_mail_metadata(user_id,message_id,sender) values(u,mail,'Fixture sender');
  insert into public.quick_captures(id,user_id,body) values(cap,u,'Capture text'),(foreign_cap,v,'Private other capture');
  insert into public.ai_watches(user_id,id,title,criteria) values(u,watch,'Seminars','Talks'),(v,foreign_watch,'Private','Private');
  set local role service_role;
  run1:=(public.ai_runs_start(u,'chatgpt','schedule')->>'run_id')::uuid;
  run2:=(public.ai_runs_start(u,'claude','schedule')->>'run_id')::uuid;
  other_run:=(public.ai_runs_start(v,'claude','schedule')->>'run_id')::uuid;
  reset role;
  select id into strict tag_rule from public.ai_tags where user_id=u and rule_kind='seminar';
  select id into strict tag_owner from public.ai_tags where user_id=u and rule_kind='deadline';
  select id into strict tag_removed from public.ai_tags where user_id=u and rule_kind='delivery';
  select id into strict tag_ai from public.ai_tags where user_id=u and rule_kind='order';
  update public.ai_tags set name='Renamed seminars' where user_id=u and id=tag_rule;
  claims:=jsonb_build_object('iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','role','authenticated',
    'aud','authenticated','is_anonymous',false,'sub',u,'session_id',sess);
  perform set_config('request.jwt.claims',claims::text,true);
  perform set_config('test.uid',u::text,true);
  set local role authenticated;
  perform set_config('lemma.source','chatgpt',true);
  perform set_config('lemma.tool','forged',true);
  perform set_config('lemma.summary','forged',true);
  if not public.ai_set_item_tag('mail:'||mail,tag_owner,true)
    or public.ai_set_item_tag('mail:'||mail,tag_removed,false) then
    raise exception 'Owner tag command did not record add/remove';
  end if;
  if current_setting('lemma.source',true)<>'app' or current_setting('lemma.tool',true)<>'ai_set_item_tag'
    or current_setting('lemma.summary',true)<>'Change owner item tag' then
    raise exception 'Untrusted provenance retained';
  end if;
  begin
    perform public.ai_set_item_tag('capture:'||foreign_cap,tag_owner,true);
    raise exception 'Cross-owner tag succeeded';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.ai_intake_next(u,run1,1,array['mail']);
    raise exception 'Browser could lease';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',(claims||jsonb_build_object('client_id',gen_random_uuid()))::text,true);
  begin
    perform public.ai_set_item_tag('mail:'||mail,tag_owner,false);
    raise exception 'OAuth could directly remove owner tag';
  exception when insufficient_privilege then null;
  end;
  reset role;
  set local role service_role;
  leased:=public.ai_intake_next(u,run1,1,array['mail','activity','capture']);
  if jsonb_array_length(leased)<>1 or leased->0->>'item_ref'<>'mail:'||mail
    or leased->0->>'provider_message_id'<>'test-mail' or leased->0->>'sender'<>'Fixture sender'
    or leased->0->>'snippet'<>'Redacted snippet'
    or not exists(select 1 from jsonb_array_elements(leased->0->'tags') t where t->>'tag_id'=tag_rule::text and t->>'source'='rule')
    or not exists(select 1 from jsonb_array_elements(leased->0->'tags') t where t->>'tag_id'=tag_owner::text and t->>'source'='owner')
    or exists(select 1 from jsonb_array_elements(leased->0->'tags') t where t->>'tag_id'=tag_removed::text) then
    raise exception 'Lease projection, renamed rule tag or owner tag incorrect: %',leased;
  end if;
  lease1:=(leased->0->>'lease_id')::uuid;
  if (leased->0->>'lease_until')::timestamptz not between clock_timestamp()+interval '14 minutes' and clock_timestamp()+interval '15 minutes' then
    raise exception 'Lease duration is not 15 minutes';
  end if;
  fresh:=public.ai_intake_next(u,run2,50,array['mail','capture','activity']);
  if jsonb_array_length(fresh)<>1 or fresh->0->>'item_ref'<>'capture:'||cap then
    raise exception 'Live lease duplicated or another owner exposed: %',fresh;
  end if;
  if public.ai_intake_next(u,run1,50,array['mail','capture','activity'])<>'[]'::jsonb then
    raise exception 'Another active lease or duplicate mail activity was returned';
  end if;
  if public.ai_intake_next(v,other_run,50,array['capture'])->0->>'item_ref'<>'capture:'||foreign_cap then
    raise exception 'Other owner did not get its own capture';
  end if;
  begin
    perform public.ai_intake_next(v,run1,1,array['mail']);
    raise exception 'Foreign run accepted';
  exception when no_data_found then null;
  end;
  reset role;
  update public.ai_item_state set lease_until=clock_timestamp()-interval '1 second' where user_id=u and item_ref='mail:'||mail;
  set local role service_role;
  fresh:=public.ai_intake_next(u,run2,1,array['mail']);
  lease2:=(fresh->0->>'lease_id')::uuid;
  if lease2 is null or lease2=lease1 then raise exception 'Expired lease not replaced'; end if;
  begin
    perform public.ai_intake_annotate(u,run1,lease1,'mail:'||mail,'[]','Stale','processed');
    raise exception 'Expired lease could annotate';
  exception when sqlstate '22023' then null;
  end;
  tags:=jsonb_build_array(jsonb_build_object('tag_id',tag_owner,'confidence',1),
    jsonb_build_object('tag_id',tag_removed,'confidence',1),
    jsonb_build_object('tag_id',tag_ai,'confidence',0.95,'rationale','Fixture rationale'));
  receipt:=public.ai_intake_annotate(u,run2,lease2,'mail:'||mail,tags,'Processed','processed');
  if receipt is null or receipt->>'state'<>'processed' or
    public.ai_intake_annotate(u,run2,lease2,'mail:'||mail,tags,'Processed','processed') is distinct from receipt then
    raise exception 'Annotation receipt or replay differs';
  end if;
  begin
    perform public.ai_intake_annotate(u,run2,lease2,'mail:'||mail,tags,'Changed','processed');
    raise exception 'Conflicting annotation replay accepted';
  exception when sqlstate '22023' then null;
  end;
  if public.ai_intake_next(u,run1,50,array['mail'])<>'[]'::jsonb then
    raise exception 'Processed mail leased again';
  end if;
  if public.ai_watches_update(u,run2,watch,'Found a talk',array['mail:'||mail],now()+interval '1 hour')->>'status'<>'Found a talk' then
    raise exception 'Watch status not returned';
  end if;
  begin
    perform public.ai_watches_update(u,run2,foreign_watch,'Foreign',array[]::text[],null);
    raise exception 'Other owner watch updated';
  exception when no_data_found then null;
  end;
  begin
    perform public.ai_watches_update(u,run2,watch,'Foreign link',array['capture:'||foreign_cap],null);
    raise exception 'Other owner watch link accepted';
  exception when sqlstate '22023' then null;
  end;
  reset role;
  if not exists(select 1 from public.ai_item_tags t where (t.user_id,t.item_ref,t.tag_id)=(u,'mail:'||mail,tag_owner) and t.source='owner' and not t.removed)
    or not exists(select 1 from public.ai_item_tags t where (t.user_id,t.item_ref,t.tag_id)=(u,'mail:'||mail,tag_removed) and t.source='owner' and t.removed)
    or not exists(select 1 from public.ai_item_tags t where (t.user_id,t.item_ref,t.tag_id)=(u,'mail:'||mail,tag_ai) and t.source='ai' and t.confidence=0.95) then
    raise exception 'AI annotation overwrote owner tag or failed to apply its own tag';
  end if;
  if not exists(select 1 from public.ai_watches where (user_id,id)=(u,watch) and status='Found a talk'
      and linked_item_refs=array['mail:'||mail] and last_checked_at is not null) then
    raise exception 'Watch not persisted';
  end if;
  perform set_config('request.jwt.claims',claims::text,true);
  set local role authenticated;
  perform public.ai_set_paused(true);
  reset role;
  set local role service_role;
  begin
    perform public.ai_intake_next(u,run1,1,array['mail']);
    raise exception 'Paused processing could lease';
  exception when sqlstate '22023' then null;
  end;
  reset role;
end
$test$;
rollback;
