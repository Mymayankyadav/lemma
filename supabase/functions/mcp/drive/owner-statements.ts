import snapshotSchema from '../../../../contracts/v2/drive-tab-snapshot.schema.json' with {type:'json'};
import {verifyEnrolledP256} from '../../../../src/features/security/rules/signature.ts';
import {deviceStatementFrame,hasUniqueJsonMembers} from '../life-device-signature.ts';
import type {LifeDatabase} from '../life-gateway.ts';
import {isObject,matchesInput,uuid,type InputSchema,type JsonObject} from '../life-schema.ts';
import {appointmentStatus,checkedCase} from './security-case.ts';
import {questionFor} from './security-assess.ts';
import {denyReasons,ownerReasons} from './security-route.ts';
import {validBinding} from './decisions.ts';
import {eventBody,ownerAnswer,phoneEvents} from './events.ts';
import {driveRpc} from './records.ts';
import {workflowArgs,workflowPhone} from './workflow-phone.ts';
import {driveRef,isDriveRef} from './refs.ts';
import {mintWorkspaceUpload,type WorkspaceUploadConfig} from './workspace-upload.ts';

const operations:Record<string,string[]>={
  'drive-decision-v1':['approve','deny'],
  'drive-participant-v1':['confirm','decline','revoke','grant_scope','revoke_file_read'],
  'security-appointment-v1':['confirm','decline','revoke','replace'],
  'security-case-release-v1':['release','handle_myself'],
};
const transport='lemma.drive-device.v1';
const hex=/^[0-9a-f]{64}$/;
const id=(v:unknown):v is string=>typeof v==='string' && uuid.test(v) && v===v.toLowerCase();
const integer=(v:unknown,min=1,max=2147483647)=>typeof v==='number' && Number.isSafeInteger(v) && v>=min && v<=max;
const bounded=(v:unknown,max:number)=>typeof v==='string' && v.trim().length>0 && v.length<=max;
const keys=(o:JsonObject,required:string[],optional:string[]=[])=>required.every(k=>Object.hasOwn(o,k)) &&
  Object.keys(o).every(k=>required.includes(k)||optional.includes(k));
const revisionFields=['ref','revision','digest','generation'];
const validRevision=(v:JsonObject)=>isDriveRef(v.ref) && integer(v.revision) && integer(v.generation,0) &&
  typeof v.digest==='string' && hex.test(v.digest);

type Owner={p_owner:string;p_auth_session:string};
const DRIVE_WORKSPACE_BUCKET='drive-workspace';
type ClaimStorage={from(bucket:string):{
  createSignedUrl(path:string,seconds:number):PromiseLike<{data:{signedUrl:string}|null;error:unknown}>;
}};
type SignedInput={db:LifeDatabase;storage?:ClaimStorage;caller:Owner;json:string;signature:string;signal:AbortSignal};

function parse(json:string) {
  if (json.length>16384 || !json.isWellFormed()) return null;
  let v:unknown;
  try {v=JSON.parse(json);} catch {return null;}
  if (!isObject(v) || !hasUniqueJsonMembers(json,true) || !matchesInput({type:'object'},v) ||
    !id(v.device_id) || !id(v.statement_id) || typeof v.expires_at!=='string' ||
    !matchesInput({type:'string',format:'date-time'},v.expires_at) || !v.expires_at.endsWith('Z') ||
    Date.parse(v.expires_at)<=Date.now() || Date.parse(v.expires_at)>Date.now()+30*60_000) return null;
  return v;
}

async function authenticate(domain:string,input:SignedInput,body:JsonObject,approval:boolean) {
  const {caller,db,json,signature,signal}=input;
  if (!id(caller.p_owner) || !id(caller.p_auth_session) || !id(body.device_id) || !id(body.statement_id)) return null;
  const authority=await driveRpc(db,'drive_device_authority',{...caller,p_device:body.device_id,
    p_enrollment:approval ? body.enrollment_id : null},signal);
  if (!isObject(authority) || typeof authority.publicKey!=='string' || typeof authority.keyId!=='string' ||
      (approval && authority.keyId!==body.key_id)) return null;
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(json)));
  const bytes=deviceStatementFrame(domain+'\0',caller.p_owner,body.device_id,body.statement_id,null,hash);
  return await verifyEnrolledP256(authority.publicKey,authority.keyId,signature,bytes) ? authority.keyId : null;
}

