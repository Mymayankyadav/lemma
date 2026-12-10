import {test, vi} from 'vitest';
vi.mock('../../supabase/functions/mcp/deps.ts', () => ({createClient: () => ({})}));
import assert from 'node:assert/strict'
import {get} from '../../supabase/functions/mcp/tools/read.ts'
import {packet} from '../../supabase/functions/mcp/packet.ts'
import {fakeContext} from './adaptive/fakedb.ts'
import {date} from '../../supabase/functions/mcp/text.ts'
test('session instants use the owner civil day in detail and resume', async()=>{
const p={id:'p',title:'Algebra',slug:'algebra',status:'active',style:'socratic',system:false}
for(const [zone,at] of [['America/Los_Angeles','2026-08-01T01:30Z'],['Pacific/Auckland','2026-07-31T20:30Z'],['UTC','2026-08-01T01:30Z']]){
 const s={rollover_hour:0,time_zone:zone,new_per_day:10,reviews_per_day:20,flags:{}}
 const session={id:'s',project_id:'p',number:1,state:'ended',started_at:at,last_activity_at:at,goal:'Read',summary:'Completed',goal_met:'yes',minutes:0}
 const c=fakeContext({settings:[s],projects:[p],sessions:[session]},[],{project:true})
 const read=await get(c,{what:'session',id:'S1',project:'algebra'})
 const resumed=await packet(c,{project:'algebra',brief:true})
 const expected=zone==='America/Los_Angeles'?'31 Jul':'1 Aug'
 assert.ok(read.split('\n')[0].includes(expected),zone+' session '+read)
 assert.ok(resumed.split('\n').find(line=>line.startsWith('LAST '))?.includes(expected),zone+' packet '+resumed)
}
assert.equal(date('2026-08-01'),'1 Aug','stored civil dates retain their original day')
});

test('an invalid legacy owner time zone cannot break session detail or resume',async()=>{
 const at='2026-08-01T01:30Z';
 const c=fakeContext({
  settings:[{rollover_hour:0,time_zone:'Unknown/Zone',new_per_day:10,reviews_per_day:20,flags:{}}],
  projects:[{id:'p',title:'Algebra',slug:'algebra',status:'active',style:'socratic',system:false}],
  sessions:[{id:'s',project_id:'p',number:1,state:'ended',started_at:at,last_activity_at:at,
   goal:'Read',summary:'Completed',goal_met:'yes',minutes:0}],
 },[],{project:true});
 assert.ok((await get(c,{what:'session',id:'S1',project:'algebra'})).split('\n')[0].includes('1 Aug'));
 assert.ok((await packet(c,{project:'algebra',brief:true})).split('\n').find(line=>line.startsWith('LAST '))?.includes('1 Aug'));
 assert.equal(date(at,'Unknown/Zone'),'1 Aug');
});
