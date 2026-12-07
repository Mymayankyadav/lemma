// @vitest-environment node
import assert from 'node:assert/strict';
import {afterEach,it,vi} from 'vitest';
import {fakeContext} from '../../unit/adaptive/fakedb';
import {review} from '../../../supabase/functions/mcp/tools/control';

vi.mock('../../../supabase/functions/mcp/deps.ts',()=>({createClient:()=>null}));
afterEach(()=>vi.useRealTimers());

function fixture(reviewsPerDay:number,newPerDay:number){
 vi.useFakeTimers();
 vi.setSystemTime(new Date('2026-11-25T12:00:00Z'));
 const reviews:any[]=[];
 const c=fakeContext({
  settings:[{time_zone:'UTC',rollover_hour:4,reviews_per_day:reviewsPerDay,new_per_day:newPerDay,
   learn_ahead_minutes:20,mix_decks:false}],
  projects:[{id:'a',slug:'alpha',title:'Alpha',status:'active'},{id:'b',slug:'beta',title:'Beta',status:'active'}],
  notes:[{id:'na',no:1,project_id:'a',status:'active',type:'basic',front:'Alpha question',back:'Alpha answer'},
   {id:'nb',no:2,project_id:'b',status:'active',type:'basic',front:'Beta question',back:'Beta answer'}],
  cards:[{id:'ca',note_id:'na',ord:1,version:1,state:0,due:'2026-11-25T08:00:00Z'},
   {id:'cb',note_id:'nb',ord:1,version:2,state:2,due:'2026-11-26T12:00:00Z'}],
  reviews,
 },[],{project:true});
 return {c,reviews};
}

async function due(c:ReturnType<typeof fakeContext>,project?:string){
 return (await review(c,project?{project}:{})).split('\n')[0];
}

it('BUG1778: a grade in Beta exhausts the same daily review quota for Alpha and the unfiltered queue',async()=>{
 const {c,reviews}=fixture(1,10);
 assert.equal(await due(c),'1 due.');
 assert.equal(await due(c,'alpha'),'1 due.');
 reviews.push({id:1,card_id:'cb',state_before:2,reviewed_at:'2026-11-25T10:00:00Z',undone_at:null});
 assert.equal(await due(c),'0 due.');
 assert.equal(await due(c,'alpha'),'0 due.');
});

it('BUG1778: a new-card grade in Beta also exhausts the owner-wide new-card allowance',async()=>{
 const {c,reviews}=fixture(10,1);
 assert.equal(await due(c,'alpha'),'1 due.');
 reviews.push({id:1,card_id:'cb',state_before:0,reviewed_at:'2026-11-25T10:00:00Z',undone_at:null});
 assert.equal(await due(c),'0 due.');
 assert.equal(await due(c,'alpha'),'0 due.');
});

it('BUG1778: an undone grade or a different owner does not consume Alpha’s quota',async()=>{
 const {c,reviews}=fixture(1,1);
 reviews.push(
  {id:1,card_id:'cb',state_before:0,reviewed_at:'2026-11-25T10:00:00Z',undone_at:'2026-11-25T11:00:00Z'},
  {id:2,card_id:'foreign',user_id:'other-owner',state_before:0,reviewed_at:'2026-11-25T10:00:00Z',undone_at:null},
  {id:3,card_id:'cb',state_before:0,reviewed_at:'2026-11-25T03:59:59Z',undone_at:null},
 );
 assert.equal(await due(c),'1 due.');
 assert.equal(await due(c,'alpha'),'1 due.');
});
