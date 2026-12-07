// N37: dynamic, owner-scoped MCP discovery and bounded registered reads.
// All table identifiers come from service-only lemma_command_resources, never
// from caller-supplied table/function names. Context.userId comes from auth.
import type {Context} from '../db.ts';
import {isReaderResource,READER_OPERATIONS} from '../../_shared/reader-connector.ts';
import {READER_READS} from '../reader-read.ts';
import {readerFigureSchema} from '../../_shared/reader-figure.generated.ts';

const RESOURCE=/^[a-z][a-z0-9_]{0,60}$/;
// Incident #1402: registered write-fields are command payload keys, and two registered commands use camelCase
// (reviewedAt, hintLevel, ...). Resource and operation names stay lower-case; HIDDEN still filters secrets.
const FIELD=/^[A-Za-z][A-Za-z0-9_]{0,60}$/;
export const SAVED_TIME_OPERATIONS:Record<string,string[]>={
 study_entries:['create_manual','correct','split','void','restore']};
// Reject both flat and nested service metadata. A registered write-field is
// not automatically a safe output field (e.g. connectorSecret or access_token).
const HIDDEN=/(?:secret|token|password|credential|api_?key|private_?key)|^(?:user_id|userId|owner_id|ownerId)$/i;
const TEXT_FIELDS=['title','label','name','text','intent','description','body',
 'summary','note','front','back','response','status'];
const MAX_OFFSET=1_000_000;
type ReadMode='command-only'|'get-only';
// These registry names identify commands without a same-named relation.
// The get-only entries have dedicated readers rather than a generic table read.
const NON_TABLE_READ_MODES=new Map<string,ReadMode>([
 ['account_controls','command-only'],
 ['atlas_concepts','get-only'],
 ['atlas_graph_edits','command-only'],
 ['atlas_link_proposals','command-only'],
 ['atlas_settings','get-only'],
 ['card_schedule','command-only'],
 ['plan_conversions','command-only'],
 ['review_corrections','get-only'],
 ['session_event_corrections','command-only'],
 ['session_progress','command-only'],
]);
type RecordMap=Record<string,unknown>;
type Meta={resource:string;fields:string[];operations:string[];readMode?:ReadMode;
 expectedVersion?:{required:false;resource:'cards';field:'version'}};
type Cursor={v:1;mode:'get'|'search';resource:string;query:string|null;
 status:string|null;id:string|null;offset:number};
export type GenericMode='get'|'search';
export type GenericReadArgs={what?:string;resource?:string;id?:string;
 limit?:number;cursor?:string;query?:string;status?:string;project?:string;
 start?:string;end?:string;source?:string};
const safeStrings=(v:unknown,pattern:RegExp=RESOURCE):string[]=>
 Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'&&
   pattern.test(x)).slice(0,100):[];
function sanitize(value:unknown,depth=0):unknown{
 if(typeof value==='string')return value.slice(0,4000);
 if(value===null||typeof value!=='object')return value;
 if(depth>=5)return '[nested data omitted]';
 if(Array.isArray(value))return value.slice(0,100).map(x=>sanitize(x,depth+1));
 const out:Record<string,unknown>={};
 for(const [key,entry] of Object.entries(value as Record<string,unknown>).slice(0,120))
  if(!HIDDEN.test(key))out[key]=sanitize(entry,depth+1);
 return out;
}

