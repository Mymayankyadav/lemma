import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {authOwner,onAccountChange} from '../../data/authBoundary';
import {Skeleton} from '../../ui/v7/components';
import {Link} from 'react-router';
import {mailRuleKind,type MailMessage} from '../../data/life/feed';
import type {AiMailData,AiItemTag,AiTag} from '../../data/ai-inbox';
import '../proposals/aiInbox.css';
import {useAiCommand,useAiMail} from '../proposals/useAiInbox';

export type MailAiFilter={tag:string;state:'all'|'unprocessed'|'needs_owner';source:'all'|AiItemTag['source']};
export const emptyMailAiFilter:MailAiFilter={tag:'',state:'all',source:'all'};
type Chip={tag:AiTag;source:AiItemTag['source']};
export function mailAiChips(row:MailMessage,data:AiMailData):Chip[]{
 const tags=data.tags.filter(tag=>tag.item_ref==='mail:'+row.id);
 return data.settings.tags.flatMap(tag=>{
  const assigned=tags.find(item=>item.tag_id===tag.id);
  if(assigned)return assigned.removed?[]:[{tag,source:assigned.source}];
  return tag.rule_kind&&tag.rule_kind===mailRuleKind(row)?[{tag,source:'rule' as const}]:[];
 });
}
export function mailAiState(row:MailMessage,data:AiMailData){
 return data.states.find(item=>item.item_ref==='mail:'+row.id);
}
export function mailUnprocessed(row:MailMessage,data:AiMailData){
 const state=mailAiState(row,data)?.state;
 return !state||state==='new'||state==='leased';
}
export function mailMatchesAi(row:MailMessage,data:AiMailData,filter:MailAiFilter){
 const chips=mailAiChips(row,data);
 return ((!filter.tag&&filter.source==='all')||chips.some(item=>(!filter.tag||item.tag.id===filter.tag)&&(filter.source==='all'||item.source===filter.source)))
  &&(filter.state==='all'||(filter.state==='unprocessed'?mailUnprocessed(row,data):mailAiState(row,data)?.state==='needs_owner'));
}
const sourceName={ai:'AI',rule:'Rules',owner:'You'};
export function MailAiPreview({row,data}:{row:MailMessage;data:AiMailData}){
 const state=mailAiState(row,data);
 return <span className="life-mail-ai-preview">
  {mailAiChips(row,data).map(({tag,source})=><span key={tag.id} className="life-mail-tag" data-origin={source} aria-label={tag.name+' · '+sourceName[source]}>{source==='ai'?'✦ ':''}{tag.name}{source==='owner'?' · You':''}</span>)}
  {state?.summary&&<span className="life-mail-summary">✦ {state.summary}</span>}
  {state?.state==='needs_owner'&&<span>Needs you</span>}
  {mailUnprocessed(row,data)&&<span className="life-mail-summary">Not processed yet</span>}
 </span>;
}
function SuggestedTag({tag,selected,pinned,onSelect,onPin}:{tag:AiTag;selected:boolean;pinned:boolean;onSelect:()=>void;onPin:()=>void}){
 const held=useRef(false),timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 function stop(){if(timer.current!==null)clearTimeout(timer.current);timer.current=null;}
 useEffect(()=>stop,[]);
 return <span><button type="button" className="v8-control life-mail-ai-suggested" data-pinned={pinned} aria-pressed={selected}
  onPointerDown={()=>{held.current=false;timer.current=setTimeout(()=>{held.current=true;onPin();},500);}}
  onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
  onClick={()=>{if(!held.current)onSelect();held.current=false;}}>✦ {tag.name}</button>
  <button type="button" className="v8-control" aria-label={(pinned?'Unpin ':'Pin ')+tag.name} onClick={onPin}>{pinned?'Unpin':'Pin'}</button></span>;
}
const pinKey=(owner:string)=>'lemma:ai-mail:pinned:'+owner;
export function readMailPins(owner:string|null):string[]{
 if(!owner)return [];
 try{
  const saved:unknown=JSON.parse(localStorage.getItem(pinKey(owner))??'[]');
  return Array.isArray(saved)?saved.filter((id):id is string=>typeof id==='string'):[];
 }catch{return [];}
}
export function writeMailPins(owner:string|null,ids:string[]){
 if(!owner)return;
 try{localStorage.setItem(pinKey(owner),JSON.stringify(ids));}catch{/* Storage unavailable: keep this view usable. */}
}
export function MailAiFilters({data,filter,onChange}:{data:AiMailData;filter:MailAiFilter;onChange:(filter:MailAiFilter)=>void}){
 const owner=useSyncExternalStore(onAccountChange,authOwner,authOwner);
 const [pins,setPins]=useState(()=>({owner,ids:readMailPins(owner)}));
 const pinned=pins.owner===owner?pins.ids:readMailPins(owner);
 function togglePin(id:string){
  if(authOwner()!==owner)return;
  const ids=pinned.includes(id)?pinned.filter(key=>key!==id):[...pinned,id];
  writeMailPins(owner,ids);setPins({owner,ids});
 }
 const suggested=data.settings.tags.filter(tag=>tag.created_by==='ai_suggested_and_approved').sort((a,b)=>Number(pinned.includes(b.id))-Number(pinned.includes(a.id)));
 return <>
  {suggested.length>0&&<fieldset><legend>Suggested by AI</legend>{suggested.map(tag=><SuggestedTag key={tag.id} tag={tag} pinned={pinned.includes(tag.id)} selected={filter.tag===tag.id}
   onSelect={()=>onChange({...filter,tag:filter.tag===tag.id?'':tag.id})}
   onPin={()=>togglePin(tag.id)}/>)}</fieldset>}
  <fieldset><legend>Tags</legend><label>Tag<select value={filter.tag} onChange={event=>onChange({...filter,tag:event.target.value})}><option value="">All tags</option>
   {data.settings.tags.map(tag=><option key={tag.id} value={tag.id}>{tag.name}</option>)}</select></label><Link to="/settings?section=ai">+ Edit tags</Link></fieldset>
  <fieldset><legend>State</legend><label>Processing state<select value={filter.state} onChange={event=>onChange({...filter,state:event.target.value as MailAiFilter['state']})}><option value="all">All</option><option value="unprocessed">Not processed yet</option><option value="needs_owner">Needs you</option></select></label></fieldset>
  <fieldset><legend>Tagged by</legend><select aria-label="Tagged by" value={filter.source} onChange={event=>onChange({...filter,source:event.target.value as MailAiFilter['source']})}><option value="all">Everyone</option><option value="ai">AI</option><option value="rule">Rules</option><option value="owner">You</option></select></fieldset>
 </>;
}
export function MailAiDetail({row,offline}:{row:MailMessage;offline:boolean}){
 const query=useAiMail(true,['mail:'+row.id]),command=useAiCommand();
 const [error,setError]=useState('');
 if(query.isPending)return <section role="status" aria-label="Loading AI tags"><h3>Tags and analysis</h3><Skeleton/><fieldset><legend>Add or remove tags</legend><Skeleton/></fieldset></section>;
 if(query.isError||!query.data)return <p role="alert">AI tags could not load. <button type="button" onClick={()=>void query.refetch()}>Try again</button></p>;
 const data=query.data,chips=mailAiChips(row,data);
 function setTag(tagId:string,present:boolean){
  if(offline||command.isPending)return;
  setError('');
  void command.mutateAsync({name:'ai_set_item_tag',args:{p_item_ref:'mail:'+row.id,p_tag_id:tagId,p_present:present}}).catch(()=>setError('Could not confirm tag change.'));
 }
 return <section aria-label="AI tags and analysis"><h3>Tags and analysis</h3><MailAiPreview row={row} data={data}/>
  {error&&<p role="alert">{error}</p>}
  <fieldset disabled={offline||command.isPending}><legend>Add or remove tags</legend>{data.settings.tags.map(tag=><label key={tag.id}><input type="checkbox" checked={chips.some(item=>item.tag.id===tag.id)} onChange={event=>setTag(tag.id,event.target.checked)}/>{tag.name}</label>)}</fieldset>
  <Link to="/settings?section=ai">Edit tags</Link>
 </section>;
}