function validScope(scope:unknown) {
  if (!isObject(scope)) return false;
  const required=['resource','resource_ref','access'];
  if (scope.resource==='file') return keys(scope,[...required,'file_version']) &&
    isDriveRef(scope.resource_ref) && integer(scope.file_version) && (scope.access==='read'||scope.access==='upload');
  if (scope.resource!=='site' || !keys(scope,[...required,'site']) || scope.access!=='read_page' ||
      !id(scope.resource_ref) || typeof scope.site!=='string' || scope.site.length>255 ||
      !/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?$/.test(scope.site)) return false;
  try {return new URL(scope.site).origin===scope.site;} catch {return false;}
}

export async function verifyOwnerStatement(domain:string,statement:SignedInput) {
  const body=parse(statement.json);
  if (!body || !Object.hasOwn(operations,domain) || body.domain!==domain ||
    !keys(body,['domain','device_id','enrollment_id','key_id','statement_id','task','expires_at','action',...revisionFields,
      ...(body.action==='grant_scope'||body.action==='revoke_file_read'?['scope']:[]),
      ...('candidate_digest' in body && domain==='drive-decision-v1'?['candidate_digest']:[])]) ||
    ('candidate_digest' in body && (typeof body.candidate_digest!=='string' || !hex.test(body.candidate_digest))) ||
    (body.action==='grant_scope' && !validScope(body.scope)) ||
    (body.action==='revoke_file_read' && (!validScope(body.scope) || !isObject(body.scope) ||
      body.scope.resource!=='file' || body.scope.access!=='read')) ||
    typeof body.action!=='string' || !operations[domain].includes(body.action) ||
    !id(body.enrollment_id) || !isDriveRef(body.task) || !validRevision(body)) return null;
  return await authenticate(domain,statement,body,true) ? body : null;
}

