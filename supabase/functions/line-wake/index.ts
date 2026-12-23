import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import {adminClient} from '../mcp/db.ts';
import {lifeOwner} from '../mcp/life-owner.ts';
import {isObject} from '../mcp/life-schema.ts';
import {serveWake} from './handler.ts';

Deno.serve(request=>{
  const db=adminClient();
  const issuer=(Deno.env.get('LIFE_MCP_PUBLIC_SUPABASE_URL')??Deno.env.get('SUPABASE_URL'))?.replace(/\/$/,'')+'/auth/v1';
  return serveWake(request,{
    owner:req=>lifeOwner(req,db,issuer),
    wrappingKey:()=>Deno.env.get('LINE_WAKE_KEY'),
    command:async args=>{
      const {data,error}=await db.rpc('life_line_fire',args);
      if (error||!isObject(data)) throw Error('Unavailable');
      return data;
    },
    post:(url,options)=>fetch(url,options),
  });
});
