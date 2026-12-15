import {openReaderDb} from './fixtures/reader.mjs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {edit, grade, fakeContext} = await edgeModules()
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true})
try{
 const {owner,project}=await f.student('variant')
 const cmd=(operation,target,patch,expectedVersion)=>f.as(owner,()=>f.value('select public.review_runs_command($1::jsonb) value',[JSON.stringify({schemaVersion:1,resource:'review_runs',operationId:randomUUID(),operation,target,patch,...(expectedVersion==null?{}:{expectedVersion})})]))
 async function prepare(noteNo,mode){
  const tables={}
  for(const t of ['notes','cards','projects','settings','reviews'])tables[t]=(await f.q('select to_jsonb(x) data from '+t+' x where user_id=$1',[owner])).map(x=>x.data)
  const c={...fakeContext(tables,[],{project:true}),userId:owner,batch:[]}
  const result=mode==='grade'?await grade(c,{answers:[{card:'N'+noteNo+'.2',rating:'good'}]}):await edit(c,{target:'N'+noteNo,set:{type:'basic'}})
  return {result,batch:c.batch}

 }
 for(const kind of ['control','abandoned','completed','graded']){
  const [note]=await f.q("insert into notes(user_id,project_id,front,back,type) values($1,$2,$3,'B','reverse') returning id,no",[owner,project,'Front '+kind])
  await f.q('select public.lemma_reconcile_cards($1,$2)',[owner,note.id])
  const [variant]=await f.q('select id,version from cards where note_id=$1 and ord=2',[note.id])
  let run=null,activeError
  if(kind!=='control'){
   const version=await f.value('select version value from settings where user_id=$1',[owner])
   const started=await cmd('start',{}, {filters:{includeNew:true,cardId:variant.id},selected_deck_ids:[],card_budget:1,minute_budget:1,scheduler_version:'fsrs-5',settings_version:version})
   if(started.status!=='ok'||started.itemCount!==1)throw Error(JSON.stringify(started))
   if(kind==='abandoned'){
    const activeEdit=await prepare(note.no,'edit')
    try{await f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3) value",[owner,activeEdit.result,JSON.stringify(activeEdit.batch)]),'service_role')}
    catch(e){activeError=e.message}
    assert.equal(await f.value('select state value from review_run_items where run_id=$1 and card_id=$2',[started.run.id,variant.id]),'pending')
   }
   let ended
   if(kind==='graded'){
    const staged=await prepare(note.no,'grade')
    await f.as(null,()=>f.value("select public.mcp_commit($1,'grade','claude',$2,$3) value",[owner,staged.result,JSON.stringify(staged.batch)]),'service_role')
    const review=await f.value('select id::text value from reviews where user_id=$1 and card_id=$2 order by id desc limit 1',[owner,variant.id])
    const item=await f.value('select id value from review_run_items where run_id=$1 and card_id=$2',[started.run.id,variant.id])
    ended=await cmd('advance',{id:started.run.id},{kind:'graded',item_id:item,review_id:review},started.run.version)
    if(ended.run.status!=='exhausted')throw Error(JSON.stringify(ended))
   }else{
    ended=await cmd(kind==='completed'?'complete':'abandon',{id:started.run.id},{},started.run.version)
    if(ended.run.status!==kind)throw Error(JSON.stringify(ended))
   }
   run={id:ended.run.id,status:ended.run.status,itemCount:started.itemCount}
  }
  const {result,batch}=await prepare(note.no,'edit')
  let action=null,error=null
  try{action=(await f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3) value",[owner,result,JSON.stringify(batch)]),'service_role')).action}catch(e){error={code:e.code,message:e.message}}
  const saved=(await f.q('select n.type,array_agg(c.ord order by c.ord) ords from notes n join cards c on c.note_id=n.id where n.id=$1 group by n.type',[note.id]))[0]
  console.log(JSON.stringify({kind,run:run&&{status:run.status,itemCount:run.itemCount},action,error,saved}))
  assert.equal(error,null,kind+': terminal review history must permit editing a note type')
  assert.equal(saved.type,'basic')
  assert.deepEqual(saved.ords,[1])
  if(!run)continue
  if(kind==='abandoned')assert.match(activeError,/active review run/)
  const evidence=await f.q('select i.card_id,i.state,i.review_id,r.status from review_run_items i join review_runs r on r.id=i.run_id where i.run_id=$1',[run.id])
  assert.equal(evidence.length,1)
  assert.equal(evidence[0].card_id,variant.id)
  assert.equal(evidence[0].status,run.status)
  if(kind==='graded'){
    assert.equal(evidence[0].state,'graded')
    assert.equal((await f.q('select id from reviews where id=$1 and card_id=$2',[evidence[0].review_id,variant.id])).length,1)
  }
  const noteOf=()=>f.q('select n.id,n.no,n.type,n.front,n.status from cards c join notes n on n.id=c.note_id where c.id=$1',[variant.id]).then(r=>r[0])
  const archived=await noteOf()
  assert.equal(archived.type,'reverse');assert.equal(archived.front,'Front '+kind)
  assert.notEqual(archived.status,'active')
  const eligible=await f.as(owner,()=>f.q("select public.review_items($1,null,null,true,false) result",[['project:variant']]))
  assert(eligible.every(row=>row.result?.cardId!==variant.id&&Number(row.result?.noteNo)!==Number(archived.no)))
  await assert.rejects(()=>f.as(null,()=>f.value('select public.n239_mcp_delete_scope($1,$2,$3,false) value',[owner,'notes',JSON.stringify({id:note.id})]),'service_role'),/still referenced/)
  const undone=await f.as(owner,()=>f.value('select public.undo_action($1,$2,false) value',[owner,action]))
  assert.equal(undone.undone,action)
  assert.equal((await noteOf()).id,note.id,'Undo restores the original note and face identity')
  assert.equal((await noteOf()).type,'reverse')
  assert.equal((await f.q('select id from notes where id=$1',[archived.id])).length,0)
  const again=await prepare(note.no,'edit')
  await f.as(null,()=>f.value("select public.mcp_commit($1,'edit','claude',$2,$3) value",[owner,again.result,JSON.stringify(again.batch)]),'service_role')
  assert.equal((await noteOf()).status,'deleted')
  const phases=await f.q('select i.card_id,i.state,i.review_id,r.status from review_run_items i join review_runs r on r.id=i.run_id where i.run_id=$1',[run.id])
  assert.deepEqual(phases,evidence)
  console.log('PASS historical run, card, grade, ordinary Undo and re-edit',kind)
 }
}finally{await f.db.close()}
