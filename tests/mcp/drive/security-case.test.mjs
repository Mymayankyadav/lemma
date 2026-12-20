import test from 'node:test';
import assert from 'node:assert/strict';
import {securityCase,checkedCase,releasedCase} from '../../../supabase/functions/mcp/drive/security-case.ts';
import {assessSecurity,questionFor,validateSecurityOperation} from '../../../supabase/functions/mcp/drive/security-assess.ts';
import examples from '../../../contracts/v2/security-assess.fixtures.json' with {type:'json'};
import fixture from '../../../contracts/v2/thread_and_case_examples.json' with {type:'json'};

test('project a live case only from closed facts and never serialize identifying material',()=>{
  const input={profile:'private',effect:'send',trigger:'private_transfer',goal:'Ari',field:'Applicant name',
    recipient:'private@example.org',site:'https://example.org',file:'private.pdf',pixels:'sensitive'};
  const item=securityCase(input);
  assert.deepEqual(item,{goal:'other',operation:'upload',sources:['task'],target_relation:'unknown',data_class:'private',
    scope_match:'unknown',observations:['private_transfer'],unknowns:['scope']});
  for(const key of ['goal','recipient','site','file','pixels','field']) {
    assert.ok(!JSON.stringify(item).includes(input[key]));
    assert.throws(()=>checkedCase({...item,[key]:input[key]}));
  }
  const wrapper=releasedCase({ref:'case_ref_123',revision:1,case:item,private_binding:input});
  assert.deepEqual(Object.keys(wrapper),['ref','revision','case']);
  const event=fixture.events.find(e=>e.kind==='security_case');
  const shared=Object.fromEntries(Object.keys(item).map(k=>[k,event[k]]));
  assert.deepEqual(checkedCase(shared),shared);
});
test('one closed fact maps to one Owner-safe question and one clarification',async()=>{
  const seen=new Set();
  for(const answer of examples.valid.filter(v=>v.assessment==='need_fact')){
    seen.add(questionFor(answer.fact));
    await assert.rejects(assessSecurity({...answer,revision:2},async()=>({receipt_ref:'bad_repeat'})));
  }
  assert.equal(seen.size,3);
  assert.throws(()=>questionFor('Ask for the password'));
});
test('all outcomes use the verified atomic assessment, with only its receipt returned',async()=>{
  for(const answer of examples.valid){
    const calls=[];
    const result=await assessSecurity(answer,async input=>{
      calls.push(input);
      return {receipt_ref:'receipt_123',target:'redacted',approval:'never'};
    });
    assert.deepEqual(calls,[answer]);
    assert.deepEqual(result,{receipt_ref:'receipt_123'});
    assert.throws(()=>validateSecurityOperation('join_security',answer));
  }
  for(const answer of examples.invalid){
    let called=false;
    await assert.rejects(assessSecurity(answer,async()=>{called=true;return {receipt_ref:'bad_output'};}));
    assert.equal(called,false);
  }
});