function deviceArgs(op:string,args:JsonObject):JsonObject|null {
  if (op.startsWith('workflow_')) return workflowArgs(op,args)?args:null;
  switch(op) {
    case 'create':
      return keys(args,['title','goal'],['brief']) && bounded(args.title,80) && bounded(args.goal,500) &&
        (!('brief' in args) || bounded(args.brief,500)) ? args : null;
    case 'session_start': case 'session_end':
      return keys(args,['browser_session_ref','generation']) && id(args.browser_session_ref) &&
        integer(args.generation,op==='session_start'?0:1) ? args : null;
    case 'status': case 'stop': return keys(args,[]) ? args : null;
    case 'events': return keys(args,[],['after']) && (!('after' in args) || integer(args.after,0,Number.MAX_SAFE_INTEGER)) ? args : null;
    case 'tab': {
      const {tab_ref,generation,snapshot}=args;
      if (!keys(args,['tab_ref','generation','snapshot']) || !integer(generation) ||
          typeof tab_ref!=='string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(tab_ref)) return null;
      if (snapshot===null) return args;
      if (!isObject(snapshot) || !matchesInput(snapshotSchema as unknown as InputSchema,snapshot) ||
          ('policy_request' in snapshot && (!isObject(snapshot.policy_request) || !Array.isArray(snapshot.policy_facts) ||
            !validRevision({...snapshot.policy_request,generation})))) return null;
      const {profile,tab_version,site,frame,field,recipient,policy_facts}=snapshot;
      if (Array.isArray(policy_facts) && new Set(policy_facts).size!==policy_facts.length) return null;
      return validBinding({tab_ref,generation,profile,tab_version,site,frame,field,recipient}) ? args : null;
    }
    case 'say': {
      const {text,to,answer_to,...context}=args;
      if (!Array.isArray(to) || to.length>32 || !to.every(isDriveRef) || !bounded(text,2000) ||
         !keys(args,['text','to'],['answer_to','tab_ref','profile','generation']) ||
         ('answer_to' in args && !id(answer_to)) || (Object.keys(context).length &&
          (!bounded(context.tab_ref,128) || !['personal','private'].includes(String(context.profile)) ||
           !integer(context.generation)))) return null;
      return {...context,to,body:answer_to ? ownerAnswer(text,answer_to) : eventBody({kind:'message',text})};
    }
    case 'invite':
      if (args.role==='main') return keys(args,['role','inputs','output','reports_to']) &&
        Array.isArray(args.inputs) && !args.inputs.length && args.output===null && args.reports_to===null ? args : null;
      return keys(args,['role','inputs','output','reports_to']) && typeof args.role==='string' &&
        ['worker','reviewer','workspace'].includes(args.role) && Array.isArray(args.inputs) && args.inputs.length<=100 &&
        args.inputs.every(isDriveRef) && typeof args.output==='string' && ['derived','checkpoint','export'].includes(args.output) &&
        isDriveRef(args.reports_to) ? args : null;
    case 'offer':
      return keys(args,['name','sha256','size','mime','purpose']) && args.purpose==='source' && bounded(args.name,120) &&
        integer(args.size,1,20*1024*1024) && typeof args.sha256==='string' && hex.test(args.sha256) &&
        typeof args.mime==='string' && ['application/pdf','image/png','image/jpeg','image/webp','text/plain'].includes(args.mime)
        ? args : null;
    case 'claim': return keys(args,revisionFields) && validRevision(args) ? args : null;
    case 'read_by_claim': return keys(args,[...revisionFields,'claim']) && validRevision(args) && id(args.claim) ? args : null;
    case 'receipt': case 'reconcile': {
      const {policy_facts:facts,evidence,outcome}=args;
      if (!keys(args,[...revisionFields,'claim','outcome'],['evidence','policy_facts']) || !validRevision(args) ||
          !id(args.claim) || typeof outcome!=='string' || !['confirmed','failed','uncertain'].includes(outcome)) return null;
      const known:readonly string[]=[...denyReasons,...ownerReasons];
      if ('policy_facts' in args && (!Array.isArray(facts) || !facts.every(v=>typeof v==='string'&&known.includes(v)) ||
          new Set(facts).size!==facts.length || (outcome==='confirmed' && facts.length!==0))) return null;
      if ('evidence' in args && (outcome!=='confirmed' || !Array.isArray(facts) ||
          !isObject(evidence) || !keys(evidence,['name','size'],['acknowledgement']) ||
          !bounded(evidence.name,120) || !integer(evidence.size,1,20*1024*1024) ||
          ('acknowledgement' in evidence && !bounded(evidence.acknowledgement,500)))) return null;
      return args;
    }
    default: return null;
  }
}

async function claimFile(input:SignedInput,request:JsonObject,baseUrl?:string) {
  if (!input.storage || !baseUrl) return null;
  const authorize=(release:boolean)=>driveRpc(input.db,'drive_claim_file',{...request,p_release:release},input.signal);
  const row=await authorize(false);
  if (!isObject(row) || typeof row.path!=='string' || !/^admitted\/[A-Za-z0-9_-]{8,96}\/[A-Za-z0-9_-]{8,96}\/[A-Za-z0-9_-]{8,96}$/.test(row.path)
      || !isObject(request.p_statement) || row.path.split('/')[1]!==request.p_statement.task ||
      row.path.split('/')[2]!==row.file_ref || !isDriveRef(row.version_ref) ||
      !integer(row.file_version) || !bounded(row.name,120) || !integer(row.size,1,20*1024*1024) ||
      typeof row.mime!=='string' || !['application/pdf','image/png','image/jpeg','image/webp','text/plain'].includes(row.mime) ||
      typeof row.sha256!=='string' || !hex.test(row.sha256) || typeof row.expires!=='string') return null;
  const deadline=Date.parse(row.expires);
  const ttl=Math.min(60,Math.floor((deadline-Date.now())/1000)-1);
  if (!Number.isSafeInteger(ttl) || ttl<1) return null;
  const {data,error}=await input.storage.from(DRIVE_WORKSPACE_BUCKET).createSignedUrl(row.path,ttl);
  if (error || !data || typeof data.signedUrl!=='string') return null;
  const url=new URL(data.signedUrl);
  if (url.protocol!=='https:' || url.origin!==new URL(baseUrl).origin || url.username || url.password || url.hash ||
      url.pathname!=='/storage/v1/object/sign/'+DRIVE_WORKSPACE_BUCKET+'/'+row.path || !url.searchParams.get('token')) return null;
  // Never return a URL minted before a revoke, enrollment rotation or
  // concurrent release. The second call atomically consumes this claim.
  const latest=await authorize(true);
  if (!isObject(latest) || Object.keys(row).some(k=>latest[k]!==row[k]) || Date.now()+ttl*1000>deadline) return null;
  const {file_ref,file_version,sha256,name,size,mime}=row;
  return {file_ref,file_version,sha256,name,size,mime,url:url.href,expires_in:ttl};
}

export async function applyDriveStatement(input:SignedInput,approval:boolean,config?:WorkspaceUploadConfig) {
  const body=parse(input.json);
  if (!body) return null;
  const {caller,db,signal}=input;
  if (approval) {
    if (typeof body.domain!=='string') return null;
    const statement=await verifyOwnerStatement(body.domain,input);
    if (!statement) return null;
    const fileRead = body.domain === 'drive-participant-v1' && isObject(body.scope) &&
      body.scope.resource === 'file' && body.scope.access === 'read';
    return driveRpc(db,fileRead?'drive_helper_file':body.domain.startsWith('security-')?'drive_security_apply':'drive_owner_apply',
      {...caller,p_statement:statement},signal);
  }
  if (typeof body.op!=='string' || !isObject(body.args) ||
    !keys(body,['device_id','statement_id','expires_at','op','args',...(body.op==='create'?[]:['task'])]) ||
    (body.op!=='create' && !isDriveRef(body.task))) return null;
  const args=deviceArgs(body.op,body.args);
  if (!args) return null;
  const key=await authenticate(transport,input,body,false);
  if (!key) return null;
  const execution=['claim','receipt','reconcile','read_by_claim'].includes(body.op);
  const request={...caller,p_statement:{
    domain:transport,device_id:body.device_id,key_id:key,statement_id:body.statement_id,expires_at:body.expires_at,
    action:body.op,task:body.task,...(execution?args:{args}),
  }};
  if (body.op.startsWith('workflow_')) return workflowPhone(db,request,signal);
  if (body.op==='read_by_claim') return claimFile(input,request,config?.baseUrl);
  const operation=execution?'drive_phone_execution':body.op==='invite'?'drive_phone_workers':'drive_phone_action';
  const result=await driveRpc(db,operation,request,signal);
  if (body.op==='events') return phoneEvents(result,body.task);
  if (body.op==='status' && isObject(result)) {
    const security=await driveRpc(db,'drive_security_status',{p_owner:caller.p_owner,p_task:body.task,p_phone:body.device_id},signal);
    const pending=await driveRpc(db,'drive_phone_workers',request,signal);
    if (isObject(security)) {
      const {request,...appointment}=security;
      // Separate RPCs can span a revision. Never pair a preview with an
      // unrelated card, even when multiple tabs have the same origin.
      if (!isObject(request) || !Array.isArray(result.requests) || !result.requests.some(row=>
        isObject(row) && row.ref===request.ref && row.revision===request.revision && row.digest===request.digest &&
        row.state==='waiting' && row.review==='held')) return {...result,security:null,pending_workers:pending};
      appointmentStatus(appointment);
      if (isObject(security.case)) {
        const preview=checkedCase(security.case.preview);
        if (security.case.state==='clarification') {
          if (!id(security.case.answer_to)) throw new Error('Missing clarification');
          security.case.question=questionFor(preview.unknowns[0]);
          security.case.choices=['Yes','No'];
        }
      }
      return {...result,security:appointment,security_request:request,pending_workers:pending};
    }
    return {...result,security,pending_workers:pending};
  }
  if (body.op!=='offer') return result;
  if (!config || !isObject(result) || typeof result.expires!=='string') return null;
  const version=driveRef(result.version);
  const upload=await mintWorkspaceUpload(config,version,Date.parse(result.expires));
  const target=await driveRpc(db,'drive_file_upload_target',{p_version:version},signal);
  if (!isObject(target) || typeof target.expires!=='string' || !(Date.parse(target.expires)>=upload.deadline*1000) ||
     target.mime!==args.mime || target.size!==args.size) return null;
  return {file:driveRef(result.file),version,expires:result.expires,upload_url:upload.url,
    expires_in:Math.floor((upload.deadline*1000-Date.now())/1000)};
}
