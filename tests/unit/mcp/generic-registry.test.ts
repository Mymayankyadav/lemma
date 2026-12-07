import {describe,expect,it,vi} from 'vitest';
import {registeredResources} from '../../../supabase/functions/mcp/tools/registry';
import {study} from '../../../supabase/functions/mcp/tools/study';
import type {Context} from '../../../supabase/functions/mcp/db';
import {readFileSync} from 'node:fs';

const OWNER='11111111-1111-4111-8111-111111111111';
const base={operationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 schemaVersion:1 as const,resource:'future_journal',operation:'archive',
 target:{id:'22222222-2222-4222-8222-222222222222'},
 expectedVersion:2,patch:{}};
const metadata=[
 {resource:'day_plans',mcp_ok:true,schema:{operations:['create','close'],fields:['plan_date','ritual']}},
 {resource:'future_journal',mcp_ok:true,schema:JSON.stringify({
  operations:['record','archive'],fields:['title','note']})},
];
const context=()=>{
 const rpc=vi.fn().mockResolvedValue({data:{status:'ok',actionNo:12},error:null});
 const from=vi.fn().mockReturnValue({
  select:(_fields:string)=>({
   eq:(_field:string,_value:unknown)=>({
    order:(_field:string,_options:unknown)=>({
     limit:async(_limit:number)=>({data:metadata,error:null}),
    }),
   }),
  }),
 });
 return {c:{userId:OWNER,db:{rpc,from}} as unknown as Context,rpc,from};
};
describe('N37 registered MCP metadata and generic command',()=>{
 it('routes unknown registered resource to service-role mcp_command without changing envelope',async()=>{
  const {c,rpc}=context();
  const value=await study(c,{command:base,client:'chatgpt'});
  expect(value).toEqual({status:'ok',actionNo:12});
  expect(rpc).toHaveBeenCalledWith('mcp_command',{
   p_user:OWNER,p_source:'chatgpt',p:base,
  });
  expect(rpc).toHaveBeenCalledTimes(1);
 });
 it('retains legacy bridge selection for study and task resources',async()=>{
  const {c,rpc}=context();
  for(const resource of ['study_entries','calendar_blocks','study_intervals','tasks']){
   await study(c,{command:{...base,resource,operation:'create'}});
  }
  expect(rpc.mock.calls.map(c=>c[0])).toEqual([
   'mcp_study_command','mcp_study_command','mcp_study_command','mcp_task_command',
  ]);
 });
 it('rejects untrusted resource identifiers before any RPC',async()=>{
  const {c,rpc}=context();
  for(const resource of ['bad;drop','../settings','','A'.repeat(64)]){
   await expect(study(c,{command:{...base,resource}})).rejects.toThrow(/Invalid/);
  }
  expect(rpc).not.toHaveBeenCalled();
 });
 it('lists only registered service-capable schemas with the tool registry helper',async()=>{
  const {c,from}=context();
  const result=JSON.parse(await registeredResources(c));
  expect(result.resources).toEqual([
   {resource:'day_plans',operations:['create','close'],fields:['plan_date','ritual']},
   {resource:'future_journal',operations:['record','archive'],fields:['title','note']},
  ]);
  expect(from).toHaveBeenCalledWith('lemma_command_resources');
  expect(from).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(result)).not.toMatch(/command_fn|user_id|token|secret/i);
 });
 it('keeps 24 MCP tool names with an additive resources enum inside get',()=>{
  const source=readFileSync('supabase/functions/mcp/server.ts','utf8');
  expect(source).toContain("'calendar_blocks','tasks','resources'");
  const read=readFileSync('supabase/functions/mcp/tools/read.ts','utf8');
  expect(read).toContain("if(a.what==='resources')return registeredResources(c)");
  expect(source.match(/registerTool\('study'/g)).toHaveLength(1);
  expect(source).not.toContain("registerTool('resources'");
 });
 // Incident #1402: the deployed registry has camelCase command fields (reviewedAt, hintLevel, ...); listing the
 // resources threw "Malformed registered resource field or operation" and failed the deploy's MCP smoke test.
 it('lists every registered resource of the repository manifest, camelCase fields included',async()=>{
  const manifest=JSON.parse(readFileSync('docs/v6/capability-registry/lemma_command_resources.json','utf8')).resources as
   {resource:string;mcp_ok:boolean;schema:unknown}[];
  const rows=manifest.filter(row=>row.mcp_ok);
  const db={from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:rows,error:null})})})})})};
  const result=JSON.parse(await registeredResources({userId:OWNER,db} as unknown as Context));
  expect(result.resources.map((x:{resource:string})=>x.resource).sort()).toEqual(rows.map(row=>row.resource).sort());
  const review=result.resources.find((x:{resource:string})=>x.resource==='review_corrections');
  expect(review.fields).toEqual(expect.arrayContaining(['reviewedAt','durationMs','replacementState','schedulerParams']));
  expect(review).toMatchObject({readMode:'get-only',expectedVersion:{required:false,resource:'cards',field:'version'}});
  const session=result.resources.find((x:{resource:string})=>x.resource==='session_event_corrections');
  expect(session.fields).toEqual(expect.arrayContaining(['hintLevel','occurredAt']));
 });
 it('still rejects a malformed field or operation name',async()=>{
  const bad=(schema:unknown)=>({from:()=>({select:()=>({eq:()=>({order:()=>({limit:async()=>({data:[{resource:'x',mcp_ok:true,schema},],error:null})})})})})});
  for(const schema of [{fields:['a;b'],operations:['create']},{fields:['ok'],operations:['Create']},{fields:['1x'],operations:['create']}])
   await expect(registeredResources({userId:OWNER,db:bad(schema)} as unknown as Context)).rejects.toThrow(/Malformed/);
 });
});
