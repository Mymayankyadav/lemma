import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { admin, adminClient } from './db.ts';
import { browserAgenda,browserPracticeResult } from './agenda-http.ts';
import { readAgenda, openPractice, recordPractice, validPracticeRequest } from './agenda.ts';
import { createMcpHandler } from './deps.ts';
import { buildServer } from './server.ts';
import { selftest } from './selftest.ts';
import { mcpCorsHeaders as cors,mcpPreflight } from './http-cors.ts';
import {serveTutor} from './tutor-profile.ts';
import {tutorConnector} from './tutor-connector.ts';
import {readerConnector} from './reader-connector.ts';
import {readerSelftest} from './reader-selftest.ts';
import { serveMoney, serveMoneyAppEvaluation, validatedMoneyCaller } from './money-profile.ts';
import { serveLifeEdge } from './life-edge.ts';
import { serveLifeRules } from './life-rules-edge.ts';
import { serveLifeDeviceResult } from './life-device-edge.ts';
import { handleMoneyWorker } from '../money-engine/handler.ts';
import { handleMoneySync } from '../money-sync/handler.ts';

type ConnectorOwner={userId:string;reader:boolean;until:number};
const cache=new Map<string,ConnectorOwner>();
function equal(a:string,b:string):boolean{
  const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);
  let diff=x.length^y.length;
  for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i]||0)^(y[i]||0);
  return diff===0;
}
async function owner(secret:string):Promise<ConnectorOwner|null>{
  const now=Date.now(),cached=cache.get(secret);
  if(cached&&cached.until>now)return cached;
  const db=admin();
  // Pre-authentication lookup is necessarily unscoped; after this every request uses user_id.
  // Do not use an indexed equality timing oracle for secrets.
  const {data,error}=await db.from('settings').select('user_id,connector_secret,flags').limit(100);
  if(error)throw new Error('Owner lookup failed');
  const match=(data||[]).find((s:any)=>equal(s.connector_secret,secret));
  if(!match)return null;
  const connected={userId:match.user_id,reader:match.flags?.reader===true,until:now+60000};
  cache.set(secret,connected);
  return connected;
}
Deno.serve(async (req:Request)=>{
  const path=new URL(req.url).pathname.split('/');
  const i=path.indexOf('mcp');
  if (i >= 0 && path[i + 1] === 'life' && path[i + 2] === 'rules' && path.length === i + 3) {
    return Deno.env.get('LIFE_MCP_ENABLED') === 'true' ? serveLifeRules(req) : new Response(null, {status: 404});
  }
  if (i >= 0 && path[i + 1] === 'life' && path[i + 2] === 'device-result' && path.length === i + 3) {
    return Deno.env.get('LIFE_MCP_ENABLED') === 'true' ? serveLifeDeviceResult(req) : new Response(null,{status:404});
  }
  if (i >= 0 && path[i + 1] === 'life' && (path.length === i + 2 ||
      (path.length === i + 4 && path[i + 2] === '.well-known' && path[i + 3] === 'oauth-protected-resource'))) {
    return serveLifeEdge(req);
  }
  if (i >= 0 && path[i + 1] === 'money-sync') return handleMoneySync(req);
  if (i >= 0 && path[i + 1] === 'money-worker' && path.length === i + 2) return handleMoneyWorker(req);
  if(req.method==='OPTIONS')return mcpPreflight();
  if(i>=0&&path.length===i+2&&['agenda','practice-question','practice-result'].includes(path[i+1])){
    const verifyUser=async (token:string)=>{
      const {data,error}=await adminClient().auth.getUser(token);
      return error ? null : data.user;
    };
    if(path[i+1]==='practice-result')return browserPracticeResult(req,{verifyUser,
      record:async(userId,request)=>recordPractice({db:admin(),userId},request)},cors);
    const delivery=path[i+1]==='practice-question',requestId=req.headers.get('Idempotency-Key');
    if(delivery&&!validPracticeRequest(requestId))return new Response(null,{status:400,headers:cors});
    return browserAgenda(req,{
      verifyUser,
      read:async userId=>delivery?openPractice({db:admin(),userId},requestId!):readAgenda({db:admin(),userId}),
    },cors);
  }
  const secret=i>=0?path[i+1]:null;
  try{
    if ((secret === 'money' || secret === 'money-app-evaluate') && path.length === i + 2) {
      if (secret === 'money' && Deno.env.get('MONEY_MCP_ENABLED') !== 'true') return new Response(null, { status: 404, headers: cors });
      const verify = (token: string) => validatedMoneyCaller(token, candidate => adminClient().auth.getUser(candidate));
      const response = secret === 'money'
        ? await serveMoney(req, admin(), verify) : await serveMoneyAppEvaluation(req, admin(), verify);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value);
      headers.set('Cache-Control', 'no-store');
      return new Response(response.body, { status: response.status, headers });
    }
    if(secret==='tutor'&&path.length===i+2){
      const response=await serveTutor(req,admin());
      const headers=new Headers(response.headers);
      for(const [k,v] of Object.entries(cors))headers.set(k,v);
      headers.set('Cache-Control','no-store');
      return new Response(response.body,{status:response.status,headers});
    }
    if(!secret||!(/^[0-9a-f]{48}$/i.test(secret)))return new Response(null,{status:404,headers:cors});
    const connected=await owner(secret);
    if(!connected)return new Response(null,{status:404,headers:cors});
    const c={db:admin(),userId:connected.userId};
    const reader=connected.reader?readerConnector(c,secret,req.signal):undefined;
    if(path[i+2]==='selftest'&&path.length===i+3){
      if(req.method!=='GET')return new Response(null,{status:405,headers:cors});
      const q=new URL(req.url).searchParams.get('part');
      const readerCheck=q!=='2'&&q!=='3'&&q!=='4'?await readerSelftest(c,reader):null;
      const result=await selftest(c,q==='1'?1:q==='2'?2:q==='3'?3:q==='4'?4:'all');
      if(readerCheck){result.steps.unshift(readerCheck);result.expected++;result.ok&&=readerCheck.ok;}
      return Response.json(result,{status:result.ok?200:500,headers:cors});
    }
    if(path.length!==i+2)return new Response(null,{status:404,headers:cors});
    const handler=createMcpHandler(()=>buildServer(c,tutorConnector(c,secret,req.signal),reader));
    const response=await handler.fetch(req);
    const headers=new Headers(response.headers);
    for(const [k,v] of Object.entries(cors))headers.set(k,v);
    headers.set('Cache-Control','no-store');
    return new Response(response.body,{status:response.status,headers});
  }catch{
    // Never echo credentials or internal connection errors to unauthenticated callers.
    return Response.json({error:'Connector temporarily unavailable'},{status:503,headers:cors});
  }
});
