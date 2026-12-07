import {describe,expect,it,vi} from 'vitest';
import type {Context} from '../../../supabase/functions/mcp/db';
import {readerConnector} from '../../../supabase/functions/mcp/reader-connector';

// Keep the actual server callbacks and resource query. Only the Deno transport
// and schema registration boundary are replaced for this Node routing test.
vi.mock('../../../supabase/functions/mcp/deps.ts',()=>{
  const schema=()=>{
    const standard={jsonSchema:{input:()=>({}),output:()=>({})}};
    const value:object=new Proxy({}, {get:(_target,key)=>key==='~standard'?standard:()=>value});
    return value;
  };
  return {
    z:new Proxy({}, {get:()=>schema}),
    createClient:vi.fn(),
    McpServer:class {
      handlers=new Map();
      registerTool(name:string,_options:unknown,handler:unknown){this.handlers.set(name,handler);}
    },
  };
});
import {buildServer} from '../../../supabase/functions/mcp/server';

type ToolResult={isError?:boolean;content:{type:string;text:string}[]};
type RegisteredServer={handlers:Map<string,(args:object,context:object)=>Promise<ToolResult>>};

function setup(readerEnabled:boolean,queryError:string|null=null){
  const rpc=vi.fn(async()=>({data:null,error:null}));
  const query={select:()=>query,eq:()=>query,order:()=>query,
    limit:async()=>({data:[],error:queryError?{message:queryError}:null})};
  const c:Context={userId:'a1fdbfba-7f0b-4cc5-a465-2fca94128bfa',db:{rpc,from:()=>query}};
  const reader=readerEnabled?readerConnector(c,'a'.repeat(48)):undefined;
  const server=buildServer(c,undefined,reader) as unknown as RegisteredServer;
  const get=()=>server.handlers.get('get')!({what:'resources'}, {mcpReq:{signal:new AbortController().signal}});
  return {c,rpc,get};
}

describe('reader resource discovery connection status',()=>{
  it.each([false,true])('marks a successful first discovery as connected with reader=%s',async enabled=>{
    const {c,rpc,get}=setup(enabled);
    const response=await get();
    expect(response.isError).not.toBe(true);
    const resources=JSON.parse(response.content[0].text);
    expect(Boolean(resources.reader)).toBe(enabled);
    if(enabled)expect(resources.reader.figureLimit).toEqual({bytes:65536,
      measure:'UTF-8 bytes of PostgreSQL jsonb::text, including separator spaces',appliesTo:['spec','figure']});
    expect(rpc).toHaveBeenCalledExactlyOnceWith('mcp_seen',{p_user:c.userId});
  });

  it('does not mark failed discovery as a successful connection',async()=>{
    const {rpc,get}=setup(true,'Registry unavailable');
    const response=await get();
    expect(response.isError).toBe(true);
    expect(response.content[0].text).toBe('Registry unavailable');
    expect(rpc).not.toHaveBeenCalled();
  });
});