function readSchema(row:RecordMap):Meta{
 const resource=row.resource;
 if(typeof resource!=='string'||!RESOURCE.test(resource)||row.mcp_ok!==true)
  throw Error('Malformed registered resource metadata');
 let raw=row.schema;
 if(typeof raw==='string'){
  try{raw=JSON.parse(raw)}catch{throw Error('Malformed resource schema')}
 }
 if(!raw||typeof raw!=='object'||Array.isArray(raw))
  throw Error('Malformed resource schema');
 const schema=raw as RecordMap;
 if(!Array.isArray(schema.fields)||!Array.isArray(schema.operations)||
  schema.fields.some(x=>typeof x!=='string'||!FIELD.test(x))||
  schema.operations.some(x=>typeof x!=='string'||!RESOURCE.test(x)))
  throw Error('Malformed registered resource field or operation');
 const readMode=NON_TABLE_READ_MODES.get(resource);
 return {resource,fields:safeStrings(schema.fields,FIELD),
  operations:safeStrings(schema.operations),...(readMode?{readMode}:{}),
  ...(resource==='review_corrections'?{expectedVersion:{required:false,resource:'cards',field:'version'}}:{})};
}
async function metadata(c:Context,resource:string):Promise<Meta>{
 if(!c.userId)throw Error('Authenticated owner required');
 if(!RESOURCE.test(resource))throw Error('Invalid registered resource');
 // Registry is readable only by the privileged Edge connector; it cannot
 // authorize a tenant row from another owner.
 const {data,error}=await c.db.from('lemma_command_resources')
  .select('resource,mcp_ok,schema').eq('resource',resource)
  .eq('mcp_ok',true).maybeSingle();
 if(error)throw Error(error.message);
 if(!data)throw Error('Unknown or disabled registered resource');
 return readSchema(data as RecordMap);
}
export async function registeredResources(c:Context,reader=false):Promise<string>{
 if(!c.userId)throw Error('Authenticated owner required');
 const {data,error}=await c.db.from('lemma_command_resources')
  .select('resource,mcp_ok,schema').eq('mcp_ok',true)
  .order('resource',{ascending:true}).limit(100);
 if(error)throw Error(error.message);
 if(!Array.isArray(data))throw Error('Invalid registered resource inventory');
 // N160: saved-time corrections run through study_command (N91) and are not in
 // the registry row, which is seeded and cannot be edited by a migration. They are
 // listed here so chat can discover them; study_command enforces them.
 // One malformed registry row must not fail the whole listing: list the good rows and name the bad ones.
 const resources:Meta[]=[];const skipped:{resource:string;reason:string}[]=[];
 for(const x of data as RecordMap[]){
  if(typeof x.resource==='string'&&isReaderResource(x.resource))continue;
  try{
   const meta=readSchema(x);
   const extra=SAVED_TIME_OPERATIONS[meta.resource];
   resources.push(extra?{...meta,operations:[...meta.operations,...extra.filter(o=>!meta.operations.includes(o))]}:meta);
  }catch(err){
   skipped.push({resource:typeof x.resource==='string'?x.resource.slice(0,61):'?',reason:err instanceof Error?err.message:'invalid'});
  }
 }
 // Nothing valid to list is still an error (a lone malformed row is not hidden); otherwise the good rows are listed.
 if(!resources.length&&skipped.length)throw Error(skipped[0].reason);
 return JSON.stringify({resources,...(skipped.length?{skipped}:{}),...(reader?{
  reader:{reads:[...READER_READS,'reader_next'],commands:READER_OPERATIONS,
   patchFields:{
    reader_layers:['source_id','layer','body','structure_version','refs','handoff'],
    reader_figures:['source_id','section_id','anchor','spec','caption'],
    reader_checks:['source_id','section_id or plan_id and block_id','questions'],
    reader_plans:['source_id','goal','ends_at','minutes','blocks','exam_id'],
    reader_turns:['handoff','claimId','generation','answer','refs','figure','check']
   },
   anchor:{exact:'quote or empty with page or offsets',prefix:'up to 64 characters',suffix:'up to 64 characters',page:'optional'},
   question:{id:'string',kind:'mcq|msq|short',prompt:'string',options:'2–8 distinct nonempty strings for every kind',
    answer:'one option for mcq, distinct options for msq, or free text for short',explanation:'string',anchor:'quote anchor'},
   planBlock:{id:'string',title:'string',section_ids:'UUIDs',minutes:'positive integer',
    state:'todo|doing|done|skipped',check_id:'optional UUID'},
   figureLimit:{bytes:65536,measure:'UTF-8 bytes of PostgreSQL jsonb::text, including separator spaces',appliesTo:['spec','figure']},
   figureV1:readerFigureSchema}
 }: {})});
}
const safeLike=(s:string)=>s.replace(/[\\%_]/g,'\\$&');
function pageLimit(raw:unknown,mode:GenericMode):number{
 const max=mode==='get'?50:8;
 const n=raw??(mode==='get'?20:5);
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<1||n>max)
  throw Error('Registered resource page limit must be 1..'+max);
 return n;
}
function cursorEncode(c:Cursor):string{
 // btoa expects Latin-1, but owner search terms may contain Greek/Devanagari
 // or other UTF-8 text. Encode the JSON as bytes before base64url.
 const bytes=new TextEncoder().encode(JSON.stringify(c));
 let binary='';
 for(const byte of bytes)binary+=String.fromCharCode(byte);
 return 'rg1:'+btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function cursorDecode(raw:unknown,base:Omit<Cursor,'offset'>):number{
 if(raw==null)return 0;
 if(typeof raw!=='string'||raw.length>4096||!/^rg1:[A-Za-z0-9_-]+$/.test(raw))
  throw Error('Invalid registered resource cursor');
 try{
  const token=raw.slice(4);
  const binary=atob(token.replace(/-/g,'+').replace(/_/g,'/')+
   '='.repeat((4-token.length%4)%4));
  const bytes=Uint8Array.from(binary,ch=>ch.charCodeAt(0));
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as Cursor;
  if(value.v!==1||value.mode!==base.mode||value.resource!==base.resource||
   value.query!==base.query||value.status!==base.status||value.id!==base.id||
   !Number.isSafeInteger(value.offset)||value.offset<0||value.offset>MAX_OFFSET)
   throw Error('Cursor filter mismatch');
  return value.offset;
 }catch{throw Error('Invalid registered resource cursor or filters')}
}
function projection(row:RecordMap,fields:readonly string[]):RecordMap{
 const allowed=new Set(['id','version',...fields.filter(f=>!HIDDEN.test(f))]);
 const visible:RecordMap={};
 for(const key of allowed){
  if(key in row) {
   const value=row[key];
   visible[key]=sanitize(value);
  }
 }
 return visible;
}
const record=(value:unknown):value is RecordMap=>!!value&&typeof value==='object'&&!Array.isArray(value);
async function reviewCorrectionSnapshot(c:Context,args:GenericReadArgs,mode:GenericMode):Promise<string>{
 if(mode!=='get')throw Error('Use get with an exact review ID for review corrections');
 if(['limit','cursor','query','status','project','start','end','source','depth','trail']
  .some(key=>(args as RecordMap)[key]!==undefined))
  throw Error('Review correction snapshots do not accept filters; use only what and id');
 const id=args.id;
 if(typeof id!=='string'||!/^[1-9][0-9]{0,18}$/.test(id)||BigInt(id)>9223372036854775807n)
  throw Error('Positive decimal review ID required');
 const {data,error}=await c.db.rpc('n239_mcp_review_correction_snapshot',{p_user:c.userId,p_review:id});
 if(error)throw Error(error.message);
 if(!record(data)||!record(data.review)||data.review.id!==id||!record(data.card)||
  typeof data.card.id!=='string'||data.card.id!==data.review.cardId||
  typeof data.card.version!=='number'||!Number.isSafeInteger(data.card.version)||data.card.version<1||
  data.expectedVersion!==data.card.version||
  typeof data.readAt!=='string')throw Error('Invalid review correction snapshot');
 const schedule=data.card.schedule;
 if(!record(schedule)||
  !['state','due','stability','difficulty','last_review','step','reps','lapses'].every(key=>key in schedule))
  throw Error('Invalid review correction snapshot schedule');
 return JSON.stringify({resource:'review_corrections',items:[data],total:1,nextCursor:null,
  guidance:'Use this card.version as expectedVersion while preparing the complete replacementState. After a conflict, reread and recompute the replacement before submitting a new operationId.'});
}
/** One exact filtered count plus an ordered owner-filtered page, at most 50
 * rows per call (8 for search). Never expose user_id or unknown columns. */
export async function readRegisteredResource(c:Context,args:GenericReadArgs,mode:GenericMode):Promise<string>{
 if(!c.userId)throw Error('Authenticated owner required');
 const raw=args as RecordMap;
 if(['owner','ownerId','user_id','userId'].some(k=>k in raw))
  throw Error('Registered reads use authenticated owner; omit owner arguments');
 const resource=(mode==='get'?args.what:args.resource)??'';
 if(isReaderResource(resource))throw Error('Use the reader selectors listed by get(what=resources).');
 const info=await metadata(c,resource);
 // review_corrections names a command, not a table. Its exact read has a
 // dedicated owner-bound snapshot so schedule and version cannot drift apart.
 if(info.resource==='review_corrections')return reviewCorrectionSnapshot(c,args,mode);
 if(info.readMode==='command-only')
  throw Error(`${resource} is command-only. Use study with a registered operation.`);
 if(info.readMode==='get-only')
  throw Error(`Read ${resource} using get(what=${resource}).`);
 if(args.project!==undefined||args.start!==undefined||args.end!==undefined||
    args.source!==undefined)
  throw Error('This registered resource does not expose project/time/source filters');
 const limit=pageLimit(args.limit,mode);
 const id=args.id??null;
 if(id!==null&&(typeof id!=='string'||!id.length||id.length>80))
  throw Error('Invalid registered record ID');
 const status=args.status??null;
 const attemptFilter=info.resource==='exam_attempts'&&(status==='live'||status==='voided');
 if(status!==null&&!attemptFilter&&(!info.fields.includes('status')||
  typeof status!=='string'||status.length>80))
  throw Error('Status filter is not registered for this resource');
 const query=mode==='search'?args.query?.trim()??null:null;
 if(mode==='search'&&(!query||query.length<2||query.length>120))
  throw Error('Registered text search requires 2..120 characters');
 const searchFields=info.resource==='card_ideas'?['target']:info.resource==='exam_attempts'?['prompt']:TEXT_FIELDS;
 const textField=mode==='search'?searchFields.find(k=>info.fields.includes(k))??null:null;
 if(mode==='search'&&!textField)throw Error('No registered searchable text field');
 const base={v:1 as const,mode,resource,query,status,id};
 const offset=cursorDecode(args.cursor,base);
 if(offset+limit>MAX_OFFSET+50)throw Error('Registered page offset exceeded');
 // Only table-backed mcp_ok entries reach this query. Apply the owner filter
 // in the query before pagination.
 const select=info.resource==='card_ideas'?'*,proposal:proposals(no,status)':'*';
 let q=c.db.from(info.resource).select(select,{count:'exact'}).eq('user_id',c.userId);
 if(id!==null)q=q.eq('id',id);
 if(attemptFilter)q=status==='live'?q.is('voided_at',null):q.not('voided_at','is',null);
 else if(status!==null)q=q.eq('status',status);
 if(query!==null&&textField!==null)q=q.ilike(textField,'%'+safeLike(query)+'%');
 const {data,error,count}=await q.order('id',{ascending:true})
  .range(offset,offset+limit-1);
 if(error)throw Error(error.message);
 if(!Array.isArray(data)||!Number.isSafeInteger(count)||count<0||
  data.length>limit)throw Error('Invalid bounded registered read response');
 const items=data.map(row=>projection(row as RecordMap,info.fields));
 return JSON.stringify({resource,items,total:count,
  nextCursor:offset+items.length<count?
   cursorEncode({...base,offset:offset+items.length}):null});
}
