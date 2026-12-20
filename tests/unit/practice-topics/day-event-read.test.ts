import {expect,it,vi} from 'vitest';
import {createLivePracticeTopicApi} from '../../../src/data/practice-topics/live';
type EventRow={id:string;topic_id:string;occurred_at:string;voided_at:null|string};
const data:EventRow[]=[],reads:{filters:string[];columns:string;limit:number}[]=[];
const uuid=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
vi.mock('../../../src/data/live/client',()=>({liveClient:async()=>({from:(table:string)=>{
 expect(table).toBe('practice_events');let rows=[...data],columns='';const filters:string[]=[];
 const query={
  select(s:string){columns=s;return query},
  is(k:keyof EventRow,v:null){filters.push(k+' is null');rows=rows.filter(r=>r[k]===v);return query},
  gte(k:keyof EventRow,v:string){filters.push(k+'>='+v);rows=rows.filter(r=>String(r[k])>=v);return query},
  lt(k:keyof EventRow,v:string){filters.push(k+'<'+v);rows=rows.filter(r=>String(r[k])<v);return query},
  gt(k:keyof EventRow,v:string){filters.push(k+'>'+v);rows=rows.filter(r=>String(r[k])>v);return query},
  order(k:keyof EventRow){rows.sort((a,b)=>String(a[k]).localeCompare(String(b[k])));return query},
  limit(n:number){reads.push({filters,columns,limit:n});return Promise.resolve({data:rows.slice(0,n),error:null})},
 };return query;
}})}));
it('reads only bounded ID columns, clips the half-open owner day, ignores voided rows and pages past 250 events',async()=>{
 const a=uuid(901),b=uuid(902),other=uuid(903),from='2026-11-18T18:15:00.000Z',until='2026-11-19T18:15:00.000Z';
 function event(id:number,topic_id:string,occurred_at:string,voided_at:null|string=null){data.push({id:uuid(id),topic_id,occurred_at,voided_at});}
 for(let i=0;i<250;i++)event(i+1,a,from);
 event(251,b,'2026-11-19T18:14:59.999Z');
 event(252,other,until);event(253,other,'2026-11-18T18:14:59.999Z');event(254,other,from,until);
 expect(await createLivePracticeTopicApi().listPracticedTopicIds(from,until)).toEqual([a,b]);
 expect(reads).toHaveLength(2);
 for(const read of reads){
  expect(read.columns).toBe('id,topic_id');expect(read.limit).toBe(250);
  expect(read.filters).toEqual(expect.arrayContaining(['voided_at is null','occurred_at>='+from,'occurred_at<'+until]));
 }
});
