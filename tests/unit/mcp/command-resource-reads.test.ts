import {readFileSync} from 'node:fs';
import {describe,expect,it,vi} from 'vitest';
import {get,search} from '../../../supabase/functions/mcp/tools/read';
import {examFixture,other,owner} from './exam-fixture';

vi.mock('../../../supabase/functions/mcp/deps.ts',()=>({createClient:vi.fn()}));

const {resources:registry}=JSON.parse(readFileSync('docs/v6/capability-registry/lemma_command_resources.json','utf8'));

describe('BUG1793 registered command resource reads',()=>{
 it('advertises card schedule commands and the dedicated Atlas reads',async()=>{
  const {context}=examFixture({lemma_command_resources:registry});
  const {resources}: {resources:{resource:string}[]}=JSON.parse(await get(context,{what:'resources'}));
  expect(resources.find(row=>row.resource==='card_schedule'))
   .toMatchObject({operations:['reschedule','reset'],readMode:'command-only'});
  for(const resource of ['atlas_settings','atlas_concepts']){
   expect(resources.find(row=>row.resource===resource))
    .toMatchObject({operations:['update'],readMode:'get-only'});
  }
 });

 it('rejects get and search for card_schedule at the registry',async()=>{
  const {context,reads}=examFixture({lemma_command_resources:registry},{fail:'card_schedule'});
  const message='card_schedule is command-only. Use study with a registered operation.';
  await expect(get(context,{what:'card_schedule'})).rejects.toThrow(message);
  await expect(search(context,{resource:'card_schedule',query:'schedule'})).rejects.toThrow(message);
  expect(reads.map(read=>read.table)).toEqual(['lemma_command_resources','lemma_command_resources']);
 });

 it('reads Atlas settings for the owner and directs search callers to get',async()=>{
  const atlas={threshold_p:0.82};
  const {context,reads}=examFixture({lemma_command_resources:registry, settings:[
   {user_id:other,time_zone:'UTC',flags:{},atlas:{threshold_p:0.5}},
   {user_id:owner,time_zone:'UTC',flags:{},atlas},
  ]},{fail:'atlas_settings'});
  expect(JSON.parse(await get(context,{what:'atlas_settings'}))).toEqual(atlas);
  await expect(search(context,{resource:'atlas_settings',query:'threshold'}))
   .rejects.toThrow('Read atlas_settings using get(what=atlas_settings).');
  expect(reads.some(read=>read.table==='atlas_settings')).toBe(false);
 });
});
