import {openReaderDb} from './fixtures/reader.mjs'
import assert from 'node:assert/strict'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {fakeContext, edit} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true})
try{
  const {owner,project}=await f.student('cards')
  for(const original of ['basic','reverse']){
    const updatedType=original==='basic'?'reverse':'basic', due='2037-08-01T12:00:00.000Z'
    const [note]=await f.q("insert into notes(user_id,project_id,front,back,type) values($1,$2,'What is a limit?','A value.', $3) returning id,no::int,version,project_id,type",[owner,project,original])
    await f.q('select public.lemma_reconcile_cards($1,$2)',[owner,note.id])
    const snapshot=()=>f.q('select id,note_id,ord,due from cards where note_id=$1 order by ord',[note.id])
    const c={...fakeContext({projects:[{id:project,slug:'cards',title:'Cards',status:'active'}],notes:[note],cards:await snapshot(),settings:[{connector_last_client:'claude'}]},[],{project:true}),batch:[]};
    const reply=await edit(c,{target:'N'+note.no,set:{type:updatedType,due}});
    const commands=c.batch;
    let action,error
    try{action=(await f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3::jsonb) value",[owner,reply,JSON.stringify(commands)]),'service_role')).action}
    catch(e){error=e.message}
    const savedType=await f.value('select type value from notes where id=$1',[note.id])
    assert.equal(error,undefined,original+' to '+updatedType);
    assert.ok(action);
    assert.equal(savedType,updatedType);
    const expected=updatedType==='reverse'?[1,2]:[1];
    assert.deepEqual((await snapshot()).map(c=>[c.ord,new Date(c.due).toISOString()]),expected.map(ord=>[ord,due]),original+' to '+updatedType);
  }
 console.log('PASS both basic→reverse and reverse→basic reconciled every surviving card to the requested date');
}finally{await f.db.close()}
