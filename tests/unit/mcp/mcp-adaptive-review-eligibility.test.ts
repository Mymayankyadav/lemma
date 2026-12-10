import {test, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));
import assert from 'node:assert/strict'
import {fakeContext,tablesFrom} from '../adaptive/fakedb.ts'
import {rowsFor,NOW} from '../adaptive/rows.ts'
import {loadRows,readAdaptive} from '../../../supabase/functions/mcp/adaptive.ts'
import {review} from '../../../supabase/functions/mcp/tools/control.ts'
test('adaptive card demand obeys review timing, sibling selection and the daily budget', async()=>{
const fixed=+NOW,OriginalDate=Date
globalThis.Date=class extends OriginalDate{constructor(...a){super(...(a.length?a:[fixed]))}static now(){return fixed}}
const r=rowsFor([{slug:'algebra',cps:2,done:0,target:'2026-11-24'}])
Object.assign(r.settings,{new_per_day:10,reviews_per_day:50,learn_ahead_minutes:15})
const pid=r.projects[0].id,n=12
const notes=Array.from({length:n},(_,i)=>({id:'note'+i,no:i+1,project_id:pid,status:'active',type:'basic',front:'Question '+i,back:'Answer'}))
try { for(const [name,due,quota,expected] of [['dueNow','2026-11-17T05:00:00Z',50,12],['allMatureFuture','2026-12-17T05:00:00Z',50,0],['budget','2026-11-17T05:00:00Z',3,3]]){
 r.settings.reviews_per_day=quota;
 const cards=notes.map((x,i)=>({id:'face'+i,note_id:x.id,state:2,ord:1,version:1,due}))
 cards.push({...cards[0],id:'alternate-face',ord:2});
 const c=fakeContext(tablesFrom(r,{notes,cards,v_due_cards:cards.map(x=>({card_id:x.id,state:x.state,due:x.due,project_id:pid,note_id:x.note_id}))}),[],{project:true})
 const loaded=await loadRows(c,NOW)
 const q=await readAdaptive(c,{what:'queue'})
 const actualReview=await review(c,{project:'algebra'})
 assert.equal(Number(actualReview.split(' ')[0]),expected,name+' eligible faces');
 assert.equal(loaded.dueCards[pid]??0,expected,name+' adaptive demand');
 if(!expected)assert.doesNotMatch(q,/cards:\d/);
 } } finally{globalThis.Date=OriginalDate}
});
