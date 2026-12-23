import assert from 'node:assert/strict';
import test from 'node:test';
import commands from '../../../contracts/v1/device-command.fixtures.json' with {type:'json'};
import views from '../../../contracts/v2/browser-view-step.fixtures.json' with {type:'json'};
import messages from '../../../contracts/v2/owner-message.fixtures.json' with {type:'json'};
import captures from '../../../contracts/v2/owner-capture.fixtures.json' with {type:'json'};
import handoffs from '../../../contracts/v2/handoff-turn.fixtures.json' with {type:'json'};
import {validOwnerCapture,validOwnerMessage,validHandoffTurn,validHandoffUpload,validCompanionNoAnswer} from '../../../supabase/functions/mcp/browser-cobrowse-wire.ts';
import {validBrowserViewStep,validDeviceCommand,phoneBrowserArgs,isOwnerMessageProjection} from '../../../supabase/functions/mcp/browser-wire.ts';
import {readBrowserWithSiteAccess,relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';
import {owner,client,authSession,session} from './cobrowse-fixture.mjs';

const ask = views.valid.find(step => step.kind === 'ask_owner' && step.choices.length);
const say = views.valid.find(step => step.kind === 'say' && step.links);
const message = messages.valid.find(value => value.answer_to);
const unanswered = messages.validNoAnswer[0];
const handoff = handoffs.valid.find(value => value.tabs);
const caller = {owner,client,session:authSession,expiresAt:2_000_000_000};
const key = '50000000-0000-4000-8000-000000000005';
const signal = new AbortController().signal;
const clock = {now:() => 0,wait:async () => assert.fail('Terminal receipt is ready')};
const commandFor = steps => ({...commands.valid.find(command => command.kind === 'act'),
  session_id:session,correlation_id:key,args:{steps}});

test('one question, three choices or typed reply; no following action in the same batch', () => {
  const choices = Array.from({length:3},(_,i) => ({id:'choice'+i,label:String(i)+'x'.repeat(39)}));
  const bounded = {...ask,question:'🧭'.repeat(200),choices,allow_text:false};
  for (const step of [ask,bounded,{...ask,choices:[],allow_text:true}]) {
    assert.equal(validBrowserViewStep(step),true);
    assert.deepEqual(phoneBrowserArgs('act',{steps:[step]}),{steps:[step]});
    assert.equal(validDeviceCommand(commandFor([step])),true);
  }
  for (const step of [
    {...bounded,question:'🧭'.repeat(201)}, {...ask,question:'  '},
    {...ask,choices:[],allow_text:false}, {...ask,expires_in:0}, {...ask,expires_in:1801},
    {...ask,choices:[...choices,{id:'four',label:'Four'}]},
    {...ask,choices:[{id:'a',label:'x'.repeat(41)}]},
    {...ask,choices:[{id:'a',label:'First'},{id:'a',label:'Second'}]},
    {...ask,choices:[{id:'a',label:'First'},{id:'b',label:'First'}]},
    {...ask,choices:[{id:'a',label:'  '}]},
  ]) {
    assert.equal(validBrowserViewStep(step),false,JSON.stringify(step));
    assert.equal(validDeviceCommand(commandFor([step])),false);
    assert.equal(phoneBrowserArgs('act',{steps:[step]}),null);
  }
  for (const steps of [[ask,say],[say,ask],[ask,structuredClone(ask)]]) {
    assert.equal(phoneBrowserArgs('act',{steps}),null);
    assert.equal(validDeviceCommand(commandFor(steps)),false);
  }
});

test('say links are bounded, plain, owner-tapped references, with exactly one target', () => {
  const link = {tab_ref:'tab:lecture-7',label:'x'.repeat(40),seek_seconds:0};
  const links = Array.from({length:5},(_,i) => ({...link,tab_ref:'tab:'+i}));
  assert.equal(validBrowserViewStep({...say,links}),true);
  assert.deepEqual(phoneBrowserArgs('act',{steps:[say]}),{steps:[say]});
  assert.equal(validBrowserViewStep(views.valid[0]),true);
  for (const bad of [
    {...link,label:' '},{...link,label:'x'.repeat(41)},{...link,label:'<b>Go</b>'},
    {...link,label:'https://example.invalid'},{...link,seek_seconds:-1},{...link,seek_seconds:1.5},
    {...link,url:'https://example.invalid'},{label:'No target'},
    {label:'Read',url:'javascript:alert(1)'},{label:'Read',url:'https://user:pass@example.invalid'},
    {label:'Read',url:'https://example.invalid:99999'},
  ]) assert.equal(validBrowserViewStep({...say,links:[bad]}),false,JSON.stringify(bad));
  assert.equal(validBrowserViewStep({...say,links:[...links,{...link,tab_ref:'six'}]}),false);
});

test('owner messages can also identify the place while handoff turns and unanswered receipts keep the ordered tab list', () => {
  for (const value of messages.valid) assert.equal(validOwnerMessage(value),true);
  for (const value of messages.invalid) assert.equal(validOwnerMessage(value),false);
  for (const value of messages.validNoAnswer) assert.equal(validCompanionNoAnswer(value),true);
  for (const value of messages.invalidNoAnswer) assert.equal(validCompanionNoAnswer(value),false);
  const delivered = {...message,id:key,seq:1,created_at:'2026-12-08T10:00:01Z'};
  assert.equal(isOwnerMessageProjection({kind:'owner_messages',messages:[delivered]}),true);
  assert.equal(isOwnerMessageProjection({kind:'owner_messages',messages:[{...delivered,answer_to:'wrong'}]}),false);
  for (const place of ['today','tutor','life','web']) {
    assert.equal(validOwnerMessage({...message,place}),true);
    assert.equal(isOwnerMessageProjection({kind:'owner_messages',messages:[{...delivered,place}]}),true);
  }
  for (const place of ['private','task','drive',null,{}]) assert.equal(validOwnerMessage({...message,place}),false);
  const {question,capture_ids,url,title,tabs} = handoff;
  const upload = {turn_id:key,sent_at:'2026-12-08T10:00:01Z',question,capture_ids,url,title,tabs};
  assert.equal(validHandoffTurn(handoff),true);
  assert.equal(validHandoffUpload(upload),true);
  for (const badTabs of [
    [tabs[0],structuredClone(tabs[0])],
    [tabs[0],{...tabs[1],active:true}],
    [{...tabs[0],origin:tabs[0].origin+'/private'}],
    [{...tabs[0],private:true}],
  ]) {
    assert.equal(validOwnerMessage({...message,tabs:badTabs}),false);
    assert.equal(validHandoffTurn({...handoff,tabs:badTabs}),false);
    assert.equal(validHandoffUpload({...upload,tabs:badTabs}),false);
  }
});

test('next relays an audited expired question as no answer, not a guess or another session receipt', async () => {
  const value = {status:'done',session,payload:unanswered,untrusted:true};
  const next = async data => {
    const calls = [];
    const db = {async rpc(name,params) {
      calls.push(name);
      assert.equal(name,'life_browser_next');
      assert.equal(params.p_session,session);
      return {data,error:null};
    }};
    const result = await relayBrowser(db,caller,key,'browser_read',{op:'next',session},signal,clock);
    assert.deepEqual(calls,['life_browser_next']);
    return result;
  };
  assert.deepEqual(await next({value}),{value});
  for (const bad of [
    {...value,session:client},{...value,untrusted:false},
    {...value,payload:{...unanswered,answer:'guessed'}},
    {...value,payload:{...unanswered,answer_to:'bad'}},
  ]) assert.deepEqual(await next({value:bad}),{code:'refused'});
  const delivered = {...message,id:key,seq:1,created_at:'2026-12-08T10:00:01Z'};
  const answer = {...value,payload:{kind:'owner_messages',messages:[delivered]}};
  assert.deepEqual(await next({value:answer}),{value:answer});
  assert.deepEqual(await next({code:'expired'}),{code:'expired'});
  const db = {async rpc(name) {
    assert.equal(name,'life_browser_next');
    return {data:{value},error:null};
  }};
  assert.deepEqual(await readBrowserWithSiteAccess(db,caller,key,{op:'next',session},signal,clock),{value});
});

test('the view relay forwards exact question and link steps; display success is not an owner answer', async () => {
  for (const step of [ask,say]) {
    const command = commandFor([step]);
    const payload = {kind:'steps',results:[{step_index:0,outcome:'applied'}]};
    const result = {protocol_version:1,command_id:command.command_id,completed_at:command.issued_at,outcome:'done',payload};
    const calls = [];
    const db = {async rpc(name,params) {
      calls.push(name);
      if (name === 'life_cobrowse_begin') {
        assert.deepEqual(params.p_args,{steps:[step]});
        return {data:{command},error:null};
      }
      if (name === 'life_cobrowse_poll') return {data:{state:'result',result},error:null};
      assert.equal(name,'life_cobrowse_release');
      assert.equal(params.p_valid,true);
      return {data:{value:{status:'done',session,payload}},error:null};
    }};
    assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[step]},signal,clock),
      {value:{status:'done',session,payload,untrusted:true}});
    assert.deepEqual(calls,['life_cobrowse_begin','life_cobrowse_poll','life_cobrowse_release']);
  }
});

