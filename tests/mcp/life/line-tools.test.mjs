import assert from 'node:assert/strict';
import test from 'node:test';
import commands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import {serveLife} from '../../../supabase/functions/mcp/life-profile.ts';
import {callLine} from '../../../supabase/functions/mcp/line-tools.ts';
import {callResearch} from '../../../supabase/functions/mcp/research.ts';
import {relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';
import {phoneBrowserArgs,validDeviceCommand} from '../../../supabase/functions/mcp/browser-wire.ts';
import {owner,client,authSession,session,device} from './cobrowse-fixture.mjs';

const caller = {owner,client,session:authSession,expiresAt:Math.floor(Date.now()/1000)+300};
const key = '50000000-0000-4000-8000-000000000005', signal = new AbortController().signal;
const box = {element_id:'pm:1',from:'lemma',title:'Introduction',text:'First line',words:'Welcome'};
const guide = {kind:'guide',boxes:[box]};
const progress = {step:1,total:4,title:'Your course',line:'Open the introduction'};
const source = {task_ref:'lineTask',generation:1,version:'lineVersion',page:1,line:'Opening line'};
const finding = {line:'First edition',confidence:'own_page'};
const research = {op:'add_source',run_id:session,data:{url:'https://example.org/source',finding}};

function gateway({line,drive=true,v3=true}) {
  const issuer = 'https://example.invalid/auth/v1',resource = 'https://example.invalid/mcp/life',calls = [];
  const profile = {
    enabled:true,issuer,resource,
    verify:async () => ({sub:owner,client_id:client,session_id:authSession,iss:issuer,
      role:'authenticated',aud:'authenticated',is_anonymous:false,exp:caller.expiresAt}),
    registered:async()=>true,researchEnabled:async()=>true,aiIntakeEnabled:async()=>true,
    widgetProposalsEnabled:async()=>true,workflowHostsEnabled:async()=>true,
    browserV3Enabled:async()=>v3,driveTasksEnabled:async()=>drive,lineEnabled:async()=>line,
    admit:async (_caller,_key,_operation,valid)=>valid?'allowed':'invalid_arguments',
    call:async (_caller,_key,name,args)=>{calls.push({name,args});return {value:{}};},
  };
  async function request(method,params) {
    const version = '2026-07-28';
    const response = await serveLife(new Request(resource,{method:'POST',headers:{
      Authorization:'Bearer a.b.c','Content-Type':'application/json','MCP-Protocol-Version':version,
      'Mcp-Method':method,'Mcp-Name':params.name ?? '',
    },body:JSON.stringify({jsonrpc:'2.0',id:session,method,params:{...params,_meta:{
      'io.modelcontextprotocol/protocolVersion':version,'io.modelcontextprotocol/clientCapabilities':{},
    }}})}),profile);
    const text = await response.text();
    if (method === 'tools/list') {
      assert.equal(response.status,200,text);
      const bytes = Buffer.byteLength(text);
      assert.ok(bytes <= 8000, `page ${params.cursor || 'first'} is ${bytes} bytes`);
    }
    return JSON.parse(text).result;
  }
  return {calls,request,invoke:(name,args)=>request('tools/call',{name,arguments:args})};
}

test('every flag combination retains bounded, nonempty catalogue pages and current tool visibility',async()=>{
  for (const line of [false,true]) for (const drive of [false,true]) for (const v3 of [false,true]) {
    const {request} = gateway({line,drive,v3});
    const tools = [];
    let cursor;
    do {
      const page = await request('tools/list',{cursor});
      assert.ok(page.tools.length>0);
      tools.push(...page.tools);
      cursor = page.nextCursor;
      assert.ok(tools.length<100);
    } while (cursor);
    assert.equal(new Set(tools.map(t=>t.name)).size,tools.length);
    assert.equal(tools.some(t=>t.name==='drive_add_source_line'),line && drive);
    assert.equal(tools.some(t=>t.name==='point'),line);
    assert.equal(tools.some(t=>t.name==='private_answer'),line);
    const act = tools.find(t=>t.name==='browser_act');
    assert.equal(act.description.includes('Never give words for a password, a code or a card.'),line);
    for (const field of ['guide','boxes','progress']) assert.equal(JSON.stringify(act.inputSchema).includes(field),line);
  }
});

test('the gateway admits the new forms only on enabled accounts and rejects unknown targets',async()=>{
  for (const line of [true,false]) {
    const {calls,invoke} = gateway({line});
    await invoke('browser_act',{session,steps:[{click:'e1'}]});
    await invoke('research',{...research,data:{url:research.data.url}});
    assert.equal(calls.length,2);
    await invoke('point',{button:'web'});
    await invoke('drive_add_source_line',source);
    await invoke('research',research);
    await invoke('browser_act',{session,steps:[guide]});
    await invoke('browser_act',{session,steps:[{click:'e1',progress}]});
    await invoke('browser_act',{session,steps:[{back:true,progress}]});
    assert.deepEqual(calls.slice(2).map(c=>c.name),line?
      ['point','drive_add_source_line','research','browser_act','browser_act','browser_act']:[]);
    const count = calls.length;
    await invoke('point',{button:'web .other'});
    await invoke('point',{button:'life',click:true});
    await invoke('research',{...research,data:{...research.data,finding:{...finding,line:'  '}}});
    await invoke('drive_add_source_line',{...source,version:'../outside'});
    assert.equal(calls.length,count);
  }
});

test('progress is preserved in both command protocols and cannot wrap a secure fill or view',()=>{
  for (const [step,expected] of [[{click:'e1'},{kind:'click',target_ref:'e1'}],[{back:true},{kind:'back'}]]) {
    assert.deepEqual(phoneBrowserArgs('act',{steps:[{...step,progress}]}).steps,[{...expected,progress}]);
    for (const bad of [{step:5},{step:0},{total:61},{title:'   '},{line:'https://example.org'}]) {
      assert.equal(phoneBrowserArgs('act',{steps:[{...step,progress:{...progress,...bad}}]}),null);
    }
  }
  for (const step of [guide,{secure_fill:{kind:'code',ref:'e1'}}])
    assert.equal(phoneBrowserArgs('act',{steps:[{...step,progress}]}),null);
});

test('guide rejects extra actions, ambiguous targets, sensitive words and credential links',()=>{
  for (const steps of [[guide,{click:'e1'}],[guide,{kind:'say',text:'go'}],[{...guide,boxes:[box,box]}],
    ...[{title:'Password'},{title:'Card number'},{words:'\u202ehidden'},{from:'you'},{text:'http://bad.example'},
      {link:{label:'Source',url:'https://user:pass@example.org'}}].map(changes=>[{...guide,boxes:[{...box,...changes}]}])])
    assert.equal(phoneBrowserArgs('act',{session,steps}),null);
});

test('a guide stays literal on the view relay and a phone refusal is terminal',async()=>{
  const command = {...commands.valid.find(c=>c.kind==='act'),device_id:device,session_id:session,correlation_id:key,args:{steps:[guide]}};
  assert.equal(validDeviceCommand(command),true);
  const seen = [];
  const db = {async rpc(name,args) {
    seen.push(name);
    if (name==='life_line_guide_begin') {
      assert.deepEqual(args.p_args,command.args);
      return {data:{command},error:null};
    }
    if (name==='life_cobrowse_poll') return {data:{state:'result',result:{
      protocol_version:1,command_id:command.command_id,completed_at:command.issued_at,outcome:'refused',
      payload:{kind:'steps',results:[{step_index:0,outcome:'refused',code:'secure_field'}]},
    }},error:null};
    assert.equal(name,'life_cobrowse_release');
    assert.equal(args.p_valid,true);
    return {data:{code:'refused'},error:null};
  }};
  const result = await relayBrowser(db,caller,key,'browser_act',{session,steps:[guide]},signal);
  assert.equal(result.code,'refused');
  assert.deepEqual(seen,['life_line_guide_begin','life_cobrowse_poll','life_cobrowse_release']);
});

test('point discloses only acceptance and cited lines need live workspace membership and a final receipt',async()=>{
  const db = {async rpc(name,args) {
    assert.equal(name,'life_line_point');
    assert.equal(args.p_button,'web');
    assert.equal(args.p_auth_session,authSession);
    return {data:{ok:true,private:'not returned'},error:null};
  }};
  assert.deepEqual(await callLine(db,caller,key,'point',{button:'web'},signal),{value:{pointed:true}});
  for (const [role,finish,offered] of [['main',true,true],['workspace',true,true],['worker',true,false],['main',false,true]]) {
    const seen = [];
    const drive = {async rpc(name,args) {
      seen.push(name);
      if (name==='drive_task_member') return {data:{kind:'participant',ref:'lineParticipant',task:source.task_ref,
        role,display_name:'Helper',state:'active',epoch:3,joined:new Date().toISOString(),host_capabilities:[]}};
      assert.equal(args.p_request_key,key);
      if (name==='drive_add_source_line') {
        assert.equal(args.p_epoch,3);
        assert.equal(args.p_version,source.version);
        assert.equal(args.p_generation,source.generation);
        return {data:2};
      }
      assert.equal(name,'drive_chat_finish');
      assert.equal(args.p_outcome,offered?'done':'denied');
      return {data:finish};
    }};
    assert.deepEqual(await callLine(drive,caller,key,'drive_add_source_line',source,signal),
      offered&&finish?{value:{position:2}}:{code:'denied'});
    assert.deepEqual(seen,['drive_task_member',...(offered?['drive_add_source_line']:[]),'drive_chat_finish']);
  }
});

test('finding is optional, stays out of the public lookup, and travels only with the locked add-source receipt',async()=>{
  for (const withFinding of [false,true]) {
    const final = [];
    const db = {async rpc(name,{p_operation:op,p_args:args}) {
      if (op!=='add_source') {
        assert.equal(name,'life_research_mcp');
        assert.ok(!('finding' in args));
        return {data:{ok:true,reservation:{id:key,url:args.url,deadline_at:new Date(Date.now()+30_000).toISOString()}}};
      }
      final.push(name);
      assert.deepEqual(args.finding,withFinding?finding:undefined);
      return {data:{ok:true,source:{id:key,status:args.status}}};
    }};
    const response = await callResearch(db,caller,key,withFinding?research:{...research,data:{url:research.data.url}},
      signal,{resolve:async()=>['93.184.216.34'],request:async()=>({status:200,mime:'text/html',body:'<p>First edition.</p>'})});
    assert.deepEqual(final,[withFinding?'life_research_finding':'life_research_mcp']);
    assert.equal(response.value.source.status,'read');
  }
});

test('Private answers use only a claimed Private code, cursor and short text',async()=>{
  const request={code:'IAB-AAA',since:'9026-12-08T10:00:00.123456Z',text:'One reply.'};
  const on=gateway({line:true}),off=gateway({line:false});
  for(const invalid of [{...request,code:'AAB-AAA'},{...request,since:null},{...request,text:'  '},
      {...request,text:'a'.repeat(4001)},{...request,session},{...request,call_id:session}])
    await on.invoke('private_answer',invalid);
  await off.invoke('private_answer',request);
  assert.equal(on.calls.length,0);
  assert.equal(off.calls.length,0);
  await on.invoke('private_answer',request);
  assert.deepEqual(on.calls,[{name:'private_answer',args:request}]);
  for(const receipt of [{answered:true},{code:'refused'},{answered:true,unexpected:'ignored'}]){
    const calls=[];
    const db={rpc:async(name,p)=>{calls.push({name,p});return {data:receipt,error:null};}};
    const result=await callLine(db,caller,key,'private_answer',request,signal);
    assert.equal(calls.length,1);
    assert.equal(calls[0].name,'private_companion_answer');
    assert.equal(calls[0].p.p_auth_session,authSession);
    assert.equal(calls[0].p.p_code,request.code);
    assert.equal(calls[0].p.p_since,request.since);
    assert.deepEqual(result,receipt.answered && !receipt.unexpected?{value:{answered:true}}:{code:'refused'});
  }
});
