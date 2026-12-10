import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';

// A-006: both proposal inserts must hold their immediate FK locks before either
// approval starts. Sequentially committing two prepared batches misses this race.
const url=process.env.NOTIF_TEST_DATABASE_URL;
if(!url)throw Error('This regression requires the isolated local PostgreSQL service via NOTIF_TEST_DATABASE_URL');
const f=await openReaderDb(url);
try {
 const {owner,project}=await f.student('parallel-direct-cards');
 const front='What is 7 plus 8?';
 let inserted=0,release;
 const bothInserted=new Promise(resolve=>{release=resolve;});
 const compete=()=>f.db.transaction(async c=>{
  try {
   await c.query('set local role service_role');
   await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:owner,role:'service_role'})]);
   await c.query(`select set_config('lemma.source','claude',true),
    set_config('lemma.tool','propose_cards',true),set_config('lemma.summary','Concurrent direct proposal',true)`);
   const {rows:[proposal]}=await c.query(`insert into public.proposals(user_id,project_id,kind,payload,origin)
    values($1,$2,'card',$3::jsonb,'claude') returning id`,
    [owner,project,JSON.stringify({front,back:'15',direct:true})]);
   inserted++;
   if(inserted===2)release();
   await bothInserted;
   const commands=[{op:'rpc',fn:'approve_proposal',args:{p_id:proposal.id}}];
   const {rows:[row]}=await c.query(
    "select public.mcp_commit($1,'propose_cards','claude','Concurrent direct proposal',$2::jsonb) value",
    [owner,JSON.stringify(commands)]);
   return row.value;
  } catch(error) {
   release();
   throw error;
  }
 });
 const outcomes=await Promise.allSettled([compete(),compete()]);
 assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,2,
  'both concurrent approvals must commit: '+JSON.stringify(outcomes.map(x=>x.status==='rejected'
   ? {code:x.reason.code,message:x.reason.message} : {action:x.value.action})));
 const receipts=outcomes.map(x=>x.value);
 for(const receipt of receipts)assert.ok(receipt.action,'each committed approval has an action receipt');
 assert.equal(receipts[0].result.note_no,receipts[1].result.note_no,'both approvals resolve the same active note');
 assert.notEqual(receipts[0].action,receipts[1].action,'separate transactions keep separate audit actions');
 assert.equal(await f.value("select count(*)::int value from public.notes where user_id=$1 and project_id=$2 and front=$3 and status='active'",
  [owner,project,front]),1);
 assert.equal(await f.value("select count(*)::int value from public.proposals where user_id=$1 and project_id=$2 and status='approved'",
  [owner,project]),2);
 console.log('PASS both native concurrent direct approvals commit without an FK lock-upgrade deadlock');
} finally {await f.db.close();}
