import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import test from 'node:test';
import {serveWake} from '../../../supabase/functions/line-wake/handler.ts';

function standIn(response){
  const claim={p_owner:randomUUID(),p_auth_session:randomUUID()};
  const call_id=randomUUID(),trigger='trig_Example';
  const supplied=randomBytes(24).toString('base64url'),local=randomBytes(32).toString('base64');
  const own={...claim},ops=[];
  let envelope=null,claimed=false,fires=0;
  const port={
    owner:async()=>own,wrappingKey:()=>local,
    command:async args=>{
      ops.push(args);
      assert.equal(JSON.stringify(args).includes(supplied),false);
      if(args.p_op==='setup'){
        envelope=args.p_envelope;
        return {status:'configured'};
      }
      if(args.p_op==='claim'&&!claimed&&envelope&&args.p_call===call_id){
        claimed=true;
        return {status:'claimed',trigger,envelope,place:'today'};
      }
      return {status:'unavailable'};
    },
    post:async(url,options)=>{
      fires++;
      assert.equal(url,'https://api.anthropic.com/v1/claude_code/routines/'+trigger+'/fire');
      assert.equal(options.method,'POST');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.Authorization==='Bearer '+supplied,true);
      assert.equal(options.headers['anthropic-version'],'2023-06-01');
      const wire=JSON.parse(options.body);
      assert.deepEqual(Object.keys(wire),['text']);
      assert.deepEqual(JSON.parse(wire.text),{call_id,place:'today'});
      return response(supplied);
    },
  };
  async function send(body){
    const req=new Request('https://example.invalid',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(body)});
    const result=await serveWake(req,port);
    const output=await result.text();
    assert.equal(output.includes(supplied),false);
    assert.deepEqual(Object.keys(JSON.parse(output)),['status']);
    return JSON.parse(output).status;
  }
  return {port,ops,send,own,trigger,fire:()=>send({op:'fire',call_id}),
    setup:(id=trigger)=>send({op:'setup',trigger:id,token:supplied}),count:()=>fires};
}
test('fire sends only call ID and place once and a 200 does not mean joined',async()=>{
  const api=standIn(()=>Response.json({claude_code_session_id:'session_example',claude_code_session_url:'https://example.invalid'}));
  assert.equal(await api.fire(),'unavailable');
  assert.equal(await api.setup(),'configured');
  assert.equal(api.count(),0);
  assert.equal(await api.fire(),'waiting');
  assert.equal(await api.fire(),'unavailable');
  assert.equal(api.count(),1);
});
test('invalid triggers, missing configuration, a forged owner and extra fire fields never leave the server',async()=>{
  const api=standIn(()=>assert.fail('no outbound request'));
  for (const invalid of ['trig_', 'trig_../path','https://example.invalid','trig_A?redirect=1','trig_A\n']) {
    assert.equal(await api.setup(invalid),'unavailable');
  }
  assert.equal(await api.send({op:'fire',call_id:randomUUID(),place:'private'}),'unavailable');
  assert.equal(api.ops.length,0);
  assert.equal(await api.setup(),'configured');
  api.own.p_owner=randomUUID();
  assert.equal(await api.fire(),'unavailable');
  api.port.owner=async()=>null;
  assert.equal(await api.setup(),'unavailable');
  assert.equal(api.count(),0);
});
test('a timeout, a malformed success or a redirect is uncertain and never retried',async()=>{
  for(const result of [input=>{throw Error(input)},()=>Response.json({}),
    ()=>new Response(null,{status:302,headers:{Location:'https://example.invalid'}})]) {
    const api=standIn(result);
    await api.setup();
    assert.equal(await api.fire(),'uncertain');
    assert.equal(api.ops.at(-1).p_op,'uncertain');
    assert.equal(await api.fire(),'unavailable');
    assert.equal(api.count(),1);
  }
});
test('rate limits carry only the retry interval and provider errors do not echo response text',async()=>{
  const api=standIn(input=>new Response(input,{status:429,headers:{'Retry-After':'321'}}));
  await api.setup();
  assert.equal(await api.fire(),'often');
  assert.equal(api.ops.at(-1).p_retry,321);
  const bad=standIn(input=>new Response(input,{status:400}));
  await bad.setup();
  assert.equal(await bad.fire(),'unavailable');
  assert.equal(bad.count(),1);
});

test('rejected credentials and unknown retry intervals expose only a safe reason',async()=>{
  for (const status of [401,403]) {
    const bad=standIn(input=>new Response(input,{status}));
    await bad.setup();
    assert.equal(await bad.fire(),'replace');
    assert.equal(bad.ops.at(-1).p_op,'unavailable');
    assert.equal(bad.count(),1);
  }
  const limited=standIn(input=>new Response(input,{status:429}));
  await limited.setup();
  assert.equal(await limited.fire(),'often');
  assert.equal('p_retry' in limited.ops.at(-1),false);
});
