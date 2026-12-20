import assert from 'node:assert/strict';
import test from 'node:test';
import cases from '../fixtures/tab_open_examples.json' with {type:'json'};
import commands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import {validDeviceCommand,validDeviceResult,phoneBrowserArgs} from '../../../supabase/functions/mcp/browser-wire.ts';
import {relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';
import {unsupportedStepMessage} from '../../../supabase/functions/mcp/browser-v3.ts';
const url='https://example.org/',steps=[{tab_open:url}],session=crypto.randomUUID(),key=crypto.randomUUID();
const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:2_000_000_000};
const context={task_ref:'task_00001',generation:3};
const command={...commands.valid.find(c=>c.kind==='act'),session_id:session,correlation_id:key,protocol_version:3};

test('pinned profiles-v1 cases pass the actual opener unchanged and exclude native-only choices',()=>{
  let allowed=0,refused=0;
  for(const item of cases.cases){
    const {source_kind,opener_ref,opener_version}=item;
    const opening={source_kind,opener_ref,opener_version};
    if('override_kind' in item) {
      assert.equal(phoneBrowserArgs('act',{steps,opening:{...opening,override_kind:item.override_kind}}),null,item.name);
      assert.equal(phoneBrowserArgs('act',{steps,opening}),null,item.name);
      refused++;continue;
    }
    const args=phoneBrowserArgs('act',{steps,opening});
    assert.deepEqual(args,{protocol_version:3,steps:[{kind:'tab_open',url}],opening},item.name);
    const {protocol_version,...wire}=args;
    assert.ok(validDeviceCommand({...command,protocol_version,args:wire}),item.name);
    allowed++;
  }
  assert.deepEqual([allowed,refused],[10,4]);
});
test('tab and task commands preserve v3 kinds and reject caller profile fields and partial bindings',()=>{
  const opening={source_kind:'standalone',opener_ref:null,opener_version:null};
  assert.deepEqual(phoneBrowserArgs('act',{steps,...context}),{protocol_version:3,...context,opening,steps:[{kind:'tab_open',url}]});
  for(const extra of [{profile:'private'},{override_kind:'personal'},{opening:{...opening,profile:'personal'}},
    {opening,steps:[{wait:200}]},{opening,steps:[...steps,...steps]},{task_ref:context.task_ref},{generation:1},
    {...context,steps:[{secure_fill:{kind:'code',ref:'e1'}}]}])
    assert.equal(phoneBrowserArgs('act',{steps,...extra}),null);
  for(const kind of ['snapshot','screenshot']){
    const {protocol_version,...args}=phoneBrowserArgs(kind,{session,...context});
    assert.ok(validDeviceCommand({...command,kind,protocol_version,args}));
    assert.ok(!validDeviceCommand({...command,kind,protocol_version,args:{...args,profile:'personal'}}));
  }
  for(const code of ['stale_opener','missing_opener','stale_tab'])
    assert.ok(validDeviceResult({protocol_version:3,command_id:command.command_id,outcome:'refused',
      completed_at:'2026-12-14T00:00:00Z',payload:{kind:'steps',results:[{step_index:0,outcome:'refused',code}]}}));
});
test('an old device refuses opening and task commands before dispatch with the update hint',async()=>{
  const opening={source_kind:'link',opener_ref:'tab-1',opener_version:1};
  for(const [tool,args] of [['browser_read',{op:'snapshot',...context}],['browser_act',{steps,opening}]]){
    const calls=[];
    const db={async rpc(name){calls.push(name);return {data:{code:'unsupported_step'}};}};
    assert.deepEqual(await relayBrowser(db,caller,key,tool,{session,...args},new AbortController().signal),
      {code:'refused',details:{update_hint:unsupportedStepMessage}});
    assert.deepEqual(calls,['drive_chat_browser_begin']);
  }
});

test('a task-bound v3 batch preserves opening and still needs the resolved target snapshot',()=>{
  for(const source_kind of ['link','popup']){
    const opening={source_kind,opener_ref:'t1',opener_version:1};
    const translated=phoneBrowserArgs('act',{...context,steps:[{check:'e1',checked:true},...steps],opening});
    assert.deepEqual(translated,{protocol_version:3,...context,opening,steps:[
      {kind:'check',target_ref:'e1',checked:true},{kind:'tab_open',url},
    ]});
    const {protocol_version,...args}=translated;
    assert.equal(validDeviceCommand({...command,protocol_version,args}),false);
    const resolved={...args,snapshot_ref:'live-map'};
    assert.ok(validDeviceCommand({...command,protocol_version,args:resolved}));
    for(const bad of [{opener_ref:null},{opener_version:null},{source_kind:'standalone'},{profile:'personal'}])
      assert.equal(validDeviceCommand({...command,protocol_version,args:{...resolved,opening:{...opening,...bad}}}),false);
  }
});
