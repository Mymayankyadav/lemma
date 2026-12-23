import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';

export async function checkGuide({value,q,owner,client,actor,grant,service,browser,app}) {
  const attached = await browser('watch'), binding = await grant('life.watch'), request = uuid();
  await q('insert into lemma_life.browser_attachment_versions(user_id,session_id,version) values ($1,$2,1)',[owner,attached]);
  await q(`insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)
    values ($1,$2,$3,'life.watch',$4,1)`,[owner,attached,client,binding]);
  await q(`insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
    values ($1,$2,$3,$4,'life.watch','served')`,[owner,request,client,binding]);
  await q(`insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome,session_id)
    values ($1,$2,'browser_read','attach','done',$3)`,[owner,request,attached]);
  await q(`insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,
    calling_session,scope,grant_id,attachment_version,tool,operation,released_at)
    values ($1,$2,gen_random_uuid(),$3,$4,$5,'life.watch',$6,1,'browser_read','attach',clock_timestamp())`,
    [owner,request,attached,client,actor[2],binding]);
  const box = {element_id:'pm:opening',from:'lemma',title:'Opening',text:'Use the introduction',words:'Welcome'};
  const args = {steps:[{kind:'guide',boxes:[box]}]};
  const begin = (data=args,session=attached,key=uuid(),who=actor) =>
    value("select public.life_line_guide_begin($1,$2,$3,$4,$5,'act',$6,$7,20000) as value",[...who,key,session,data]);
  await assert.rejects(app(owner,()=>begin()),{code:'42501'});
  assert.equal((await service(()=>begin())).code,'refused');
  await q(`update public.settings set flags=flags || '{"lineLook":true}' where user_id=$1`,[owner]);
  assert.equal((await service(()=>begin(args,uuid()))).code,'denied');
  assert.equal((await service(()=>begin(args,attached,uuid(),[owner,actor[1],uuid(),actor[3]]))).code,'denied');
  for (const data of [{steps:[]},{steps:[...args.steps,{kind:'say',text:'continue'}]},
    ...[[],[box,box],[{...box,title:'Password'}],[{...box,press:true}],[{...box,from:'you'}]]
      .map(boxes => ({steps:[{kind:'guide',boxes}]}))]) {
    assert.equal((await service(()=>begin(data))).code,'refused');
  }
  const page = profile => q(`insert into public.life_browser_events(user_id,session_id,kind,payload)
    values ($1,$2,'page',jsonb_build_object('profile',$3::text))`,[owner,attached,profile]);
  await page('private');
  assert.equal((await service(()=>begin())).code,'refused');
  await page('personal');
  const key = uuid();
  const {command} = await service(()=>begin(args,attached,key));
  assert.deepEqual(command.args,args);
  assert.equal(command.device_id,(await value('select device_id as value from public.life_browser_sessions where id=$1',[attached])));
  assert.equal(command.protocol_version,1);
  assert.deepEqual(await q(`select kinds,guide_boxes,args from lemma_life.cobrowse_call_steps
    where user_id=$1 and request_key=$2`,[owner,key]),[{kinds:['say'],guide_boxes:1,args}]);
  assert.equal(await value('select steps_used as value from public.life_browser_sessions where id=$1',[attached]),1);
  await q('update public.life_browser_sessions set steps_used=step_budget where id=$1',[attached]);
  assert.equal((await service(()=>begin())).code,'budget_exceeded');
  await q('update public.life_browser_sessions set ended_at=now(),end_reason=\'done\' where id=$1',[attached]);
  assert.equal((await service(()=>begin())).code,'denied');
  console.log('PASS guide view-only authority, private refusal, literal device command and budgets');
}
