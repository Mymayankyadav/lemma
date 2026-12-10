// @vitest-environment node
import {describe,expect,it,vi} from 'vitest';
vi.mock('../../../supabase/functions/mcp/deps.ts',()=>({createClient:()=>({}),McpServer:class{},createMcpHandler:()=>({}),z:{}}));
import {fingerprint} from '../../../supabase/functions/_shared/adaptive/items.ts';
import {saveProgress} from '../../../supabase/functions/mcp/tools/write';
import {fakeContext} from './fakedb';
import cases from '../../fixtures/bug2109-item-identities.json';

describe('BUG2109 hardened item identities',()=>{
  it.each(cases)('$name (note $note)',async({groups})=>{
    const keys=[];
    for(const group of groups){
      const identities=await Promise.all(group.map(fingerprint));
      expect(new Set(identities).size,group.join('\n')).toBe(1);
      keys.push(identities[0]);
    }
    expect(new Set(keys).size).toBe(groups.length);
  });

  it.each(cases)('production progress payload: $name',async({groups})=>{
    const context={...fakeContext({
      projects:[{id:'p',slug:'algebra',title:'Algebra',status:'active',system:false}],
      sessions:[{id:'s',project_id:'p',number:1,state:'open'}],checkpoints:[],sources:[],
      settings:[{connector_last_client:'claude'}],
    }),batch:[] as any[]};
    for(const item of groups.flat()){
      await saveProgress(context,{project:'algebra',session:'S1',events:[{kind:'attempt',text:'Answered',item}]});
    }
    const events=context.batch.filter(command=>command.fn==='save_progress')
      .flatMap(command=>command.args.p_payload.events as {item:string;item_identity:string}[]);
    expect(events.map(event=>event.item)).toEqual(groups.flat());
    const keys=[];
    let offset=0;
    for(const group of groups){
      const identities=events.slice(offset,offset+group.length).map(event=>event.item_identity);
      expect(identities.every(identity=>/^v3-[0-9a-f]{36}$/.test(identity))).toBe(true);
      expect(new Set(identities).size,group.join('\n')).toBe(1);
      keys.push(identities[0]);
      offset+=group.length;
    }
    expect(new Set(keys).size).toBe(groups.length);
  });
});
