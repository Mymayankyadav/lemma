import assert from 'node:assert/strict'
import test from 'node:test'
import { readTutorWidgetRef, tutorCommandRpc } from '../../supabase/functions/_shared/tutor-widget.ts'

const text='For x = 2 the slope is 4.'
const ref={id:'tangent_1',revision:1,digest:'a'.repeat(64),fallback:text}
const reply={operation:'reply',body:text+' What about x = 0?',nextQuestion:'What about x = 0?',
  messageId:'message',turnId:'turn',generation:2,claimId:'lease',operationId:'reply',expectedVersion:2}
for (const [name,auth] of [
  ['tutor_grant_command',{p_token_hash:'opaque'}],
  ['tutor_connector_command',{p_owner:'trusted',p_connector_hash:'opaque',p_grant_operation_id:'grant'}],
]) {
  test(name+' preserves legacy commands and never parses pasted text',()=>{
    for (const command of [null,{operation:'get',turnId:'turn'},reply,{...reply,body:JSON.stringify({widgetRef:ref})}]) {
      assert.deepEqual(tutorCommandRpc(auth,command),{name,args:{...auth,p_command:command}})
    }
  })
  test(name+' forwards a separately validated proposal and never alters the body or auth',()=>{
    const candidate={...ref}
    const first=tutorCommandRpc(auth,{...reply,widgetRef:candidate})
    candidate.id='different'
    assert.deepEqual(first,{name:'tutor_widget_command',args:{...auth,p_command:reply,p_widget:ref}})
    assert.deepEqual(tutorCommandRpc(auth,{...reply,widgetRef:ref}),first)
  })
  test(name+' drops only the widget if it is malformed, forged or has an unrelated fallback',()=>{
    for (const widgetRef of [null,0,[],false,JSON.stringify(ref),{...ref,revision:2.5},{...ref,id:'a-b'},
      {...ref,revision:2147483648},{...ref,revision:0},{...ref,digest:'A'.repeat(64)},{...ref,digest:'1'},
      {...ref,fallback:'unshared'},{...ref,owner:'foreign'},{...ref,source:'code'},{...ref,grant:'run'}]) {
      assert.deepEqual(tutorCommandRpc(auth,{...reply,widgetRef}),{name,args:{...auth,p_command:reply}})
    }
  })
}
test('fallback bounds, line breaks and own properties',()=>{
  assert.deepEqual(readTutorWidgetRef(ref),ref)
  assert.equal(readTutorWidgetRef(Object.create(ref)),undefined)
  for (const fallback of ['','   ','\n','\u0000','\r','\ud800','😀'.repeat(1001)]) {
    assert.equal(readTutorWidgetRef({...ref,fallback}),undefined)
  }
  for (const fallback of ['😀'.repeat(1000),'x = 1\ny = 1']) {
    assert.equal(readTutorWidgetRef({...ref,fallback}).fallback,fallback)
  }
})
