import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Link,useSearchParams} from 'react-router';
import {DetailHeader} from '../../app/v7/PageHeaders';
import {ActionMenu} from '../../ui/v8/ActionMenu';
import {Button,Skeleton} from '../../ui/v7/components';
import {MathText} from '../../ui/MathText';
import type {ApprovalInboxRow} from '../../data/approval-inbox';
import type {Json} from '../../data/live/database.types';
import {authGeneration,onAccountChange} from '../../data/authBoundary';
import {captureSettingsOwner,assertSettingsOwner} from '../settings/v8/settingsOwnerWrite';
import {v12On} from '../../ui/v12/flag';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {useMoneyLocked} from '../money/appLock';
import {useAmountsRevealed} from '../money/amountReveal';
import {useMoneySnapshot} from '../../data/money/queries';
import {AiSettingsPanel} from '../settings/v8/AiSettings';
import {browserRequestId,canDecide,canUndo,pendingRequest,secondsRemaining,splitInbox} from './aiInboxModel';
import {useAiCommand,useApprovalInbox,useBrowserInboxAction} from './useAiInbox';
import './aiInbox.css';

const labels={study:'Study',money:'Money',life:'Life',access:'Access',browser:'Access'};
function object(value:unknown):Record<string,unknown>{return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};}
function field(value:unknown){return typeof value==='string'||typeof value==='number'?String(value):null;}
function Preview({row}:{row:ApprovalInboxRow}){
 const preview=object(row.preview),payload=object(preview.payload??preview.patch);
 const faces=['front','back'].filter(key=>typeof payload[key]==='string');
 return <div className="ai-inbox-preview">
  <p>{row.summary}</p><p>Source: {row.origin_label}{row.origin_item_ref?.startsWith('mail:')&&<> · <Link to={'/life/mail?message='+encodeURIComponent(row.origin_item_ref.slice(5))}>Open message</Link></>}</p>
  {faces.map(key=><div key={key}><strong>{key==='front'?'Front':'Back'}</strong><MathText source={String(payload[key])}/></div>)}
  {row.family==='access'&&<p>{field(preview.client_label)} · {field(preview.scope)} · {field(preview.requested_seconds)} seconds</p>}
  {row.family==='browser'&&<p>{field(preview.origin)} · {field(preview.access_level)} · {field(preview.reason)}</p>}
  {row.family!=='access'&&row.family!=='browser'&&<dl>{Object.entries(payload).filter(([key])=>!faces.includes(key)).map(([key,value])=><div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{field(value)??JSON.stringify(value)}</dd></div>)}</dl>}
  {preview.answer!=null&&<p>Answer: {JSON.stringify(preview.answer)}</p>}
  {preview.citations!=null&&<p>Evidence: {JSON.stringify(preview.citations)}</p>}
 </div>;
}
export function ApprovalRow({row,now,busy,hidden,onDecision,onUndo,onBrowser}:{row:ApprovalInboxRow;now:number;busy:boolean;hidden:boolean;onDecision:(row:ApprovalInboxRow,decision:'approve'|'reject',edits?:Json)=>void;onUndo:(row:ApprovalInboxRow)=>void;onBrowser?:(row:ApprovalInboxRow,action:'deny'|'allow')=>void}){
 const [choice,setChoice]=useState(''),[text,setText]=useState('');
 const pending=pendingRequest(row,now),preview=object(row.preview),payload=object(preview.payload);
 const clarify=row.kind==='clarify',choices=Array.isArray(payload.choices)?payload.choices.map(object):[];
 const edits=clarify?(choice?{choice_id:choice}:text.trim()?{text:text.trim()}:undefined):undefined;
 return <li className="ai-inbox-row">
  <span className="ai-family" data-family={row.family}>{labels[row.family]}</span>
  {hidden?<p>Money request · amounts hidden</p>:<details><summary>{row.title}</summary><Preview row={row}/></details>}
  {!hidden&&row.live&&<p>Expires in {secondsRemaining(row.expires_at,now)??'—'}</p>}
  {!hidden&&pending&&clarify&&<fieldset><legend>Answer</legend>{choices.map(item=><label key={String(item.id)}><input type="radio" name={row.request_id} checked={choice===item.id} onChange={()=>{setChoice(String(item.id));setText('');}}/>{field(item.label)}</label>)}
   {payload.allow_text===true&&<label>Your answer<input value={text} maxLength={1000} onChange={event=>{setText(event.target.value);setChoice('');}}/></label>}</fieldset>}
  {!hidden&&canDecide(row,now)&&<div className="ai-inbox-actions"><Button disabled={busy} onClick={()=>onDecision(row,'reject')}>Dismiss</Button><Button variant="primary" disabled={busy||(clarify&&!edits)} onClick={()=>onDecision(row,'approve',edits)}>Approve</Button></div>}
  {!hidden&&pending&&row.family==='browser'&&browserRequestId(row,now)&&onBrowser&&<div className="ai-inbox-actions"><Button disabled={busy} onClick={()=>onBrowser(row,'deny')}>Deny</Button><Button variant="primary" disabled={busy} onClick={()=>onBrowser(row,'allow')}>Allow once on phone</Button></div>}
  {!hidden&&pending&&(row.family==='access'||row.family==='browser')&&<p>{row.family==='browser'?'Allow once must be confirmed on the enrolled phone.':'Decide on the authorized device.'} <Link to="/settings?section=security">Open Security</Link></p>}
  {!hidden&&pending&&row.family==='life'&&!canDecide(row,now)&&<Link to="/life">Review in Life</Link>}
  {!hidden&&canUndo(row,now)&&<Button disabled={busy} onClick={()=>onUndo(row)}>Undo</Button>}
  {!pending&&row.status!=='approved'&&<small>{row.status==='pending'?'Expired':row.status}</small>}
 </li>;
}
export default function AiInbox(){
 const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration);
 return <AiInboxPage key={generation}/>;
}
function AiInboxPage(){
 const [params,setParams]=useSearchParams();
 const rules=params.get('view')==='approval-rules';
 const locked=useMoneyLocked(),revealed=useAmountsRevealed(),money=useMoneySnapshot(!locked);
 const includeMoney=isFlagOn('money')&&!locked;
 const hidden=!(revealed||money.data?.settings.blurAmounts===false);
 const query=useApprovalInbox(!rules,includeMoney),command=useAiCommand(),browser=useBrowserInboxAction();
 const [now,setNow]=useState(Date.now),[working,setWorking]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const workingRef=useRef(false),moneyVisible=useRef(false);
 moneyVisible.current=includeMoney&&!hidden;
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const setRules=(value:boolean)=>{const next=new URLSearchParams(params);if(value)next.set('view','approval-rules');else next.delete('view');setParams(next);};
 const groups=splitInbox(query.data??[],now);
 async function decide(rows:ApprovalInboxRow[],decision:'approve'|'reject',edits?:Json){
  if(workingRef.current||rows.some(row=>!canDecide(row,Date.now())||(row.family==='money'&&(!includeMoney||hidden))))return;
  workingRef.current=true;setWorking(true);setError('');setNotice('');
  const scope=captureSettingsOwner();
  try{for(const row of rows){assertSettingsOwner(scope);if(!canDecide(row,Date.now())||(row.family==='money'&&!moneyVisible.current))throw new Error('Request changed');await command.mutateAsync({name:'approval_decide',args:{p_request_id:row.request_id,p_decision:decision,...(edits!==undefined?{p_edits:edits}:{})}});}}
  catch{setError('A decision could not be confirmed. Review the remaining requests before trying again.');}
  finally{await query.refetch();workingRef.current=false;setWorking(false);}
 }
 async function undo(row:ApprovalInboxRow){
  if(workingRef.current||!canUndo(row,Date.now())||(row.family==='money'&&(!includeMoney||hidden)))return;
  setWorking(true);setError('');
  try{await command.mutateAsync({name:'approval_undo',args:{p_request_id:row.request_id}});}
  catch{setError('Undo could not be confirmed.');}finally{await query.refetch();workingRef.current=false;setWorking(false);}
 }
 async function site(row:ApprovalInboxRow,action:'deny'|'allow'){
  if(workingRef.current||!browserRequestId(row,Date.now()))return;
  workingRef.current=true;setWorking(true);setError('');setNotice('');
  try{setNotice(await browser.mutateAsync({row,action}));}
  catch{setError('The site request could not be confirmed. Check the enrolled phone.');}
  finally{await query.refetch();workingRef.current=false;setWorking(false);}
 }
 const list=(rows:ApprovalInboxRow[])=><ul className="ai-inbox-list">{rows.map(row=><ApprovalRow key={row.request_id} row={row} now={now} busy={working} hidden={row.family==='money'&&hidden} onDecision={(item,decision,edits)=>void decide([item],decision,edits)} onUndo={item=>void undo(item)} onBrowser={(item,action)=>void site(item,action)}/>)}</ul>;
 const section=(title:string,rows:ApprovalInboxRow[])=>rows.length>0&&<section><h2>{title}</h2>{list(rows)}</section>;
 return <main id="main-content" className="v7-page v7-inbox ai-inbox" data-v12={v12On()} aria-label={rules?'Approval rules':'Inbox'}>
  <DetailHeader title={rules?'Approval rules':'Inbox'} back={rules?'/proposals':'/'} action={!rules?<ActionMenu label="Inbox options" items={[{label:'Approval rules',onClick:()=>setRules(true)}]}/>:undefined}/>
  {rules?<AiSettingsPanel rulesOnly/>:getMode()==='demo'?<p>AI processing requires a signed-in workspace.</p>:<>
   {!includeMoney&&isFlagOn('money')&&<Link to="/money">Unlock Money to review its requests</Link>}
   {includeMoney&&hidden&&<Link to="/money/to-review">Review hidden amounts in Money</Link>}
   {query.isPending?<Skeleton/>:query.isError?<p role="alert">Inbox could not load. <Button onClick={()=>void query.refetch()}>Try again</Button></p>:<>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    {section('Live',groups.live)}
    {[...groups.captures].map(([key,rows])=><section key={key}><h2>From your quick capture</h2><p>{new Date(rows[0].created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</p>{list(rows)}
      {rows.length>1&&rows.every(row=>canDecide(row,now)&&row.kind!=='clarify'&&(row.family!=='money'||!hidden))&&<Button disabled={working} onClick={()=>{if(window.confirm('Approve all requests from this capture?'))void decide(rows,'approve');}}>{rows.length===2?'Approve both':'Approve all'}</Button>}</section>)}
    {section('Waiting for you',groups.waiting)}{section('Applied by AI',groups.applied)}{section('History',groups.history)}
    {!query.data?.length&&<p>No requests yet.</p>}
   </>}
  </>}
 </main>;
}
