import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';

// A-006: the approval-time check must match MCP's mathematical identity rules
// and preserve an existing note, including when approval comes from the app.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try {
 const first=await f.student('approval-identity');
 const second=await f.student('other-approval-owner');
 async function approve(student,front,back,role='service_role') {
  const id=await f.value(`insert into public.proposals(user_id,project_id,kind,payload,origin)
   values($1,$2,'card',$3::jsonb,'claude') returning id value`,
   [student.owner,student.project,JSON.stringify({front,back})]);
  return f.as(student.owner,()=>f.value('select public.approve_proposal($1) value',[id]),role);
 }
 const original=await approve(first,'What is café?','Keep this answer');
 const duplicate=await approve(first,'\tWhat\u00a0is cafe\u0301?\ufeff','Must not replace the answer','authenticated');
 assert.equal(duplicate.note_no,original.note_no,'normalized active duplicate resolves to the existing note');
 assert.equal(duplicate.duplicate,true);
 const saved=await f.q('select front,back from public.notes where user_id=$1 and no=$2',[first.owner,original.note_no]);
 assert.deepEqual(saved,[{front:'What is café?',back:'Keep this answer'}]);
 assert.equal(await f.value('select count(*)::int value from public.cards where user_id=$1',[first.owner]),1,
  'reuse must not create a second review card');

 const upper=await approve(first,'Is A linear?','Uppercase');
 const lower=await approve(first,'Is a linear?','Lowercase');
 assert.notEqual(upper.note_no,lower.note_no,'mathematical case remains distinct');
 const interval=await approve(first,'Is x in [0,1]?','Closed');
 const openInterval=await approve(first,'Is x in (0,1)?','Open');
 assert.notEqual(interval.note_no,openInterval.note_no,'interval delimiters remain distinct');

 const foreign=await approve(second,'What is café?','Other owner');
 assert.equal(await f.value('select back value from public.notes where user_id=$1 and no=$2',
  [second.owner,foreign.note_no]),'Other owner','duplicate decisions remain owner and project scoped');
 assert.equal(await f.value(`select count(*)::int value from public.proposals
  where user_id=$1 and status='approved' and result->>'note_no'=$2`,
  [first.owner,String(original.note_no)]),2,'both approvals record the shared note without another note write');

 console.log('PASS approval deduplication preserves Unicode, mathematical identity, answers and owner scope');
} finally {await f.db.close();}