test('registered ask_owner is pending and never treated as a phone answer', async () => {
  const value = {question_id:ask.id,state:'pending',expires_in:ask.expires_in};
  const db = {async rpc(name,params) {
    assert.equal(name,'life_cobrowse_begin');
    assert.deepEqual(params.p_args,{steps:[ask]});
    return {data:{value},error:null};
  }};
  assert.deepEqual(await relayBrowser(db,caller,key,'browser_act',{session,steps:[ask]},signal,clock),{value});
});

test('capture uploads carry the same ordered tab list as the handoff', () => {
  const capture = captures.valid[0];
  assert.equal(validOwnerCapture({...capture,tabs:handoff.tabs}),true);
  assert.equal(validOwnerCapture({...capture,tabs:[handoff.tabs[0],handoff.tabs[0]]}),false);
  assert.equal(validOwnerCapture({...capture,tabs:[{...handoff.tabs[0],origin:'https://example.test/private'}]}),false);
});

test('handoff and capture tab lists accept the exact bound, reject overflow, and stay optional', () => {
  const {question,capture_ids,url,title} = handoff;
  const upload = {turn_id:key,sent_at:'2026-12-08T10:00:01Z',question,capture_ids,url,title};
  const {tabs: _handoffTabs,...plainHandoff} = handoff;
  const {tabs: _captureTabs,...capture} = captures.valid[0];
  const tabs = Array.from({length:20},(_,i) => ({
    tab_ref:'tab:'+i,title:'Tab '+i,origin:'https://example.test',active:i===0,
  }));
  for (const [base,validate] of [[plainHandoff,validHandoffTurn],[upload,validHandoffUpload],[capture,validOwnerCapture]]) {
    assert.equal(validate(base),true,'older wire shape omits tabs');
    assert.equal(validate({...base,tabs}),true,'twenty ordered tabs');
    assert.equal(validate({...base,tabs:[]}),true,'explicit empty list');
    for (const invalid of [
      [...tabs,{...tabs[0],tab_ref:'tab:20',active:false}],
      null,
      [{...tabs[0],title:'x'.repeat(201)}],
      [{...tabs[0],origin:'https://example.test/private'}],
      [{...tabs[0],private:true}],
      [tabs[0],{...tabs[1],active:true}],
      [tabs[0],structuredClone(tabs[0])],
    ]) assert.equal(validate({...base,tabs:invalid}),false,JSON.stringify(invalid));
  }
});
