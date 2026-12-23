import {isObject,uuid,type JsonObject} from '../mcp/life-schema.ts';

type Owner={p_owner:string;p_auth_session:string};
type WakePort={
  owner:(request:Request)=>Promise<Owner|null>;
  command:(args:JsonObject)=>Promise<JsonObject>;
  wrappingKey:()=>string|undefined;
  post:(url:string,options:RequestInit)=>Promise<Response>;
};
const task=/^trig_[A-Za-z0-9]{1,123}$/;
const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*',
  'Access-Control-Allow-Methods':'OPTIONS, POST','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-region'};
const answer=(status:string,code=200)=>Response.json({status},{status:code,headers});
const bytes=(value:string)=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const ascii=(data:Uint8Array)=>btoa(String.fromCharCode(...data));
const encode=(text:string)=>new TextEncoder().encode(text);

// A stolen database backup cannot supply a fire credential. Bind the
// ciphertext to this Owner and this exact trigger, even across key removal.
async function vault(secret:string,owner:string,trigger:string) {
  const raw=bytes(secret);
  if (raw.length!==32) throw Error('Unavailable');
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  const additionalData=encode(JSON.stringify([owner,trigger]));
  return {
    async seal(token:string) {
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,encode(token));
      return ascii(iv)+'.'+ascii(new Uint8Array(cipher));
    },
    async open(envelope:string) {
      const [iv,data]=envelope.split('.');
      return new TextDecoder().decode(await crypto.subtle.decrypt(
        {name:'AES-GCM',iv:bytes(iv),additionalData},key,bytes(data)));
    },
  };
}
function retryAfter(value:string|null) {
  const seconds=value&&/^\d+$/.test(value)?Number(value):value?Math.ceil((Date.parse(value)-Date.now())/1000):NaN;
  return Number.isFinite(seconds)?Math.max(1,Math.min(86400,seconds)):undefined;
}

export async function serveWake(req:Request,port:WakePort) {
  if (req.method==='OPTIONS') return new Response(null,{status:204,headers});
  if (req.method!=='POST') return answer('unavailable',405);
  if (!req.headers.get('Content-Type')?.toLowerCase().startsWith('application/json') ||
    Number(req.headers.get('Content-Length'))>8192) return answer('unavailable',400);
  try {
    const owner=await port.owner(req);
    if (!owner) return answer('unavailable',403);
    const raw=await req.text();
    if (raw.length>8192) return answer('unavailable',400);
    const body:unknown=JSON.parse(raw);
    if (!isObject(body)) return answer('unavailable',400);
    const key=port.wrappingKey();
    if (!key) return answer('unavailable',503);
    if (body.op==='setup' && Object.keys(body).length===3 &&
        typeof body.trigger==='string' && task.test(body.trigger) &&
        typeof body.token==='string' && /^[A-Za-z0-9_.~-]{16,4096}$/.test(body.token)) {
      const store=await vault(key,owner.p_owner,body.trigger);
      const saved=await port.command({...owner,p_op:'setup',p_trigger:body.trigger,p_envelope:await store.seal(body.token)});
      return answer(saved.status==='configured'?'configured':'unavailable');
    }
    if (body.op!=='fire'||Object.keys(body).length!==2||typeof body.call_id!=='string'||!uuid.test(body.call_id))
      return answer('unavailable',400);
    const context={...owner,p_call:body.call_id};
    const claim=await port.command({...context,p_op:'claim'});
    if (claim.status==='often') return answer('often');
    if (claim.status!=='claimed'||typeof claim.trigger!=='string'||!task.test(claim.trigger)||
      typeof claim.envelope!=='string'||typeof claim.place!=='string'||
      !['today','life','tutor','web','widget','routine'].includes(claim.place)) return answer('unavailable');
    // A timeout may mean the session started. Neither the client nor this
    // function replays the non-idempotent fire, even on a network error.
    let status='unavailable',retry:number|undefined;
    try {
      const token=await (await vault(key,owner.p_owner,claim.trigger)).open(claim.envelope);
      status='uncertain';
      const response=await port.post('https://api.anthropic.com/v1/claude_code/routines/'+claim.trigger+'/fire',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{Authorization:'Bearer '+token,'anthropic-version':'2023-06-01','Content-Type':'application/json'},
        body:JSON.stringify({text:JSON.stringify({call_id:body.call_id,place:claim.place})}),
      });
      if (response.status===200) {
        const result:unknown=await response.json();
        if (isObject(result) && typeof result.claude_code_session_id==='string' && result.claude_code_session_id &&
            typeof result.claude_code_session_url==='string' && result.claude_code_session_url) return answer('waiting');
      } else if (response.status===429) {
        retry=retryAfter(response.headers.get('Retry-After'));
        status='often';
      } else if (response.status===401 || response.status===403) status='replace';
      else if (response.status>=400 && response.status<500) status='unavailable';
    } catch { /* An error may include request headers. Never return or log it. */ }
    await port.command({...context,p_op:status==='replace'?'unavailable':status,...(retry&&{p_retry:retry})}).catch(()=>undefined);
    return answer(status);
  } catch {return answer('unavailable',503);}
}
