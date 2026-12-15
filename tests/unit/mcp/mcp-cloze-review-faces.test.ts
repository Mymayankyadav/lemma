import {test, vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts', () => ({createClient: vi.fn()}));
import assert from 'node:assert/strict';
import {review} from '../../../supabase/functions/mcp/tools/control.ts';
import {fakeContext} from '../adaptive/fakedb.ts';

test('review renders the selected cloze face for the tutor',async()=>{
  const premise='{{c1::Paris::capital}} and {{c1::Lyon::city}} are in {{c2::France}}.';
  const settings={new_per_day:10,reviews_per_day:20,rollover_hour:0,time_zone:'UTC',learn_ahead_minutes:10};
  const project={id:'p1',title:'Geography',slug:'geography',status:'active',system:false};
  async function faces(type:string,front:string,back:string,ord:number){
    const note={id:'n1',no:7,project_id:project.id,status:'active',type,front,back};
    const card={id:'c'+ord,note_id:note.id,ord,state:2,version:1,due:'2020-01-01T09:00:00Z'};
    const c=fakeContext({projects:[project],notes:[note],cards:[card],settings:[settings]},[],{project:true});
    return (await review(c,{project:'geography'})).split(' Front: ')[1];
  }
  assert.equal(await faces('basic','Q','A',1),'Q / Back: A');
  assert.equal(await faces('reverse','Q','A',2),'A / Back: Q');
  assert.equal(await faces('cloze',premise,'',1),'[capital] and [city] are in France. / Back: Paris and Lyon are in France.');
  assert.equal(await faces('cloze',premise,'',2),'Paris and Lyon are in […]. / Back: Paris and Lyon are in France.');
  const tex=String.raw`{{c1::\frac{a}{b}::ratio}} = x`;
  assert.equal(await faces('cloze',tex,'Extra explanation',1),String.raw`[ratio] = x / Back: \frac{a}{b} = x`+'\nExtra explanation');
});
