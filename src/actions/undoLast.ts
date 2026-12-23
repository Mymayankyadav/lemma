import {parsedAction,type ReadInput,type RunContext} from './types';
import {clock} from '../ui/line/words';
import {getMode,getDemoProfile} from '../data/mode';

export interface LastChange {id:number; title:string; at:string; onDevice:boolean; money?:boolean}
export interface UndoLastValues {change:LastChange|null|undefined}
const day=24*60*60*1000;
const nothing='Nothing to undo';
const stale='Your last change is different. Read the line again.';

type DemoReceipt={change:LastChange;profile:string;undo:()=>Promise<void>;redo:()=>Promise<void>};
let lastDemo:DemoReceipt|undefined,sequence=0;

/** Demo has no server journal. Keep only a reversible, stable-id create in
 * memory and forget it on a later account write or direct Undo. */
export function rememberDemoChange(action:string,title:string,c:RunContext,undo:(()=>Promise<void>)|null,
  redo:()=>Promise<void>) {
  if(getMode()!=='demo' || action==='undoLast') return;
  lastDemo=undefined;
  const id=--sequence;
  if(!undo || c.private || c.online===false || !['note','taskAdd','taskEvery'].includes(action)) return;
  const change={id,title,at:(c.now?.() ?? new Date()).toISOString(),onDevice:true};
  lastDemo={change,profile:getDemoProfile(),undo,redo};
  return ()=>{if(lastDemo?.change.id===id) lastDemo=undefined;};
}

export function asksForUndo(line:string) {
  return /^(?:(?:please )?undo(?: (?:it|that|this|(?:(?:my|the) )?last (?:action|change)))?(?: please)?|take (?:it|that) back|take back (?:my|the) last change|(?:ise |pichla kaam )?undo karo|pichla badlav hata do)$/i.test(line.trim());
}

interface JournalRow {
  no:number;user_id:string;source:string;created_at:string;summary:string|null;tool:string|null;
  undone_by:number|null;undoes:number|null;action_changes:{table_name:string}[];
}
const recent=(at:string,now:Date)=>Date.parse(at)>now.getTime()-day && Date.parse(at)<=now.getTime();

/** Look up only this owner's still-current app writes. The journal has no
 * device id, so require a matching local receipt to skip the extra question. */
export async function readLastChange(now=new Date()):Promise<LastChange|null> {
  if(getMode()==='demo') {
    if(!lastDemo || lastDemo.profile!==getDemoProfile() || !recent(lastDemo.change.at,now)) return null;
    return {...lastDemo.change};
  }
  const {authGeneration,authOwner}=await import('../data/authBoundary');
  const generation=authGeneration(),user=authOwner();
  if(!user) return null;
  const current=()=>getMode()==='live' && generation===authGeneration() && user===authOwner();
  const [{liveClient},{lines}]=await Promise.all([import('../data/live/client'),import('../data/line/lines')]);
  if(!current()) return null;
  const {data,error}=await liveClient().from('actions')
    .select('no,user_id,source,created_at,summary,tool,undone_by,undoes,action_changes(table_name)')
    .eq('user_id',user).eq('source','app').is('undone_by',null).is('undoes',null)
    .gt('created_at',new Date(now.getTime()-day).toISOString()).lte('created_at',now.toISOString())
    .order('no',{ascending:false}).limit(1).maybeSingle<JournalRow>();
  if(error) throw Error('Could not check your last change.');
  if(!current() || !data || data.user_id!==user || data.source!=='app' || data.undone_by!==null ||
    data.undoes!==null || !recent(data.created_at,now) || !Number.isSafeInteger(data.no) || data.no<=0) return null;
  const writes=await lines.read().catch(()=>[]);
  if(!current()) return null;
  const receipt=writes.flatMap(line=>line.parts).find(step=>step.actionNo===data.no && !step.undone);
  const money=data.action_changes.some(c=>c.table_name.startsWith('money_')) || /money|ledger/i.test(data.tool ?? '');
  const title=money?'A change in Money':receipt?.title || data.summary?.trim() || 'Your last change';
  return {id:data.no,at:data.created_at,title,onDevice:!!receipt,...(money?{money:true}:{})};
}

export function undoLastWords(values:Partial<UndoLastValues>,input:ReadInput) {
  const change=values.change;
  if(change===undefined) return {title:'Checking your last change',button:'Undo',disabled:true};
  if(!change) return {title:nothing,button:'Close'};
  const at=clock(change.at,{zone:input.zone,now:new Date(input.clock).getTime(),in:'list'});
  return {title:change.title+' at '+at,detail:change.onDevice?undefined:'Was this yours? Take it back?',button:'Undo'};
}
function allowed(change:LastChange,context:RunContext) {
  if(change.money && context.moneyLocked!==false) return 'Money is locked';
  if(!change.onDevice && !context.confirmed) return 'Check this change first.';
  return null;
}

async function verify(change:LastChange,c:RunContext) {
  c.assertCurrent();
  const current=await readLastChange(c.now?.() ?? new Date());
  c.assertCurrent();
  return current && current.id===change.id && current.at===change.at && change.title===current.title &&
    current.onDevice===change.onDevice && current.money===change.money;
}

async function undo(id:number,change:LastChange,c:RunContext) {
  const [{liveClient},{authOwner}]=await Promise.all([import('../data/live/client'),import('../data/authBoundary')]);
  c.assertCurrent();
  const owner=authOwner();
  if(!owner || allowed(change,c)) throw Error(stale);
  const {error,data}=await liveClient().rpc('undo_action',{p_user:owner,p_no:id});
  c.assertCurrent();
  if(error || authOwner()!==owner || data?.undone!==id || !Number.isSafeInteger(data.as) || data.as<=0) throw Error(stale);
  c.invalidate?.(['tasks','calendar','home','study','goals','money','lastChange']);
  return data.as as number;
}

export const undoLast=parsedAction<UndoLastValues>({
  name:'Undo your last change',area:'lemma',says:['undo that','undo my last change'],
  class:'one-yes',undo:'tested',offline:'needs',leaves:'account',
  parse(line,c) {
    if(!asksForUndo(line)) return null;
    const {lastChange:change}=c.known;
    return {values:{change},asks:change===undefined?['change']:[]};
  },
  button:v=>v.change?'Undo':'Close',tells:v=>v.change?.title ?? nothing,touches:v=>v.change?'action:'+v.change.id:null,
  async check({change},c) {
    if(change===undefined) return {ok:false,why:'missing',says:'Check your last change first.'};
    if(change===null) return {ok:true};
    const says=allowed(change,c);
    if(says) return {ok:false,why:change.money && c.moneyLocked!==false?'locked':'not-allowed',says};
    return await verify(change,c) ? {ok:true} : {ok:false,why:'changed',says:stale};
  },
  async run({change},c) {
    if(change===null) return {message:nothing,undo:null};
    if(!change || allowed(change,c) || !await verify(change,c)) throw Error(stale);
    if(getMode()==='demo') {
      const local=lastDemo;
      if(!local || local.change.id!==change.id) throw Error(stale);
      await local.undo();
      c.assertCurrent();
      return {message:'Taken back',undo:async()=>{
        c.assertCurrent();
        if(sequence!==change.id || getMode()!=='demo' || getDemoProfile()!==local.profile) throw Error(stale);
        await local.redo();
        c.assertCurrent();
      }};
    }
    const actionNo=await undo(change.id,change,c);
    return {message:'Taken back',actionNo,undo:async()=>{await undo(actionNo,change,c);}};
  },
});
